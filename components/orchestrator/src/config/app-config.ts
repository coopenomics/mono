/**
 * ENV-конфигурация orchestrator (per-tenant).
 *
 * Все обязательные поля fail-fast валидируются на bootstrap. Если orchestrator
 * стартует и не находит coopback subgraph URL — он не сможет ничего
 * скомпоновать; полагаться на default'ы для tenant'а опасно.
 */
export interface AppConfig {
  port: number;
  postgresUrl: string;
  coreSubgraphUrl: string;
  coopname: string;
  jwtSecret: string;
  compositionPollIntervalMs: number;
  /**
   * Режим разработки приложений (`app-kit dev`): оркестратор запускает
   * бэкенд приложения из исходников разработчика. Только стенды разработки.
   */
  appsDevMode: boolean;
}

/**
 * Идентификатор основной сети Коопеномики — тот же, что у ядра
 * (components/controller/src/config/config.ts).
 */
export const MAINNET_CHAIN_ID = '6e37f9ac0f0ea717bfdbf57d1dd5d7f0e2d773227d9659a63bbf86eec0326c1b';

/** Флаг режима разработки приложений: `true` либо `1`. */
export function appsDevModeRequested(env: NodeJS.ProcessEnv = process.env): boolean {
  const value = (env.APPS_DEV_MODE ?? '').trim().toLowerCase();
  return value === 'true' || value === '1';
}

/**
 * Режим разработки приложений допустим только на стенде разработки. Узлы
 * тестовой и основной сети плейбук запускает с `NODE_ENV=production`; основную
 * сеть узнаём ещё и по идентификатору цепи, если он передан оркестратору.
 * Флаг на таком узле — ошибка конфигурации: исходники разработчика вместо
 * выпуска, права без согласия председателя. Оркестратор не стартует.
 */
export function assertAppsDevModeAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if (!appsDevModeRequested(env)) return;
  if (env.NODE_ENV === 'production') {
    throw new AppConfigError('APPS_DEV_MODE=true запрещён на узле с NODE_ENV=production (тестовая и основная сеть)');
  }
  if (env.CHAIN_ID === MAINNET_CHAIN_ID) {
    throw new AppConfigError('APPS_DEV_MODE=true запрещён в основной сети');
  }
}

export class AppConfigError extends Error {
  constructor(msg: string) {
    super(`[orchestrator] ${msg}`);
    this.name = 'AppConfigError';
  }
}

export function loadAppConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = Number(env.GATEWAY_PORT ?? 4000);
  if (!Number.isFinite(port) || port <= 0) {
    throw new AppConfigError('GATEWAY_PORT некорректен');
  }
  const postgresUrl = env.DATABASE_URL;
  if (!postgresUrl) {
    throw new AppConfigError('DATABASE_URL не задан');
  }
  const coreSubgraphUrl = env.CORE_SUBGRAPH_URL;
  if (!coreSubgraphUrl) {
    throw new AppConfigError('CORE_SUBGRAPH_URL не задан (например http://coopback:2998/v1/graphql)');
  }
  const coopname = env.COOPNAME;
  if (!coopname) {
    throw new AppConfigError('COOPNAME не задан');
  }
  const jwtSecret = env.JWT_SECRET;
  if (!jwtSecret) {
    throw new AppConfigError('JWT_SECRET не задан');
  }
  assertAppsDevModeAllowed(env);
  return {
    port,
    postgresUrl,
    coreSubgraphUrl,
    coopname,
    jwtSecret,
    compositionPollIntervalMs: Number(env.COMPOSITION_POLL_INTERVAL_MS ?? 10000),
    appsDevMode: appsDevModeRequested(env),
  };
}
