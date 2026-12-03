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
  document: ['generate', 'getByHash', 'validateSigned', 'buildAggregate'],
  cooperativeVars: ['get'],
  accessToken: ['identify'],
  account: ['getDisplayName', 'getAccount', 'getAccounts'],
  chain: ['transact', 'getSingleRow', 'queryRows'],
  // Письмо — только по сценариям писем кооператива; служебный сценарий ядро отклонит.
  notification: ['notifyUser', 'getDeliveries'],
  // findBySubject — пайщик по учётке CoopID: «Карта кооператора» сопоставляет уведомление сети (487-41).
  userDirectory: ['findByRoles', 'findBySubject'],
  liveFeed: ['publish'],
  // Только «установлено ли расширение»: конфиг расширения ядро по сети не отдаёт.
  extensionConfig: ['isEnabled'],
  // Только доверенности типов пакета; номер и срок ведёт ядро (487-43).
  powersOfAttorney: ['nextNumber', 'register', 'resolve', 'list'],
  // Карточку участка ядро сверяет с цепью; список — открытая часть карточек.
  branchCard: ['create', 'list'],
};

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
    target[method] = (...args: unknown[]) => client.call(port, method, args);
  }
  if (port === 'chain') target.initialize = () => undefined;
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
