/**
 * Стандартный набор env-переменных расширения.
 *
 * SUBGRAPH_PORT     — порт, на котором subgraph слушает (например 3001)
 * JWT_SECRET        — общий секрет с core'ом для валидации JWT
 * COOPNAME          — account name кооператива-tenant'а
 * DATABASE_URL      — адрес собственной базы приложения (опц.): его задаёт
 *                     оркестратор, если манифест запрашивает базу
 *                     (`coopenomics.backend.database`); схему создаёт
 *                     `runAppMigrations` из `migrations/*.sql`
 * CORE_GRAPHQL_URL  — endpoint core subgraph'а для inter-extension fetch (опц.)
 * EVENTS_REDIS_URL / EVENTS_STREAM_PREFIX / EVENTS_TOPICS — шина событий узла:
 *                     их задаёт оркестратор, если манифест заявляет темы
 *                     (`events.chain`, `events.core` в `coopenomics.ports`)
 * TIMEZONE          — часовой пояс кооператива, как у ядра узла
 *                     (по умолчанию Europe/Moscow)
 * APP_PACKAGE_ID / APP_PORTS_URL / APP_PORTS_TOKEN / APP_PORTS_INBOUND_TOKEN —
 *                     порты приложений (01.12.2026): имя пакета, вход
 *                     посредника оркестратора, исходящий и входящий токены
 * APP_SECRETS_KEY   — ключ шифрования секретных настроек приложения
 *
 * Расширение читает их через `loadExtensionConfig()` на bootstrap; падает
 * сразу же если обязательное поле не задано — fail-fast, чтобы orchestrator
 * увидел unhealthy и не зарегистрировал subgraph.
 */
export interface ExtensionConfig {
  subgraphPort: number;
  /**
   * Секрет подписи токенов ядра. Оставлен для приложений, собранных до входа
   * портов; новому приложению секрет не передаётся — пайщика проверяет ядро
   * (`ExtensionAccessGuard`).
   */
  jwtSecret?: string;
  /** Адрес ядра для вызова портов (`CORE_PORTS_URL`). */
  corePortsUrl?: string;
  /** Токен приложения для вызова портов ядра (`CORE_PORTS_TOKEN`). */
  corePortsToken?: string;
  coopname: string;
  databaseUrl?: string;
  coreGraphqlUrl?: string;
  /** Часовой пояс кооператива (IANA), тот же, что у ядра узла. */
  timezone: string;
  /** Адрес Redis шины событий узла с ролью приложения (`EVENTS_REDIS_URL`). */
  eventsRedisUrl?: string;
  /** Префикс потоков шины (`EVENTS_STREAM_PREFIX`), например `bus:voskhod:`. */
  eventsStreamPrefix: string;
  /** Темы шины, заявленные приложением (`EVENTS_TOPICS`, через запятую). */
  eventsTopics: string[];
  /** Имя пакета приложения (`APP_PACKAGE_ID`), например `@voskhod/dadata`. */
  packageId?: string;
  /** Вход посредника портов приложений (`APP_PORTS_URL`). */
  appPortsUrl?: string;
  /** Токен вызова портов других приложений (`APP_PORTS_TOKEN`). */
  appPortsToken?: string;
  /** Токен, которым посредник входит в это приложение (`APP_PORTS_INBOUND_TOKEN`). */
  appPortsInboundToken?: string;
  /** Ключ шифрования секретных настроек, base64 32 байт (`APP_SECRETS_KEY`). */
  appSecretsKey?: string;
}

export class ExtensionConfigError extends Error {
  constructor(message: string) {
    super(`[extension-sdk] ${message}`);
    this.name = 'ExtensionConfigError';
  }
}

export function loadExtensionConfig(env: NodeJS.ProcessEnv = process.env): ExtensionConfig {
  const port = Number(env.SUBGRAPH_PORT);
  if (!Number.isFinite(port) || port <= 0) {
    throw new ExtensionConfigError('SUBGRAPH_PORT не задан или некорректен');
  }
  const jwtSecret = env.JWT_SECRET || undefined;
  const corePortsUrl = env.CORE_PORTS_URL || undefined;
  const corePortsToken = env.CORE_PORTS_TOKEN || undefined;
  // Доступ к ядру здесь не требуется: приложению без портов и без защищённых
  // запросов он ни к чему. Приложение, которому порты ядра обязательны,
  // проверяет corePortsUrl и corePortsToken само при старте.
  const coopname = env.COOPNAME;
  if (!coopname) {
    throw new ExtensionConfigError('COOPNAME не задан');
  }
  return {
    subgraphPort: port,
    jwtSecret,
    corePortsUrl,
    corePortsToken,
    coopname,
    databaseUrl: env.DATABASE_URL,
    coreGraphqlUrl: env.CORE_GRAPHQL_URL,
    timezone: env.TIMEZONE || 'Europe/Moscow',
    eventsRedisUrl: env.EVENTS_REDIS_URL || undefined,
    eventsStreamPrefix: env.EVENTS_STREAM_PREFIX || '',
    eventsTopics: (env.EVENTS_TOPICS || '').split(',').map((topic) => topic.trim()).filter(Boolean),
    packageId: env.APP_PACKAGE_ID || undefined,
    appPortsUrl: env.APP_PORTS_URL || undefined,
    appPortsToken: env.APP_PORTS_TOKEN || undefined,
    appPortsInboundToken: env.APP_PORTS_INBOUND_TOKEN || undefined,
    appSecretsKey: env.APP_SECRETS_KEY || undefined,
  };
}
