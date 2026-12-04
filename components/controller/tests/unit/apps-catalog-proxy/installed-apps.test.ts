/**
 * Установленные приложения каталога на узле (487-48): фронты из кэша
 * оркестратора вместе с бэкендами из его реестра. Приложение без своего стола
 * (только бэкенд и настройки в каталоге) установлено, когда его бэкенд в
 * реестре; иначе страница приложения вечно показывала бы «не установлено».
 *
 * Реестр случаев: test-registry/apps.catalog-access.yaml (apps.access.installed.*)
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { configurePlatformSettings } from '@coopenomics/extension-kit';
import { AppsCatalogHttpService } from '~/extensions/apps-catalog-proxy/infrastructure/apps-catalog-http.service';

configurePlatformSettings({ coopname: 'romashka', blockchain: {} } as any);

type Routes = Record<string, { status: number; body: unknown }>;

async function orchestrator(routes: Routes): Promise<{ base: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    const route = routes[req.url ?? ''] ?? { status: 404, body: { message: 'Cannot GET' } };
    res.writeHead(route.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(route.body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, close: () => server.close() };
}

function service(base: string): AppsCatalogHttpService {
  const values: Record<string, string | undefined> = { ORCHESTRATOR_URL: base, SERVER_SECRET: 'node-secret' };
  return new AppsCatalogHttpService({ get: (k: string) => values[k] } as any, { getWif: async () => undefined } as any);
}

const FRONTENDS = { status: 200, body: { items: [{ packageId: '@voskhod/greetings', version: '0.1.9' }] } };

describe('установленные приложения каталога на узле', () => {
  it('happy: приложение без стола установлено по реестру бэкендов, версия — из реестра', async () => {
    const orch = await orchestrator({
      '/v1/internal/extensions/frontend': FRONTENDS,
      '/v1/internal/extensions/installed': {
        status: 200,
        body: {
          items: [
            { packageId: '@voskhod/greetings', version: '0.1.9', active: true },
            { packageId: '@voskhod/dadata', version: '0.2.0', active: true },
            { packageId: '@voskhod/legacy', version: 'active', active: true },
          ],
        },
      },
    });
    try {
      expect(await service(orch.base).tryListInstalledApps()).toEqual([
        { packageId: '@voskhod/greetings', version: '0.1.9', desk: true, schemaExcluded: null },
        { packageId: '@voskhod/dadata', version: '0.2.0', desk: false, schemaExcluded: null },
        // Прежняя запись реестра без номера версии: установлено, версия неизвестна.
        { packageId: '@voskhod/legacy', version: null, desk: false, schemaExcluded: null },
      ]);
    } finally {
      orch.close();
    }
  });

  it('side: оркестратор прежней версии без списка бэкендов — установленные считаются по фронтам', async () => {
    const orch = await orchestrator({ '/v1/internal/extensions/frontend': FRONTENDS });
    try {
      expect(await service(orch.base).tryListInstalledApps()).toEqual([
        { packageId: '@voskhod/greetings', version: '0.1.9', desk: true, schemaExcluded: null },
      ]);
    } finally {
      orch.close();
    }
  });

  it('break: оркестратор не ответил — null, витрина пишет «оркестратор не отвечает», а не «не установлено»', async () => {
    const orch = await orchestrator({ '/v1/internal/extensions/frontend': { status: 502, body: {} } });
    try {
      expect(await service(orch.base).tryListInstalledApps()).toBeNull();
    } finally {
      orch.close();
    }
  });

  // 03.12.2026: шлюз исключил приложение из схемы — страница приложения
  // показывает причину, а не общую ошибку запроса.
  it('side: шлюз не подключил приложение к схеме — причина из реестра оркестратора', async () => {
    const reason = 'схема @voskhod/greetings нарушает правило схемы платформы: Decision — тип без приставки приложения';
    const orch = await orchestrator({
      '/v1/internal/extensions/frontend': FRONTENDS,
      '/v1/internal/extensions/installed': {
        status: 200,
        body: { items: [{ packageId: '@voskhod/greetings', version: '0.1.9', active: true, schemaExcluded: reason }] },
      },
    });
    try {
      expect(await service(orch.base).tryListInstalledApps()).toEqual([
        { packageId: '@voskhod/greetings', version: '0.1.9', desk: true, schemaExcluded: reason },
      ]);
    } finally {
      orch.close();
    }
  });
});

describe('фронты для меню стола, когда оркестратор молчит', () => {
  it('[apps.access.installed.side.02] оркестратор не ответил — меню получает последний полученный список, а не пустой', async () => {
    const orch = await orchestrator({ '/v1/internal/extensions/frontend': FRONTENDS });
    const catalog = service(orch.base);
    try {
      expect(await catalog.listInstalledFrontends()).toEqual(FRONTENDS.body.items);
    } finally {
      orch.close();
    }
    // Оркестратор перестал отвечать: меню остаётся, витрина видит «молчит».
    expect(await catalog.listInstalledFrontends()).toEqual(FRONTENDS.body.items);
    expect(await catalog.tryListInstalledFrontends()).toBeNull();
  });

  it('[apps.access.installed.side.03] оркестратор ни разу не ответил — список пуст', async () => {
    const orch = await orchestrator({});
    orch.close();
    expect(await service(orch.base).listInstalledFrontends()).toEqual([]);
  });
});

