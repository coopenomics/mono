import { DynamicModule, Global, Module, type Provider } from '@nestjs/common';
import { CorePortsClient } from './core-ports.client';

/**
 * Порты ядра, доступные приложению по сети: имя порта в адресе вызова и
 * DI-токен `@coopenomics/innercoop`, под которым приложение его инжектит.
 * Токены — `Symbol.for(...)`: совпадают с токенами пакета innercoop без
 * зависимости SDK от него.
 */
export const REMOTE_PORT_TOKENS = {
  document: Symbol.for('Innercoop.CorePort.Document'),
  cooperativeVars: Symbol.for('Innercoop.CorePort.CooperativeVars'),
  accessToken: Symbol.for('Innercoop.CorePort.AccessToken'),
  account: Symbol.for('Innercoop.CorePort.Account'),
  chain: Symbol.for('Innercoop.CorePort.Chain'),
  notification: Symbol.for('Innercoop.CorePort.Notification'),
  userDirectory: Symbol.for('Innercoop.CorePort.UserDirectory'),
  liveFeed: Symbol.for('Innercoop.CorePort.LiveFeed'),
  extensionConfig: Symbol.for('Innercoop.CorePort.ExtensionConfig'),
  powersOfAttorney: Symbol.for('Innercoop.CorePort.AppPowersOfAttorney'),
  branchCard: Symbol.for('Innercoop.CorePort.AppBranchCard'),
  // Порты «Стола заказов» (03.12.2026, 487-46): ядро открывает их только его пакету.
  agreementCatalog: Symbol.for('Innercoop.CorePort.AgreementCatalog'),
  branch: Symbol.for('Innercoop.CorePort.Branch'),
  cooperativeLogo: Symbol.for('Innercoop.CorePort.CooperativeLogo'),
  council: Symbol.for('Innercoop.CorePort.Council'),
  documentApproval: Symbol.for('Innercoop.CorePort.DocumentApproval'),
  expenseChassis: Symbol.for('Innercoop.CrossPlugin.ExpenseChassis'),
  ledger2History: Symbol.for('Innercoop.CorePort.Ledger2History'),
  organization: Symbol.for('Innercoop.CorePort.Organization'),
  paymentDesk: Symbol.for('Innercoop.CorePort.PaymentDesk'),
  paymentMethod: Symbol.for('Innercoop.CorePort.PaymentMethod'),
  coopAuthorities: Symbol.for('Innercoop.CorePort.PowersOfAttorney'),
  programAgreement: Symbol.for('Innercoop.CorePort.ProgramAgreement'),
  sovietRobot: Symbol.for('Innercoop.CrossPlugin.SovietRobot'),
  userAvatar: Symbol.for('Innercoop.CorePort.UserAvatar'),
  userCertificate: Symbol.for('Innercoop.CorePort.UserCertificate'),
  userData: Symbol.for('Innercoop.CorePort.UserData'),
  userWallet: Symbol.for('Innercoop.CorePort.UserWallet'),
  verification: Symbol.for('Innercoop.CorePort.Verification'),
  // Обёртки ядра без порта innercoop того же вида: приложение строит из них свой адаптер.
  documentData: Symbol.for('Innercoop.AppRemote.DocumentData'),
  fileStorage: Symbol.for('Innercoop.AppRemote.FileStorage'),
  extensionRow: Symbol.for('Innercoop.AppRemote.ExtensionRow'),
  // Порты «Стола образования» (487-44): назначаемые роли, возврат из кошелька,
  // состояние платежа, одобрения председателя и причина отказа решения совета.
  roleAssignments: Symbol.for('Innercoop.CorePort.RoleAssignments'),
  walletWithdraw: Symbol.for('Innercoop.CorePort.WalletWithdraw'),
  payment: Symbol.for('Innercoop.CorePort.Payment'),
  chairmanApprovals: Symbol.for('Innercoop.CrossPlugin.ChairmanApprovals'),
  decisionDeclineReason: Symbol.for('Innercoop.CorePort.DecisionDeclineReason'),
  // Порты Федерации v4.0 (@coopenomics/intercoop, 99D-4).
  'federation.sync': Symbol.for('Intercoop.Port.Sync'),
  'federation.route': Symbol.for('Intercoop.Port.Route'),
  'federation.clearing': Symbol.for('Intercoop.Port.Clearing'),
} as const;

/** Изменение строки таблицы приложения для живого обновления экранов — без данных строки. */
export interface AppLiveChange {
  /** Таблица базы приложения. */
  table: string;
  /** Ключ строки; не задан — изменилась таблица целиком. */
  key?: string;
  /** Сигнал только персоналу: совету и назначенным приложением. */
  staffOnly?: boolean;
  /** Владельцы строки — учётные имена пайщиков, которым сигнал положен. */
  owners?: string[];
}

/**
 * Живое обновление экранов приложения (порт `liveFeed`, 487-39). После
 * записи в свою базу бэкенд сообщает ядру, какие таблицы изменились; стол
 * передаёт сигнал рамке приложения, рамка перечитывает экран.
 *
 * ```ts
 * constructor(@Inject(LIVE_FEED_PORT) private readonly live: IAppLiveFeed) {}
 * await this.live.publish([{ table: 'greetings_templates', key: id, staffOnly: true }]);
 * ```
 */
export interface IAppLiveFeed {
  publish(changes: AppLiveChange[]): Promise<void>;
}

/** DI-токен порта живого обновления. */
export const LIVE_FEED_PORT = REMOTE_PORT_TOKENS.liveFeed;

/**
 * Реестр доверенностей ядра со стороны приложения (порт `powersOfAttorney`,
 * 487-43). Пакет и кооператив ядро берёт из заявки приложения, поэтому в
 * аргументах их нет; меняются только доверенности типов своего пакета.
 * Формы записи — в `@coopenomics/innercoop` (`InnerAppPowerOfAttorney*`).
 */
export interface IAppPowersOfAttorneyRemote<Registration = unknown, Resolution = unknown, Filter = unknown, Row = unknown> {
  /** Следующий номер доверенности кооператива. */
  nextNumber(): Promise<number>;
  /** Доверенность подписана держателем — «на встречной подписи»; ответ — номер. */
  register(input: Registration): Promise<number>;
  /** Встречная подпись либо отказ; ответ — число изменённых доверенностей. */
  resolve(input: Resolution): Promise<number>;
  /** Доверенности типов пакета, новые первыми; не больше 200 за вызов. */
  list(filter?: Filter, limit?: number, offset?: number): Promise<{ rows: Row[]; total: number }>;
}

/** DI-токен реестра доверенностей ядра. */
export const POWERS_OF_ATTORNEY_REMOTE_PORT = REMOTE_PORT_TOKENS.powersOfAttorney;

/**
 * Карточки кооперативных участков (порт `branchCard`, 487-43): карточка
 * участка, учреждённого собранием, и открытые карточки всех участков.
 * Формы — `InnerAppBranchCardInput` и `InnerAppBranchCard` из innercoop.
 */
export interface IAppBranchCardRemote<Input = unknown, Card = unknown> {
  /** Создать карточку; `false` — карточка уже есть. */
  create(input: Input): Promise<boolean>;
  /** Открытые карточки участков; доступность приватного участка — для пайщика `username`. */
  list(username?: string): Promise<Card[]>;
}

/** DI-токен карточек участков. */
export const BRANCH_CARD_REMOTE_PORT = REMOTE_PORT_TOKENS.branchCard;

/** Имя порта ядра, доступного по сети. */
export type RemotePortName = keyof typeof REMOTE_PORT_TOKENS;

/**
 * Методы портов, открытые ядром по сети — зеркало каталога ядра
 * (`remote-ports.catalog.ts` расширения apps). Объект порта отвечает только
 * на них: Nest, Apollo и `JSON.stringify` спрашивают у провайдера служебные
 * свойства (`then`, `toJSON`, `onModuleInit`), и сетевой вызов на каждое
 * такое обращение ронял приложение отказом ядра.
 */
export const REMOTE_PORT_METHODS: Record<RemotePortName, readonly string[]> = {
  document: ['generate', 'getByHash', 'validateSigned', 'buildAggregate', 'fetchFromPeer', 'countersignAsCoop'],
  cooperativeVars: ['get'],
  accessToken: ['identify'],
  account: ['getDisplayName', 'getAccount', 'getAccounts'],
  // getAllRows — малые таблицы настроек (487-46: настройки контракта «Стола заказов»).
  chain: ['transact', 'getSingleRow', 'queryRows', 'getAllRows'],
  // Письмо — только по сценариям писем кооператива; служебный сценарий ядро отклонит.
  notification: ['notifyUser', 'notifyEmail', 'getDeliveries'],
  // findBySubject — пайщик по учётке CoopID (487-41); findByUsername — пайщик по имени учётной записи (487-45).
  userDirectory: ['findByRoles', 'findBySubject', 'findByUsername'],
  liveFeed: ['publish'],
  // Только «установлено ли расширение»: конфиг расширения ядро по сети не отдаёт.
  extensionConfig: ['isEnabled'],
  // Только доверенности типов пакета; номер и срок ведёт ядро (487-43).
  powersOfAttorney: ['nextNumber', 'register', 'resolve', 'list'],
  // Карточку участка ядро сверяет с цепью; список — открытая часть карточек.
  branchCard: ['create', 'list'],
  agreementCatalog: ['getAgreementById'],
  branch: ['getBranch', 'getBranches'],
  cooperativeLogo: ['getLogoUrl', 'remove', 'upload'],
  council: ['ensureProgram', 'getCoagreement', 'getDecisions', 'getPrograms'],
  documentApproval: ['isStepApproved', 'proposeOnboardingStep'],
  expenseChassis: ['attachPlanToProposal', 'listPlans', 'listProposalsByOwner', 'readProposalByHash', 'snapshotRequisites', 'validateRequisites'],
  ledger2History: ['getAccounts', 'getHistory', 'getWallets'],
  organization: ['findByUsername'],
  paymentDesk: [
    'confirmers',
    'createSystemOutgoingPayment',
    'declinePayoutRequest',
    'dropPayoutRequest',
    'getPayments',
    'getPayoutRequest',
    'registerPayoutRequest',
    'releasePayoutRequest',
    'setPaymentStatus',
  ],
  paymentMethod: ['get', 'list'],
  coopAuthorities: ['listLapsedAuthorities'],
  programAgreement: ['findProgramSignature', 'signProgramAgreement'],
  sovietRobot: ['isEnabled', 'requestDecision'],
  userAvatar: ['getAvatarUrl', 'getAvatarUrls'],
  userCertificate: ['getCertificateByUsername'],
  userData: ['get', 'save'],
  userWallet: ['findByUsername', 'findByWallet', 'findByWalletAndUsername'],
  verification: ['checkRequired'],
  // Данные документа по номеру реестра — для генерации ядром.
  documentData: ['saveData'],
  // Хранилище файлов: корзина — точная копия описания из ядра, тело — base64.
  fileStorage: ['put', 'getReadUrl', 'delete', 'head'],
  // Строка своего расширения в таблице extensions (состояние подключения советом).
  extensionRow: ['findByName', 'patchConfig', 'ensure', 'migrate'],
  // Порты «Стола образования» (487-44).
  roleAssignments: ['rolesOf', 'holdersOf'],
  walletWithdraw: ['createWithdraw'],
  payment: ['findByHash', 'findPayoutRequestByHash'],
  chairmanApprovals: ['list'],
  decisionDeclineReason: ['getDeclineReason'],
  // Порты Федерации v4.0 (99D-4).
  'federation.sync': ['publishChange', 'listPeers'],
  'federation.route': ['reserve', 'commit', 'release', 'sendCommand'],
  'federation.clearing': ['recordObligation', 'getEdgeBalance', 'getConversionRate'],
};

const PAYMENT_DATES = ['expired_at', 'completed_at', 'failed_at', 'created_at', 'updated_at'] as const;
const PAYOUT_DATES = ['created_at', 'decided_at'] as const;

/**
 * Поля `Date` в ответах портов. По сети дата приходит строкой ISO; объект
 * порта возвращает её `Date`, как порт в монолите, — перенесённый код
 * сравнивает и форматирует даты без правок. Путь: `поле`, `items[].поле`,
 * `[].поле` (ответ — массив).
 */
export const REMOTE_PORT_DATES: Partial<Record<RemotePortName, Readonly<Record<string, readonly string[]>>>> = {
  ledger2History: { getHistory: ['items[].createdAt'] },
  paymentMethod: { get: ['created_at', 'updated_at'], list: ['items[].created_at', 'items[].updated_at'] },
  paymentDesk: {
    getPayments: PAYMENT_DATES.map((f) => `items[].${f}`),
    setPaymentStatus: PAYMENT_DATES,
    createSystemOutgoingPayment: PAYMENT_DATES,
    releasePayoutRequest: PAYMENT_DATES,
    registerPayoutRequest: PAYOUT_DATES,
    getPayoutRequest: PAYOUT_DATES,
  },
  expenseChassis: { listPlans: ['[].dueDate', '[].paidAt'] },
  fileStorage: { head: ['lastModified'] },
  extensionRow: {
    findByName: ['created_at', 'updated_at'],
    patchConfig: ['created_at', 'updated_at'],
    ensure: ['created_at', 'updated_at'],
    migrate: ['created_at', 'updated_at'],
  },
  payment: {
    findByHash: PAYMENT_DATES,
    findPayoutRequestByHash: PAYOUT_DATES,
  },
};

/** Строка ISO по пути — в `Date`; `null`, пусто и уже `Date` остаются как есть. */
export function reviveDates<T>(value: T, paths: readonly string[]): T {
  for (const path of paths) reviveAt(value, path.split('.'));
  return value;
}

function reviveAt(node: unknown, steps: string[]): void {
  if (node === null || typeof node !== 'object' || steps.length === 0) return;
  const [step, ...rest] = steps;
  const many = step.endsWith('[]');
  const field = many ? step.slice(0, -2) : step;
  const target = field === '' ? node : (node as Record<string, unknown>)[field];
  if (many) {
    if (Array.isArray(target)) for (const item of target) reviveAt(item, rest);
    return;
  }
  if (rest.length > 0) return reviveAt(target, rest);
  const record = node as Record<string, unknown>;
  if (typeof record[field] === 'string' && record[field] !== '') record[field] = new Date(record[field] as string);
}

export interface ExtensionPortsOptions {
  /** Адрес ядра (`CORE_PORTS_URL`). */
  coreUrl: string;
  /** Токен приложения (`CORE_PORTS_TOKEN`). */
  token: string;
  /**
   * Порты, которые приложение использует. Те же имена стоят в манифесте
   * пакета (`coopenomics.ports`): незаявленный порт ядро отклонит.
   */
  ports: RemotePortName[];
  /** Предел ожидания вызова, мс. */
  timeoutMs?: number;
}

/**
 * Объект порта, каждый метод которого — вызов ядра по сети.
 *
 * `chain.initialize(username, wif)` — пустое действие: в монолите расширение
 * назначало подписанта своим ключом, вынесенному приложению ключ не
 * передаётся — действия цепи подписывает ядро. Метод оставлен, чтобы код
 * расширения переезжал без правок.
 */
export function remotePort(client: CorePortsClient, port: RemotePortName): object {
  const target: Record<string, (...args: unknown[]) => unknown> = {};
  for (const method of REMOTE_PORT_METHODS[port]) {
    const dates = REMOTE_PORT_DATES[port]?.[method];
    target[method] = dates
      ? async (...args: unknown[]) => reviveDates(await client.call(port, method, args), dates)
      : (...args: unknown[]) => client.call(port, method, args);
  }
  if (port === 'chain') target.initialize = () => undefined;
  if (port === 'userAvatar') {
    target.getAvatarUrls = async (usernames: unknown) => {
      const res = (await client.call('userAvatar', 'getAvatarUrls', [usernames])) as Record<string, string> | null;
      return new Map(Object.entries(res ?? {}));
    };
  }
  return Object.freeze(target);
}

/**
 * Модуль портов ядра для приложения каталога.
 *
 * ```ts
 * ExtensionPortsModule.forRoot({ coreUrl: cfg.corePortsUrl, token: cfg.corePortsToken, ports: ['document'] })
 * // в сервисе приложения — как в монолите:
 * constructor(@Inject(DOCUMENT_PORT) private readonly documents: IDocumentPort) {}
 * ```
 */
@Global()
@Module({})
export class ExtensionPortsModule {
  static forRoot(options: ExtensionPortsOptions): DynamicModule {
    const client = new CorePortsClient({ baseUrl: options.coreUrl, token: options.token, timeoutMs: options.timeoutMs });
    const providers: Provider[] = [
      { provide: CorePortsClient, useValue: client },
      ...options.ports.map((port) => ({ provide: REMOTE_PORT_TOKENS[port], useValue: remotePort(client, port) })),
    ];
    return { module: ExtensionPortsModule, providers, exports: providers.map((p) => (p as { provide: unknown }).provide) as any };
  }
}
