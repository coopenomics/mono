import { appsDevModeRequested, assertAppsDevModeAllowed, loadAppConfig, MAINNET_CHAIN_ID } from './app-config';

const BASE: NodeJS.ProcessEnv = {
  DATABASE_URL: 'postgres://x',
  CORE_SUBGRAPH_URL: 'http://coopback:2998/v1/graphql',
  COOPNAME: 'voskhod',
  JWT_SECRET: 'secret',
};

describe('APPS_DEV_MODE — режим разработки приложений только на стенде', () => {
  it('[apps.dev-mode.guard.happy.01] стенд разработки — флаг принят, режим включён', () => {
    const cfg = loadAppConfig({ ...BASE, APPS_DEV_MODE: 'true' });
    expect(cfg.appsDevMode).toBe(true);
  });

  it('[apps.dev-mode.guard.side.01] флаг не задан либо выключен — режима нет, узел стартует как прежде', () => {
    expect(loadAppConfig({ ...BASE }).appsDevMode).toBe(false);
    expect(loadAppConfig({ ...BASE, APPS_DEV_MODE: 'false', NODE_ENV: 'production' }).appsDevMode).toBe(false);
    expect(appsDevModeRequested({ APPS_DEV_MODE: '1' })).toBe(true);
    expect(appsDevModeRequested({ APPS_DEV_MODE: '' })).toBe(false);
  });

  it('[apps.dev-mode.guard.break.01] узел тестовой или основной сети с флагом — оркестратор не стартует', () => {
    expect(() => loadAppConfig({ ...BASE, APPS_DEV_MODE: 'true', NODE_ENV: 'production' })).toThrow(/APPS_DEV_MODE/);
    expect(() => assertAppsDevModeAllowed({ APPS_DEV_MODE: 'true', CHAIN_ID: MAINNET_CHAIN_ID })).toThrow(/основной сети/);
  });
});
