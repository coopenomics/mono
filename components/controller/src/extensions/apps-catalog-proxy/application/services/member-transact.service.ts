/**
 * Транзакция с аккаунта пайщика по запросу приложения каталога — команда
 * моста `transact` (решение владельца 02.12.2026, 487-49).
 *
 * Член совета поручает «Роботу совета» голосовать за него: создаёт на своём
 * аккаунте дополнительный ключ для приложения, привязывает к нему голоса и
 * вносит поручение в реестр совета. Такую транзакцию подписывает ключ
 * пайщика, а он не покидает стол. Поэтому стол присылает действия ядру:
 * ядро проверяет каждое и возвращает строки «с чем вы соглашаетесь»
 * человеческим языком — их стол показывает в окне подписи.
 *
 * Границы:
 *  - пакету председатель выдал порт `memberTransact`;
 *  - каждое действие подписывает сам пайщик разрешением `active`;
 *  - разрешены только действия этого перечня, у каждого свой текст для
 *    пайщика; действие без текста — отказ, пайщик не подпишет непонятное;
 *  - ключи `owner` и `active` пайщика не меняются никогда.
 */
import { Injectable } from '@nestjs/common';
import { SovietContract, SystemContract } from 'cooptypes';
import { approvalTypesRegistry, decisionTypesRegistry } from '@coopenomics/docs-templates';
import { DomainError, platformSettings } from '@coopenomics/extension-kit';
import { t } from '../../i18n';
import { AppPortGrantsService } from './app-port-grants.service';
import { MEMBER_TRANSACT_PORT } from './remote-ports.catalog';

export { MEMBER_TRANSACT_PORT };

/** Больше действий в одной подписи пайщик не прочтёт. */
const MAX_ACTIONS = 20;
/** Разрешения пайщика, которые приложение не трогает никогда. */
const SYSTEM_PERMISSIONS = new Set(['owner', 'active']);
/** Имя разрешения в цепи. */
const PERMISSION_REGEX = /^[a-z1-5.]{1,12}$/;
/** Нулевое время цепи — «бессрочно». */
const NO_EXPIRY = '1970-01-01T00:00:00';

const SYSTEM = SystemContract.contractName.production;
const SOVIET = SovietContract.contractName.production;

export interface MemberTransactAction {
  account: string;
  name: string;
  authorization: Array<{ actor: string; permission: string }>;
  data: Record<string, unknown>;
}

/** Что показать пайщику: по строке на каждое следствие подписи. */
export interface MemberTransactSummary {
  lines: string[];
}

type Describe = (data: Record<string, unknown>, ctx: { username: string; app: string }) => string[];

/** Отказ в одном действии: имя действия в отказе, текст — общий. */
function refuse(action: string): never {
  throw DomainError.badRequest('APPS_CATALOG_PROXY_MEMBER_TRANSACT_ACTION_REFUSED', { action });
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Дополнительное разрешение пайщика: имя цепи, не owner/active. */
function ownPermission(value: unknown, action: string): string {
  const name = str(value);
  if (!name || !PERMISSION_REGEX.test(name) || SYSTEM_PERMISSIONS.has(name)) refuse(action);
  return name;
}

/** Голос совета, к которому привязывается дополнительный ключ. */
function linkedVote(data: Record<string, unknown>, action: string): string {
  const type = str(data.type);
  if (data.code !== SOVIET || !type || !SovietContract.robotLinkedActions.includes(type)) refuse(action);
  return t(`appsCatalogProxy.memberTransact.vote.${type}`);
}

/** Названия типов решений совета; неизвестный тип — отказ. */
function decisionTitles(value: unknown, action: string): string[] {
  if (!Array.isArray(value)) refuse(action);
  return value.map((type) => {
    const info = typeof type === 'string' ? decisionTypesRegistry[type] : undefined;
    if (!info) refuse(action);
    return `«${info.title}»`;
  });
}

/** Названия типов одобрений председателя; неизвестный тип — отказ. */
function approvalTitles(value: unknown, action: string): string[] {
  if (!Array.isArray(value)) refuse(action);
  return value.map((type) => {
    const info = typeof type === 'string' ? approvalTypesRegistry[type] : undefined;
    if (!info) refuse(action);
    return `«${info.title}»`;
  });
}

/** Нулевая сумма в записи цепи: «0.0000 RUB». */
function isZeroAsset(value: unknown): boolean {
  return typeof value === 'string' && /^0(\.0+)? [A-Z]{1,7}$/.test(value);
}

/** Строки поручения роботу: голос «за», повтор за членом совета, подпись протоколов и одобрений. */
function automateLines(data: Record<string, unknown>, action: string): string[] {
  const lines: string[] = [];
  const vote = decisionTitles(data.vote_types, action);
  if (vote.length) lines.push(t('appsCatalogProxy.memberTransact.automate.vote', { decisions: vote.join(', ') }));
  if (!Array.isArray(data.follow_rules)) refuse(action);
  for (const rule of data.follow_rules as Array<Record<string, unknown>>) {
    const follow = str(rule?.follow);
    if (!follow) refuse(action);
    const [decision] = decisionTitles([rule.decision_type], action);
    lines.push(t('appsCatalogProxy.memberTransact.automate.follow', { decision, member: follow }));
  }
  const authorize = decisionTitles(data.authorize_types, action);
  if (authorize.length) lines.push(t('appsCatalogProxy.memberTransact.automate.authorize', { decisions: authorize.join(', ') }));
  if (data.approve_types !== undefined && data.approve_types !== null) {
    const approve = approvalTitles(data.approve_types, action);
    if (approve.length) lines.push(t('appsCatalogProxy.memberTransact.automate.approve', { approvals: approve.join(', ') }));
  }
  return lines;
}

/**
 * Перечень разрешённых действий и их тексты. Ключ — `контракт::действие`.
 * Каждое описание проверяет данные: пайщик подписывает только то, что прочёл.
 */
const ACTIONS: Readonly<Record<string, Describe>> = {
  [`${SYSTEM}::updateauth`]: (data, { username, app }) => {
    const action = 'updateauth';
    const permission = ownPermission(data.permission, action);
    const auth = data.auth as { threshold?: unknown; keys?: unknown; accounts?: unknown; waits?: unknown } | undefined;
    const single =
      auth?.threshold === 1 &&
      Array.isArray(auth.keys) &&
      auth.keys.length === 1 &&
      Array.isArray(auth.accounts) &&
      auth.accounts.length === 0 &&
      Array.isArray(auth.waits) &&
      auth.waits.length === 0;
    if (data.account !== username || data.parent !== 'active' || !single) refuse(action);
    return [t('appsCatalogProxy.memberTransact.updateauth', { permission, app })];
  },
  [`${SYSTEM}::linkauth`]: (data, { username }) => {
    const action = 'linkauth';
    const permission = ownPermission(data.requirement, action);
    if (data.account !== username) refuse(action);
    return [t('appsCatalogProxy.memberTransact.linkauth', { permission, vote: linkedVote(data, action) })];
  },
  [`${SYSTEM}::unlinkauth`]: (data, { username }) => {
    const action = 'unlinkauth';
    if (data.account !== username) refuse(action);
    return [t('appsCatalogProxy.memberTransact.unlinkauth', { vote: linkedVote(data, action) })];
  },
  [`${SYSTEM}::deleteauth`]: (data, { username, app }) => {
    const action = 'deleteauth';
    const permission = ownPermission(data.permission, action);
    if (data.account !== username) refuse(action);
    return [t('appsCatalogProxy.memberTransact.deleteauth', { permission, app })];
  },
  [`${SOVIET}::automate`]: (data, { username }) => {
    const action = 'automate';
    ownPermission(data.permission_name, action);
    if (data.member !== username || data.coopname !== platformSettings().coopname) refuse(action);
    // Поручение без предела суммы и без срока — других робот не вносит;
    // предел и срок пайщику пришлось бы объяснять отдельно.
    if (!isZeroAsset(data.limit) || data.expires_at !== NO_EXPIRY) refuse(action);
    const lines = automateLines(data, action);
    if (lines.length === 0) refuse(action);
    return lines;
  },
  [`${SOVIET}::disautomate`]: (data, { username }) => {
    if (data.member !== username || data.coopname !== platformSettings().coopname) refuse('disautomate');
    return [t('appsCatalogProxy.memberTransact.disautomate')];
  },
};

@Injectable()
export class MemberTransactService {
  constructor(private readonly grants: AppPortGrantsService) {}

  /**
   * Проверить действия и собрать текст для окна подписи.
   *
   * @throws DomainError `APPS_CATALOG_PROXY_MEMBER_TRANSACT_NOT_GRANTED` — пакету не выдан порт memberTransact;
   *   `APPS_CATALOG_PROXY_MEMBER_TRANSACT_EMPTY` — действий нет или их больше 20;
   *   `APPS_CATALOG_PROXY_MEMBER_TRANSACT_ACTION_REFUSED` — действие вне перечня, подписывает не пайщик
   *   разрешением active, либо данные выходят за границы перечня.
   */
  async describe(packageId: string, username: string, app: string, actions: unknown): Promise<MemberTransactSummary> {
    const grant = await this.grants.byPackage(packageId);
    if (!grant?.ports.includes(MEMBER_TRANSACT_PORT)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_MEMBER_TRANSACT_NOT_GRANTED', { packageId });
    }
    if (!Array.isArray(actions) || actions.length === 0 || actions.length > MAX_ACTIONS) {
      throw DomainError.badRequest('APPS_CATALOG_PROXY_MEMBER_TRANSACT_EMPTY', { max: MAX_ACTIONS });
    }
    const lines = actions.flatMap((raw) => MemberTransactService.describeOne(raw as MemberTransactAction, username, app));
    return { lines };
  }

  private static describeOne(action: MemberTransactAction, username: string, app: string): string[] {
    const id = `${action?.account}::${action?.name}`;
    const describe = Object.prototype.hasOwnProperty.call(ACTIONS, id) ? ACTIONS[id] : undefined;
    if (!describe) refuse(String(action?.name ?? ''));
    const auth = action.authorization;
    const own = Array.isArray(auth) && auth.length === 1 && auth[0]?.actor === username && auth[0]?.permission === 'active';
    if (!own || typeof action.data !== 'object' || action.data === null) refuse(action.name);
    return describe(action.data, { username, app });
  }
}
