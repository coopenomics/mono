import { Inject, Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { DomainError, platformSettings } from '@coopenomics/extension-kit';
import {
  FEDERATION_CLEARING_PORT,
  FEDERATION_CLEARING_REMOTE_PORT,
  FEDERATION_ROUTE_PORT,
  FEDERATION_ROUTE_REMOTE_PORT,
  FEDERATION_SYNC_PORT,
  FEDERATION_SYNC_REMOTE_PORT,
  IntercoopError,
  IntercoopErrorCode,
  assertNoPersonalData,
  parseFederationManifest,
  type IFederationClearingPort,
  type IFederationRoutePort,
  type IFederationSyncPort,
} from '@coopenomics/intercoop';
import {
  ACCESS_TOKEN_PORT,
  ACCOUNT_PORT,
  APP_BRANCH_CARD_PORT,
  APP_POWERS_OF_ATTORNEY_PORT,
  CHAIN_CHANGES_PORT,
  CHAIN_PORT,
  COOPERATIVE_VARS_PORT,
  DOCUMENT_PORT,
  EXTENSION_CONFIG_PORT,
  INTEGRATION_SETTINGS_PORT,
  NOTIFICATION_PORT,
  USER_DIRECTORY_PORT,
  VAULT_PORT,
  type IAccessTokenPort,
  type IAccountPort,
  type IAppBranchCardPort,
  type IAppPowersOfAttorneyPort,
  type IChainChangesPort,
  type IChainPort,
  type ICooperativeVarsPort,
  type IDocumentPort,
  type IExtensionConfigPort,
  type IIntegrationSettingsPort,
  type InnerAppBranchCardInput,
  type InnerAppLiveChange,
  type InnerAppPowerOfAttorneyFilter,
  type InnerAppPowerOfAttorneyRegistration,
  type InnerAppPowerOfAttorneyResolution,
  type InnerChainAction,
  type INotificationPort,
  type IUserDirectoryPort,
  type IVaultPort,
} from '@coopenomics/innercoop';
import { AppPortGrantRecord } from '../../infrastructure/records/app-port-grant.record';
import { AppSessionService } from './app-session.service';
import {
  BRANCH_CARD_REMOTE_PORT,
  INTEGRATION_PORT_PREFIX,
  POWERS_OF_ATTORNEY_REMOTE_PORT,
  REMOTE_PORTS,
  isWorkflowAllowed,
  PACKAGE_NOTIFICATION_WORKFLOWS,
  type RemotePortName,
} from './remote-ports.catalog';
import { CAPITAL_PROJECT_ROOMS_PORT, CapitalProjectRoomsRemote } from './capital-project-rooms.remote';
import { COOP_CREDENTIAL_REMOTE_PORT, CoopCredentialRemote } from './coop-credential.remote';
import { MEMBER_IDENTITY_PORT, MemberIdentityRemote } from './member-identity.remote';
import { MarketplaceRemote, isMarketplaceRemotePort } from './marketplace.remote';
import { EdubridgeRemote, isEdubridgeRemotePort } from './edubridge.remote';
import { CapitalRemote, isCapitalRemotePort } from './capital.remote';
import { SberkassaRemote, isSberkassaRemotePort } from './sberkassa.remote';
import { LEGACY_DATA_PORT_PREFIX } from './legacy-data.catalog';
import { LegacyDataService } from './legacy-data.service';

/**
 * Вызов порта ядра от имени приложения каталога (487-17).
 *
 * Приложение в своём контейнере зовёт тот же порт, что расширение в монолите;
 * здесь вызов доходит до настоящей реализации порта. Перед этим проверяется
 * заявка пакета: порт заявлен, метод открыт, а для `chain.transact` — каждое
 * действие перечислено в заявке.
 */
/** Публичные адреса и настройки узла: стол пайщика, API, токен, цепь, зона. */
const NODE_URLS = {
  urls: async (): Promise<{ frontendUrl: string; backendUrl: string }> => {
    const settings = platformSettings();
    return { frontendUrl: settings.frontendUrl, backendUrl: settings.backendUrl };
  },
  // Настройки узла целиком — для каркаса расширения в контейнере приложения
  // (`configurePlatformSettings`, 487-46). Секретов в них нет по устройству каркаса.
  settings: async () => platformSettings(),
};

/** Порт не входит в группу портов, ответ которых зависит от пакета. */
const NOT_SCOPED = Symbol('not-scoped');

@Injectable()
export class RemotePortsService {
  /** Реализации портов с методами по сети; у тем шины событий (`events.*`) методов нет. */
  private readonly targets: Partial<Record<RemotePortName, object>>;

  constructor(
    @Inject(DOCUMENT_PORT) document: IDocumentPort,
    @Inject(COOPERATIVE_VARS_PORT) cooperativeVars: ICooperativeVarsPort,
    @Inject(ACCESS_TOKEN_PORT) accessToken: IAccessTokenPort,
    @Inject(ACCOUNT_PORT) account: IAccountPort,
    @Inject(NOTIFICATION_PORT) notification: INotificationPort,
    @Inject(USER_DIRECTORY_PORT) userDirectory: IUserDirectoryPort,
    @Inject(CHAIN_PORT) private readonly chain: IChainPort,
    @Inject(VAULT_PORT) private readonly vault: IVaultPort,
    private readonly sessions: AppSessionService,
    @Inject(CHAIN_CHANGES_PORT) private readonly chainChanges: IChainChangesPort,
    @Inject(INTEGRATION_SETTINGS_PORT) private readonly integrations: IIntegrationSettingsPort,
    private readonly capitalRooms: CapitalProjectRoomsRemote,
    private readonly coopCredential: CoopCredentialRemote,
    private readonly memberIdentity: MemberIdentityRemote,
    @Inject(EXTENSION_CONFIG_PORT) extensionConfig: IExtensionConfigPort,
    @Inject(APP_POWERS_OF_ATTORNEY_PORT) private readonly powersOfAttorney: IAppPowersOfAttorneyPort,
    @Inject(APP_BRANCH_CARD_PORT) private readonly branchCard: IAppBranchCardPort,
    @Optional() private readonly marketplace?: MarketplaceRemote,
    @Optional() private readonly edubridge?: EdubridgeRemote,
    @Optional() private readonly capital?: CapitalRemote,
    @Optional() private readonly sberkassa?: SberkassaRemote,
    @Optional() private readonly legacyData?: LegacyDataService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() @Inject(FEDERATION_SYNC_PORT) private readonly federationSync?: IFederationSyncPort,
    @Optional() @Inject(FEDERATION_ROUTE_PORT) private readonly federationRoute?: IFederationRoutePort,
    @Optional() @Inject(FEDERATION_CLEARING_PORT) private readonly federationClearing?: IFederationClearingPort,
  ) {
    // Из порта конфига расширений наружу открыт только `isEnabled`: каталог
    // портов не пропустит `get`, а объект-цель отдаёт один метод.
    const installed = { isEnabled: (name: string) => extensionConfig.isEnabled(String(name)) };
    this.targets = { document, cooperativeVars, accessToken, account, chain, notification, userDirectory, node: NODE_URLS, extensionConfig: installed };
  }

  /**
   * Выполнить метод порта для пакета.
   *
   * @param grant — заявка пакета, найденная по его токену.
   * @param coopname — кооператив узла: от его имени ядро подписывает действия цепи.
   * @throws DomainError `APPS_CATALOG_PROXY_APP_PORT_UNKNOWN` — такого порта или метода в каталоге нет;
   *   `APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED` — порт не заявлен пакетом;
   *   `APPS_CATALOG_PROXY_APP_CHAIN_ACTION_NOT_GRANTED` — действие цепи не заявлено.
   */
  async call(
    grant: AppPortGrantRecord,
    coopname: string,
    port: string,
    method: string,
    args: unknown[],
  ): Promise<unknown> {
    this.assertAllowed(grant, port, method, args);
    if (port === 'chain' && method === 'transact') {
      return this.transact(grant, coopname, args[0] as InnerChainAction | InnerChainAction[], args[1] !== false);
    }
    if (port === 'liveFeed' && method === 'publish') return this.publishLive(grant, args[0]);
    if (port === 'aiAssistant' && method === 'invokeMention') return this.callAiAssistantMention(args[0]);
    if (port === 'notification' && method === 'notifyEmail') {
      return this.notifyEmail(grant, coopname, args[0], args[1], args[2]);
    }
    if (
      port === FEDERATION_SYNC_REMOTE_PORT ||
      port === FEDERATION_ROUTE_REMOTE_PORT ||
      port === FEDERATION_CLEARING_REMOTE_PORT
    ) {
      return this.callFederationPort(grant, port, method, args);
    }
    const scoped = this.packageScoped(grant.packageId, coopname, port, method, args);
    if (scoped !== NOT_SCOPED) return scoped;
    // Токен приложения опознаёт только то приложение, которому стол его выдал:
    // чужой токен приложения и поддельный дают null, как неверный токен пайщика.
    // Роль и состояние читаем из актуальной записи пользователя: после приёма
    // советом или смены роли токен, выданный до события, не должен держать
    // прежний статус (напр. `registered`) до истечения 10-минутного срока.
    if (port === 'accessToken' && method === 'identify' && AppSessionService.isAppSession(args[0])) {
      const verified = this.sessions.verify(args[0], grant.packageId);
      if (!verified) return null;
      const directory = this.targets.userDirectory as { findByUsername?: (u: string) => Promise<{ role?: unknown; status?: unknown } | null> } | undefined;
      if (typeof directory?.findByUsername === 'function') {
        const fresh = await directory.findByUsername(verified.username);
        if (!fresh) return null;
        return {
          username: verified.username,
          role: String(fresh.role ?? verified.role),
          status: String(fresh.status ?? verified.status),
        };
      }
      return verified;
    }
    const target = this.targets[port as RemotePortName] as Record<string, (..._a: unknown[]) => unknown> | undefined;
    const fn = target?.[method];
    if (typeof fn !== 'function') {
      throw DomainError.serviceUnavailable('APPS_CATALOG_PROXY_PORT_METHOD_UNAVAILABLE', { port, method });
    }
    return fn.apply(target, args);
  }

  /**
   * Вызов исходящего порта Федерации v4.0 (`federation.sync`, `federation.route`,
   * `federation.clearing`). Проверяет отсутствие анкетных ПДн пайщиков-физлиц
   * (FR35, NFR10) и принадлежность имени `app` вызывающему пакету (NFR11).
   */
  private callFederationPort(grant: AppPortGrantRecord, port: string, method: string, args: unknown[]): unknown {
    const portMap: Record<string, object | undefined> = {
      [FEDERATION_SYNC_REMOTE_PORT]: this.federationSync,
      [FEDERATION_ROUTE_REMOTE_PORT]: this.federationRoute,
      [FEDERATION_CLEARING_REMOTE_PORT]: this.federationClearing,
    };
    const target = portMap[port] as Record<string, (..._a: unknown[]) => unknown> | undefined;
    const fn = target?.[method];
    if (typeof fn !== 'function') {
      throw DomainError.serviceUnavailable('APPS_CATALOG_PROXY_FEDERATION_PORT_UNAVAILABLE', { port, method });
    }
    assertNoPersonalData(args[0], `${port}.${method}`);
    assertFederationAppScope(grant, port, method, args[0]);
    return fn.apply(target, args);
  }

  private async callAiAssistantMention(rawInput: unknown): Promise<{ reply: string }> {
    let runner:
      | {
          invokeMentionForApp: (input: {
            username: string;
            contextType: string;
            contextId: string;
            contextSnapshot: string;
            message: string;
          }) => Promise<{ reply: string }>;
        }
      | undefined;
    try {
      runner = this.moduleRef?.get('AI_ASSISTANT_MENTION_RUNNER', { strict: false });
    } catch {
      runner = undefined;
    }
    if (!runner || typeof runner.invokeMentionForApp !== 'function') {
      return { reply: '' };
    }
    const payload = (rawInput ?? {}) as Record<string, unknown>;
    return runner.invokeMentionForApp({
      username: String(payload.username ?? ''),
      contextType: String(payload.contextType ?? ''),
      contextId: String(payload.contextId ?? ''),
      contextSnapshot: String(payload.contextSnapshot ?? ''),
      message: String(payload.message ?? ''),
    });
  }

  /**
   * Порты, ответ которых зависит от пакета: ядро само сверяет пакет со своим
   * перечнем. Порт не из этой группы — {@link NOT_SCOPED}.
   */
  private packageScoped(packageId: string, coopname: string, port: string, method: string, args: unknown[]): unknown {
    if (port === CAPITAL_PROJECT_ROOMS_PORT) return this.capitalRooms.call(packageId, method, args);
    if (port === POWERS_OF_ATTORNEY_REMOTE_PORT) return this.callPowersOfAttorney(packageId, coopname, method, args);
    if (port === BRANCH_CARD_REMOTE_PORT) return this.callBranchCard(packageId, coopname, method, args);
    if (port === COOP_CREDENTIAL_REMOTE_PORT) return this.coopCredential.call(packageId, method, args);
    if (port === MEMBER_IDENTITY_PORT) return this.memberIdentity.call(packageId, method, args);
    return this.extensionScoped(packageId, port, method, args);
  }

  private extensionScoped(packageId: string, port: string, method: string, args: unknown[]): unknown {
    if (isMarketplaceRemotePort(port)) return this.marketplace?.call(packageId, port, method, args);
    if (isEdubridgeRemotePort(port)) return this.edubridge?.call(packageId, port, method, args);
    if (isCapitalRemotePort(port)) return this.capital?.call(packageId, port, method, args);
    if (isSberkassaRemotePort(port)) return this.sberkassa?.call(packageId, port, method, args);
    if (port.startsWith(LEGACY_DATA_PORT_PREFIX)) {
      return this.legacyData?.call(packageId, port.slice(LEGACY_DATA_PORT_PREFIX.length), method, args);
    }
    if (port.startsWith(INTEGRATION_PORT_PREFIX)) {
      return this.integrations.get(packageId, port.slice(INTEGRATION_PORT_PREFIX.length));
    }
    return NOT_SCOPED;
  }

  /**
   * Карточка участка: ядро сверяет участок и председателя с цепью. Список —
   * открытые карточки; первый аргумент — пайщик, для которого строится страница.
   */
  private callBranchCard(packageId: string, coopname: string, method: string, args: unknown[]): Promise<unknown> {
    switch (method) {
      case 'create':
        return this.branchCard.create(packageId, coopname, args[0] as InnerAppBranchCardInput);
      case 'list':
        return this.branchCard.list(packageId, coopname, typeof args[0] === 'string' ? args[0] : undefined);
      default:
        throw DomainError.notFound('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN', { port: BRANCH_CARD_REMOTE_PORT, method });
    }
  }

  /** Методы реестра доверенностей с пакетом и кооперативом из заявки. */
  private callPowersOfAttorney(packageId: string, coopname: string, method: string, args: unknown[]): Promise<unknown> {
    switch (method) {
      case 'nextNumber':
        return this.powersOfAttorney.nextNumber(packageId, coopname);
      case 'register':
        return this.powersOfAttorney.register(packageId, coopname, args[0] as InnerAppPowerOfAttorneyRegistration);
      case 'resolve':
        return this.powersOfAttorney.resolve(packageId, args[0] as InnerAppPowerOfAttorneyResolution);
      case 'list':
        return this.powersOfAttorney.list(packageId, coopname, (args[0] ?? {}) as InnerAppPowerOfAttorneyFilter, args[1] as number, args[2] as number);
      default:
        throw DomainError.notFound('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN', { port: POWERS_OF_ATTORNEY_REMOTE_PORT, method });
    }
  }

  /**
   * Сигналы живого обновления приложения. Код сигнала — пакет заявки: чужим
   * именем приложение сигнал не пошлёт. Данных строки в сигнале нет.
   *
   * @throws DomainError `APPS_CATALOG_PROXY_APP_LIVE_FEED_INVALID` — список изменений составлен неверно.
   */
  private async publishLive(grant: AppPortGrantRecord, input: unknown): Promise<null> {
    const changes = liveChanges(input);
    if (changes === null) throw DomainError.badRequest('APPS_CATALOG_PROXY_APP_LIVE_FEED_INVALID', { package_id: grant.packageId });
    for (const change of changes) await this.chainChanges.publishApp(grant.packageId, change);
    return null;
  }

  /**
   * Отправка письма на внешний email по пакетному сценарию (например, приглашение
   * в мессенджер). Кооператив и получатель фиксируются ядром: приложение не может
   * подменить `coopname` или вызвать общий сценарий рассылок на чужой адрес.
   */
  private async notifyEmail(
    grant: AppPortGrantRecord,
    coopname: string,
    rawEmail: unknown,
    rawWorkflowId: unknown,
    rawPayload: unknown,
  ): Promise<unknown> {
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
    if (!email || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw DomainError.badRequest('APPS_CATALOG_PROXY_APP_EMAIL_INVALID', { package_id: grant.packageId });
    }
    const workflowId = typeof rawWorkflowId === 'string' ? rawWorkflowId : '';
    const payload =
      rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
        ? (rawPayload as Record<string, unknown>)
        : {};
    const target = this.targets.notification as { notify: (input: Record<string, unknown>) => Promise<unknown> };
    return target.notify({
      coopname,
      workflowId,
      to: {
        subscriberId: `email:${email}`,
        email,
      },
      payload,
    });
  }

  /**
   * Вызов в пределах заявки: метод открыт каталогом портов, порт заявлен
   * пакетом, письмо — по сценарию из белого списка писем кооператива.
   * Действия цепи сверяются с заявкой отдельно, в {@link transact}.
   */
  private assertAllowed(grant: AppPortGrantRecord, port: string, method: string, args: unknown[]): void {
    // Только свои ключи перечня: имя `constructor` или `toString` иначе брало
    // метод объекта и давало ответ 500 вместо 404 (находка Я21 аудита).
    const methods: readonly string[] | undefined = Object.prototype.hasOwnProperty.call(REMOTE_PORTS, port)
      ? (REMOTE_PORTS as Record<string, readonly string[]>)[port]
      : undefined;
    if (methods === undefined || !Array.isArray(methods) || !methods.includes(method)) {
      throw DomainError.notFound('APPS_CATALOG_PROXY_APP_PORT_UNKNOWN', { port, method });
    }
    if (!grant.ports.includes(port)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED', { package_id: grant.packageId, port });
    }
    if (port === 'notification') {
      if (method === 'notifyUser' && !isWorkflowAllowed(grant.packageId, String(args[1]))) {
        throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_WORKFLOW_NOT_ALLOWED', {
          package_id: grant.packageId,
          workflow: String(args[1]),
        });
      }
      if (method === 'notifyEmail') {
        const workflow = String(args[1]);
        const allowed = Object.prototype.hasOwnProperty.call(PACKAGE_NOTIFICATION_WORKFLOWS, grant.packageId)
          ? PACKAGE_NOTIFICATION_WORKFLOWS[grant.packageId].has(workflow)
          : false;
        if (!allowed) {
          throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_WORKFLOW_NOT_ALLOWED', {
            package_id: grant.packageId,
            workflow,
          });
        }
      }
    }
  }

  /**
   * Действия цепи по просьбе приложения. Ключ узла ядро берёт из своего
   * хранилища и приложению не отдаёт; подписант и разрешение ставятся здесь —
   * приложение не выбирает, от чьего имени действие проводится.
   */
  private async transact(
    grant: AppPortGrantRecord,
    coopname: string,
    input: InnerChainAction | InnerChainAction[],
    broadcast: boolean,
  ): Promise<unknown> {
    const actions = Array.isArray(input) ? input : [input];
    if (actions.length === 0) throw DomainError.badRequest('APPS_CATALOG_PROXY_APP_CHAIN_ACTIONS_EMPTY');
    for (const action of actions) {
      const id = `${String(action?.account)}::${String(action?.name)}`;
      if (!grant.chainActions.includes(id)) {
        throw DomainError.forbidden('APPS_CATALOG_PROXY_APP_CHAIN_ACTION_NOT_GRANTED', { package_id: grant.packageId, action: id });
      }
    }
    const wif = await this.vault.getWif(coopname);
    if (!wif) throw DomainError.internal('APPS_CATALOG_PROXY_APP_COOP_KEY_NOT_FOUND', { coopname });
    this.chain.initialize(coopname, wif);
    const signed = actions.map((action) => ({
      ...action,
      authorization: [{ actor: coopname, permission: 'active' }],
    }));
    return this.chain.transact(signed as InnerChainAction[], broadcast);
  }
}

/** Методы портов федерации, требующие совпадения `input.app` с декларацией `coopenomics.federation.app` пакета. */
const FEDERATION_APP_SCOPED_METHODS: ReadonlySet<string> = new Set([
  `${FEDERATION_SYNC_REMOTE_PORT}.publishChange`,
  `${FEDERATION_ROUTE_REMOTE_PORT}.reserve`,
  `${FEDERATION_ROUTE_REMOTE_PORT}.commit`,
  `${FEDERATION_ROUTE_REMOTE_PORT}.release`,
  `${FEDERATION_ROUTE_REMOTE_PORT}.sendCommand`,
  `${FEDERATION_CLEARING_REMOTE_PORT}.recordObligation`,
]);

function declaredFederationApp(grant: AppPortGrantRecord): string | null {
  if (!grant.registries || typeof grant.registries !== 'object') return null;
  const registries = grant.registries as Record<string, unknown>;
  return parseFederationManifest(registries.federation)?.app ?? null;
}

function requestedFederationApp(arg: unknown): string | null {
  if (!arg || typeof arg !== 'object') return null;
  const app = (arg as Record<string, unknown>).app;
  return typeof app === 'string' ? app : null;
}

function assertFederationAppScope(grant: AppPortGrantRecord, port: string, method: string, arg: unknown): void {
  if (!FEDERATION_APP_SCOPED_METHODS.has(`${port}.${method}`)) return;
  const declaredApp = declaredFederationApp(grant);
  const requestedApp = requestedFederationApp(arg);
  if (declaredApp && requestedApp === declaredApp) return;
  throw new IntercoopError(
    IntercoopErrorCode.INTERCOOP_APP_INVALID,
    // i18n-ignore: диагностический ответ межузлового протокола intercoop, клиент разбирает code
    `Пакет ${grant.packageId} не вправе выполнять ${port}.${method} от имени приложения "${requestedApp ?? ''}"`,
    { httpStatus: 403, retryable: false, params: { package_id: grant.packageId, app: requestedApp } },
  );
}

/** Имя таблицы базы приложения, ключ строки и учётное имя пайщика. */
const LIVE_TABLE = /^[a-z][a-z0-9_]{0,62}$/;
const LIVE_KEY = /^[A-Za-z0-9._:@-]{0,128}$/;
const LIVE_OWNER = /^[a-z1-5.]{1,12}$/;
/** Предел изменений в одном вызове и владельцев строки. */
const LIVE_CHANGES_MAX = 50;
const LIVE_OWNERS_MAX = 20;

/** Изменения таблиц приложения из вызова порта; `null` — составлены неверно. */
function liveChanges(input: unknown): InnerAppLiveChange[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > LIVE_CHANGES_MAX) return null;
  const changes = input.map(liveChange);
  return changes.every((change): change is InnerAppLiveChange => change !== null) ? changes : null;
}

function liveChange(item: unknown): InnerAppLiveChange | null {
  const { table, key, staffOnly, owners } = (item ?? {}) as Record<string, unknown>;
  if (typeof table !== 'string' || !LIVE_TABLE.test(table)) return null;
  const rowKey = key === undefined || key === null ? '' : String(key);
  const list = liveOwners(owners);
  if (!LIVE_KEY.test(rowKey) || list === null) return null;
  return { table, key: rowKey, staffOnly: staffOnly === true, owners: list };
}

/** Владельцы строки; `null` — не список учётных имён либо длиннее предела. */
function liveOwners(owners: unknown): string[] | null {
  const list = owners === undefined ? [] : owners;
  if (!Array.isArray(list) || list.length > LIVE_OWNERS_MAX) return null;
  return list.every((o) => typeof o === 'string' && LIVE_OWNER.test(o)) ? (list as string[]) : null;
}
