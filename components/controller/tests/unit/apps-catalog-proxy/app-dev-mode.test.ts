import { BadGatewayException, NotFoundException } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import {
  AppDevSessionService,
  MAINNET_CHAIN_ID,
  appsDevModeRefusal,
} from '../../../src/extensions/apps-catalog-proxy/application/services/app-dev-session.service';
import {
  AppDevController,
  AppDevUpgradeProxy,
  orchestratorUpgradeHead,
  parseDevFrameUrl,
} from '../../../src/extensions/apps-catalog-proxy/application/controllers/app-dev.controller';
import { AppPortGrantsController } from '../../../src/extensions/apps-catalog-proxy/application/controllers/app-ports.controller';
import { AppFrontendFilesController } from '../../../src/extensions/apps-catalog-proxy/application/controllers/app-frontend-files.controller';
import { AppsCatalogInstallScriptController } from '../../../src/extensions/apps-catalog-proxy/application/controllers/install-script.controller';
import { framePolicy } from '../../../src/extensions/apps-catalog-proxy/application/services/app-frame-capabilities.service';

/**
 * Режим разработки приложений каталога (`app-kit dev`, решение владельца
 * 04.12.2026): ядро подключает приложение из исходников разработчика —
 * права из манифеста без согласия председателя, фронт версии `dev` через
 * оркестратор, вебсокет горячей замены модулей. Только на стенде разработки.
 */
const PKG = '@voskhod/marketplace';
const STAND = 'https://voskhod-test-5.int.coopenomics.world/backend';
const DESCRIPTOR = { coopenomicsFrontend: 'frame', workspace: { name: 'marketplace', title: 'Стол заказов', icon: 'store' }, entry: 'index.html' };
const MANIFEST = { ports: ['document', 'maps.yandex', 'неизвестный'], chainActions: ['marketplace::createorder'] };

function config(values: Record<string, string | undefined>) {
  return { get: (key: string) => values[key] } as any;
}

function sessions(flag: string | undefined = 'true'): AppDevSessionService {
  return new AppDevSessionService(config({ APPS_DEV_MODE: flag, NODE_ENV: 'development', CHAIN_ID: 'stand-chain' }));
}

function harness(flag: string | undefined = 'true') {
  const dev = sessions(flag);
  // Публичный адрес ядра берётся из настроек узла; в тесте — адрес стенда 5.
  jest.spyOn(dev, 'frontendBase').mockImplementation((scope, name) => sessions().frontendBase(scope, name, STAND));
  const catalog = {
    startDevApp: jest.fn(async () => ({ status: 'applied', packageId: PKG })),
    reloadDevApp: jest.fn(async () => ({ status: 'applied', packageId: PKG })),
    stopDevApp: jest.fn(async () => undefined),
  };
  const ctrl = new AppDevController(dev, catalog as any, config({ SERVER_SECRET: 'node-secret' }));
  return { dev, catalog, ctrl };
}

const code = async (run: () => Promise<unknown>): Promise<string> => {
  try {
    await run();
  } catch (e) {
    if (e instanceof DomainError) return e.code;
    return e instanceof Error ? e.constructor.name : String(e);
  }
  return 'отказа нет';
};

describe('Режим разработки — запрет на узлах сети', () => {
  it('[apps.dev-mode.core-guard.happy.01] стенд разработки с флагом — ядро стартует, режим включён', () => {
    const dev = sessions('true');
    expect(() => dev.onModuleInit()).not.toThrow();
    expect(dev.enabled).toBe(true);
    expect(appsDevModeRefusal({ flag: 'true', nodeEnv: 'development', chainId: 'stand-chain' })).toBeNull();
  });

  it('[apps.dev-mode.core-guard.break.01] флаг на узле тестовой или основной сети — ядро не стартует', () => {
    const testnet = new AppDevSessionService(config({ APPS_DEV_MODE: 'true', NODE_ENV: 'production', CHAIN_ID: 'testnet-chain' }));
    expect(() => testnet.onModuleInit()).toThrow(/NODE_ENV=production/);
    const mainnet = new AppDevSessionService(config({ APPS_DEV_MODE: '1', NODE_ENV: 'development', CHAIN_ID: MAINNET_CHAIN_ID }));
    expect(() => mainnet.onModuleInit()).toThrow(/основной сети/);
  });

  it('[apps.dev-mode.core-guard.side.01] без флага узел сети стартует как прежде, режима нет', () => {
    const node = new AppDevSessionService(config({ APPS_DEV_MODE: undefined, NODE_ENV: 'production', CHAIN_ID: MAINNET_CHAIN_ID }));
    expect(() => node.onModuleInit()).not.toThrow();
    expect(node.enabled).toBe(false);
    expect(new AppDevSessionService(config({ APPS_DEV_MODE: 'false', NODE_ENV: 'development' })).enabled).toBe(false);
  });
});

describe('Режим разработки — подключение из исходников', () => {
  it('[apps.dev-mode.core.happy.01] подключение: права из манифеста, путь рамки под путём ядра, оркестратор получает исходники', async () => {
    const { dev, catalog, ctrl } = harness();
    expect(sessions().frontendBase('voskhod', 'marketplace', STAND)).toBe('/backend/v1/apps-frontend/voskhod/marketplace/dev/');
    expect(sessions().frontendBase('voskhod', 'marketplace', 'http://127.0.0.1:2998')).toBe('/v1/apps-frontend/voskhod/marketplace/dev/');
    const res = await ctrl.start('node-secret', 'voskhod', 'marketplace', {
      coopenomics: MANIFEST,
      descriptor: DESCRIPTOR,
      backend: { sourceDir: '/home/admin/app-marketplace/backend' },
      frontend: { sourceDir: '/home/admin/app-marketplace/frontend', image: 'node:22-slim' },
    });
    expect(res.version).toBe('dev');
    expect(res.frontend_base).toMatch(/\/v1\/apps-frontend\/voskhod\/marketplace\/dev\/$/);
    expect(catalog.startDevApp).toHaveBeenCalledWith(PKG, expect.objectContaining({
      backend: { sourceDir: '/home/admin/app-marketplace/backend' },
      frontend: expect.objectContaining({ sourceDir: '/home/admin/app-marketplace/frontend', base: res.frontend_base }),
    }));
    const session = dev.get(PKG);
    // Неизвестный порт отброшен тем же правилом, что у заявки выпуска.
    expect(session?.ports).toEqual(expect.arrayContaining(['document', 'maps.yandex']));
    expect(session?.ports).not.toContain('неизвестный');
    expect(session?.backend).toBe(true);
  });

  it('[apps.dev-mode.core.break.01] без флага маршрут неотличим от несуществующего; чужой секрет — отказ', async () => {
    const off = harness('false');
    await expect(off.ctrl.start('node-secret', 'voskhod', 'marketplace', { descriptor: DESCRIPTOR })).rejects.toBeInstanceOf(NotFoundException);
    const on = harness();
    expect(await code(() => on.ctrl.start('чужой', 'voskhod', 'marketplace', { descriptor: DESCRIPTOR }))).toBe('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
    expect(await code(() => on.ctrl.start(undefined, 'voskhod', 'marketplace', { descriptor: DESCRIPTOR }))).toBe('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
    expect(on.catalog.startDevApp).not.toHaveBeenCalled();
  });

  it('[apps.dev-mode.core.break.02] оркестратор отказал — подключение закрыто, стол остаётся на выпуске', async () => {
    const { dev, catalog, ctrl } = harness();
    catalog.startDevApp.mockRejectedValueOnce(new Error('папка исходников вне /home/dev'));
    await expect(ctrl.start('node-secret', 'voskhod', 'marketplace', { descriptor: DESCRIPTOR, backend: {} })).rejects.toBeInstanceOf(BadGatewayException);
    expect(dev.isActive(PKG)).toBe(false);
    expect(catalog.stopDevApp).toHaveBeenCalledWith(PKG);
  });

  it('[apps.dev-mode.core.break.03] описатель фронта не рамка — отказ до запроса к оркестратору', async () => {
    const { catalog, ctrl } = harness();
    expect(await code(() => ctrl.start('node-secret', 'voskhod', 'marketplace', { descriptor: { coopenomicsFrontend: 'script' } }))).toBe('BadRequestException');
    expect(catalog.startDevApp).not.toHaveBeenCalled();
  });

  it('[apps.dev-mode.core.side.01] перезапуск: только фронт — оркестратор не трогается; с бэкендом — ждёт его готовности', async () => {
    const front = harness();
    await front.ctrl.start('node-secret', 'voskhod', 'marketplace', { descriptor: DESCRIPTOR });
    await expect(front.ctrl.reload('node-secret', 'voskhod', 'marketplace', { coopenomics: { ports: [] }, descriptor: DESCRIPTOR })).resolves.toEqual({ backend: null });
    expect(front.catalog.reloadDevApp).not.toHaveBeenCalled();
    expect(front.dev.get(PKG)?.ports).toEqual([]);

    const full = harness();
    await full.ctrl.start('node-secret', 'voskhod', 'marketplace', { descriptor: DESCRIPTOR, backend: { sourceDir: '/x' } });
    await full.ctrl.reload('node-secret', 'voskhod', 'marketplace', undefined);
    expect(full.catalog.reloadDevApp).toHaveBeenCalledWith(PKG);
    await expect(full.ctrl.reload('node-secret', 'voskhod', 'other', undefined)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('[apps.dev-mode.core.happy.02] выключение: подключение закрыто до снятия контейнеров у оркестратора', async () => {
    const { dev, catalog, ctrl } = harness();
    await ctrl.start('node-secret', 'voskhod', 'marketplace', { descriptor: DESCRIPTOR });
    catalog.stopDevApp.mockImplementationOnce(async () => {
      // Выпуск, который оркестратор вернёт следующим опросом, уже проходит согласие.
      expect(dev.isActive(PKG)).toBe(false);
    });
    await expect(ctrl.stop('node-secret', 'voskhod', 'marketplace')).resolves.toEqual({ stopped: true });
    await expect(ctrl.stop('node-secret', 'voskhod', 'marketplace')).resolves.toEqual({ stopped: false });
  });
});

describe('Режим разработки — согласие председателя и стол', () => {
  function grantsController(dev: AppDevSessionService) {
    const consents = { admit: jest.fn(async () => false) };
    const grants = { issue: jest.fn(async () => ({ token: 'apt_x', ports: ['document'], chainActions: [] })) };
    const registries = { declare: jest.fn(async () => undefined) };
    const ctrl = new AppPortGrantsController(grants as any, consents as any, config({ SERVER_SECRET: 'node-secret' }), registries as any, dev);
    return { ctrl, consents, grants };
  }

  it('[apps.dev-mode.consent.happy.01] заявка контейнера из исходников — без согласия председателя', async () => {
    const dev = sessions();
    dev.open('voskhod', 'marketplace', { coopenomics: MANIFEST });
    const { ctrl, consents } = grantsController(dev);
    await expect(ctrl.issue('node-secret', 'voskhod', 'marketplace', { ports: ['document'], version: 'dev' })).resolves.toMatchObject({ token: 'apt_x' });
    expect(consents.admit).not.toHaveBeenCalled();
  });

  it('[apps.dev-mode.consent.break.01] после выключения выпуск снова проходит согласие', async () => {
    const dev = sessions();
    dev.open('voskhod', 'marketplace', { coopenomics: MANIFEST });
    dev.close(PKG);
    const { ctrl, consents, grants } = grantsController(dev);
    expect(await code(() => ctrl.issue('node-secret', 'voskhod', 'marketplace', { ports: ['document'], version: '0.2.11' }))).toBe('APPS_CATALOG_PROXY_APP_CONSENT_REQUIRED');
    expect(consents.admit).toHaveBeenCalled();
    expect(grants.issue).not.toHaveBeenCalled();
  });

  it('[apps.dev-mode.desktop.happy.01] список фронтов и описатель: версия dev вместо выпуска, новое приложение тоже на столе', async () => {
    const dev = sessions();
    dev.open('voskhod', 'marketplace', { coopenomics: MANIFEST, descriptor: DESCRIPTOR });
    dev.open('voskhod', 'newapp', { coopenomics: {}, descriptor: DESCRIPTOR });
    const installed = [
      { packageId: PKG, scope: 'voskhod', name: 'marketplace', version: '0.2.11', sha256: 'a'.repeat(64), cachedAt: '2026-12-01T00:00:00.000Z' },
      { packageId: '@voskhod/other', scope: 'voskhod', name: 'other', version: '1.0.0', sha256: 'b'.repeat(64), cachedAt: '2026-12-01T00:00:00.000Z' },
    ];
    const overlay = dev.overlay(installed as any);
    expect(overlay.map((item) => `${item.packageId}@${item.version}`).sort()).toEqual(['@voskhod/marketplace@dev', '@voskhod/newapp@dev', '@voskhod/other@1.0.0']);
    expect(overlay.find((item) => item.packageId === PKG)?.sha256).toBe('');

    const headers: Record<string, string> = {};
    const res = { setHeader: (k: string, v: string) => (headers[k] = v), status: jest.fn() };
    const catalog = { orchestratorConfigured: true, fetchInstalledInstallScript: jest.fn() };
    const ctrl = new AppsCatalogInstallScriptController(catalog as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, dev);
    const code = await ctrl.execute('voskhod', 'marketplace', res as any);
    expect(JSON.parse(code)).toMatchObject({ coopenomicsFrontend: 'frame', entry: 'index.html' });
    expect(headers['X-Package-Version']).toBe('dev');
    expect(catalog.fetchInstalledInstallScript).not.toHaveBeenCalled();
  });

  it('[apps.dev-mode.desktop.side.01] без подключения список фронтов и описатель — выпуск, как прежде', () => {
    const dev = sessions();
    const installed = [{ packageId: PKG, scope: 'voskhod', name: 'marketplace', version: '0.2.11', sha256: 'a'.repeat(64), cachedAt: 'x' }];
    expect(dev.overlay(installed as any)).toBe(installed);
  });
});

describe('Режим разработки — файлы фронта и горячая замена модулей', () => {
  function filesController(dev: AppDevSessionService) {
    const catalog = {
      fetchFrontendFile: jest.fn(),
      fetchDevFrontendFile: jest.fn(async () => ({ status: 200, content: Buffer.from('<html>'), contentType: 'text/html' })),
    };
    const frameCapabilities = { capabilitiesOf: jest.fn(async () => ['maps.yandex']) };
    const headers: Record<string, string> = {};
    const res = { setHeader: (k: string, v: string) => (headers[k] = v), status: jest.fn() };
    jest.spyOn(dev, 'publicHost').mockReturnValue('voskhod-test-5.int.coopenomics.world');
    return { ctrl: new AppFrontendFilesController(catalog as any, frameCapabilities as any, dev), catalog, headers, res };
  }

  it('[apps.dev-mode.frontend.happy.01] страница рамки версии dev — с dev-сервера, со сверкой кэша, вебсокет к узлу разрешён', async () => {
    const dev = sessions();
    dev.open('voskhod', 'marketplace', { coopenomics: MANIFEST, descriptor: DESCRIPTOR });
    const { ctrl, catalog, headers, res } = filesController(dev);
    const req = { originalUrl: '/v1/apps-frontend/voskhod/marketplace/dev/index.html?t=1', headers: { accept: 'text/html' } };
    await ctrl.file('voskhod', 'marketplace', 'dev', 'index.html', res as any, req as any);
    expect(catalog.fetchDevFrontendFile).toHaveBeenCalledWith(PKG, 'index.html?t=1', 'text/html', undefined);
    expect(catalog.fetchFrontendFile).not.toHaveBeenCalled();
    // Dev-сервер заголовка кэша не дал — браузер сверяет файл при каждом открытии.
    expect(headers['Cache-Control']).toBe('no-cache');
    expect(headers.ETag).toBeUndefined();
    expect(headers['Access-Control-Allow-Origin']).toBe('*');
    expect(headers['Content-Security-Policy']).toBe(
      framePolicy(['maps.yandex'], { connect: ['wss://voskhod-test-5.int.coopenomics.world', 'ws://voskhod-test-5.int.coopenomics.world'] }),
    );
    expect(headers['Content-Security-Policy']).toMatch(/connect-src 'self' wss:\/\/voskhod-test-5\.int\.coopenomics\.world/);
  });

  // 04.12.2026: каждое открытие рамки скачивало сотни модулей заново (no-store).
  it('[apps.dev-mode.frontend.cache.happy] модуль версии dev — заголовки кэша Vite и метка переданы браузеру, сверка — к dev-серверу', async () => {
    const dev = sessions();
    dev.open('voskhod', 'marketplace', { coopenomics: MANIFEST, descriptor: DESCRIPTOR });
    const { ctrl, catalog, headers, res } = filesController(dev);
    catalog.fetchDevFrontendFile.mockResolvedValue({
      status: 200,
      content: Buffer.from('export {}'),
      contentType: 'text/javascript',
      cacheControl: 'max-age=31536000,immutable',
      etag: 'W/"1"',
    } as any);
    const req = { originalUrl: '/v1/apps-frontend/voskhod/marketplace/dev/node_modules/.vite/deps/vue.js?v=1', headers: { accept: '*/*' } };
    await ctrl.file('voskhod', 'marketplace', 'dev', 'node_modules/.vite/deps/vue.js', res as any, req as any);
    expect(headers['Cache-Control']).toBe('max-age=31536000,immutable');
    expect(headers.ETag).toBe('W/"1"');
    expect(catalog.fetchDevFrontendFile).toHaveBeenCalledWith(PKG, 'node_modules/.vite/deps/vue.js?v=1', '*/*', undefined);
  });

  it('[apps.dev-mode.frontend.cache.side] повторное открытие — метка браузера уходит dev-серверу, ответ 304 передан как есть', async () => {
    const dev = sessions();
    dev.open('voskhod', 'marketplace', { coopenomics: MANIFEST, descriptor: DESCRIPTOR });
    const { ctrl, catalog, headers, res } = filesController(dev);
    catalog.fetchDevFrontendFile.mockResolvedValue({ status: 304, content: Buffer.alloc(0), contentType: 'text/javascript', cacheControl: 'no-cache', etag: 'W/"1"' } as any);
    const req = { originalUrl: '/v1/apps-frontend/voskhod/marketplace/dev/src/main.ts', headers: { accept: '*/*', 'if-none-match': 'W/"1"' } };
    await ctrl.file('voskhod', 'marketplace', 'dev', 'src/main.ts', res as any, req as any);
    expect(catalog.fetchDevFrontendFile).toHaveBeenCalledWith(PKG, 'src/main.ts', '*/*', 'W/"1"');
    expect(res.status).toHaveBeenCalledWith(304);
    expect(headers['Cache-Control']).toBe('no-cache');
  });

  it('[apps.dev-mode.frontend.side.01] версия dev без подключения — обычный файл выпуска; политика выпуска без сети', async () => {
    const dev = sessions();
    const { ctrl, catalog, res } = filesController(dev);
    catalog.fetchFrontendFile.mockResolvedValue(null);
    await expect(ctrl.file('voskhod', 'marketplace', 'dev', 'index.html', res as any, { headers: {} } as any)).rejects.toThrow();
    expect(catalog.fetchDevFrontendFile).not.toHaveBeenCalled();
    expect(framePolicy()).toContain("connect-src 'none'");
  });

  it('[apps.dev-mode.core-hmr.happy.01] вебсокет рамки за nginx стенда — к оркестратору на путь фронта с секретом узла', () => {
    const target = parseDevFrameUrl('/backend/v1/apps-frontend/voskhod/marketplace/dev/?token=abc');
    expect(target).toEqual({ scope: 'voskhod', name: 'marketplace', rest: '', query: '?token=abc' });
    expect(parseDevFrameUrl('/v1/apps-frontend/voskhod/marketplace/dev/src/main.ts')).toMatchObject({ rest: 'src/main.ts' });
    const head = orchestratorUpgradeHead(target!, 'orchestrator:4000', { host: 'coopback:2998', upgrade: 'websocket', 'server-secret': 'подделка' }, 'node-secret');
    expect(head.startsWith('GET /v1/internal/extensions/dev/voskhod/marketplace/frontend/?token=abc HTTP/1.1\r\nhost: orchestrator:4000\r\n')).toBe(true);
    expect(head).toContain('server-secret: node-secret');
    expect(head).not.toContain('подделка');
    expect(head.endsWith('\r\n\r\n')).toBe(true);
  });

  it('[apps.dev-mode.core-hmr.break.01] вебсокет без подключения или к выпуску — соединение закрыто; чужие адреса не трогаются', () => {
    const dev = sessions();
    const catalog = { orchestratorEndpoint: () => ({ url: new URL('http://orchestrator:4000'), serverSecret: 'node-secret' }) };
    const proxy = new AppDevUpgradeProxy({} as any, dev, catalog as any);
    const socket = { destroy: jest.fn() };
    proxy.handle({ url: '/v1/apps-frontend/voskhod/marketplace/dev/?token=a', headers: {} } as any, socket as any, Buffer.alloc(0));
    expect(socket.destroy).toHaveBeenCalledTimes(1);
    proxy.handle({ url: '/v1/graphql', headers: {} } as any, socket as any, Buffer.alloc(0));
    proxy.handle({ url: '/v1/apps-frontend/voskhod/marketplace/0.2.11/index.html', headers: {} } as any, socket as any, Buffer.alloc(0));
    expect(socket.destroy).toHaveBeenCalledTimes(1);
    expect(parseDevFrameUrl('/v1/apps-frontend/voskhod/marketplace/dev/../../x')).toBeNull();
  });
});
