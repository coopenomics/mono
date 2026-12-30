/**
 * @fileoverview Юнит-тесты CatalogDeliveryReleaseMetadata (Story 10.5b): получение
 * install-spec из npm-манифеста catalog-delivery registry. Сеть подменена mock'ом
 * global.fetch. Вход в каталог — tenant JWT от ядра (487-34).
 */
import { CatalogDeliveryReleaseMetadata, isDatabaseRequested, splitPackageId } from './catalog-delivery-release-metadata.impl';
import { CatalogTenantToken } from './catalog-tenant-token';

const PACKUMENT = {
  'dist-tags': { latest: '1.2.0' },
  versions: {
    '1.2.0': {
      coopenomics: {
        backend: {
          image: 'registry.coopenomics.world/voskhod/chatcoop:1.2.0',
          subgraphPort: 3001,
          healthcheck: '/_health',
        },
        frontend: {
          tarball: '@voskhod/chatcoop@1.2.0',
          installSha256: 'c'.repeat(64),
        },
      },
    },
    '0.9.0': {},
  },
};

describe('splitPackageId', () => {
  it('распиливает @scope/name и отбрасывает мусор', () => {
    expect(splitPackageId('@voskhod/chatcoop')).toEqual({ scope: 'voskhod', name: 'chatcoop' });
    expect(splitPackageId('chatcoop')).toBeNull();
    expect(splitPackageId('@Bad/Name')).toBeNull();
  });
});

describe('isDatabaseRequested (487-42)', () => {
  it('happy: объект параметров и true — пакет получает свою базу', () => {
    expect(isDatabaseRequested({})).toBe(true);
    expect(isDatabaseRequested(true)).toBe(true);
  });

  it('side: нет поля, false, null, строка, массив — базы нет', () => {
    for (const value of [undefined, false, null, 'yes', [], 1]) expect(isDatabaseRequested(value)).toBe(false);
  });
});

describe('CatalogDeliveryReleaseMetadata', () => {
  const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];

  const buildFetch =
    (packument: unknown) =>
    async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const u = String(url);
      calls.push({
        url: u,
        method: init?.method ?? 'GET',
        headers: (init?.headers ?? {}) as Record<string, string>,
      });
      if (u.includes('/token')) {
        return new Response(JSON.stringify({ token: 'per-package-jwt' }), { status: 200 });
      }
      return new Response(JSON.stringify(packument), { status: 200 });
    };

  const tenantToken = (value: string | null = 'tenant-jwt') => {
    const token = new CatalogTenantToken();
    if (value !== null) token.set(value);
    return token;
  };
  const build = (token = tenantToken()) =>
    new CatalogDeliveryReleaseMetadata(
      {
        catalogDeliveryBaseUrl: 'http://catalog-delivery:3001',
        coopname: 'voskhod',
      },
      token,
    );

  beforeEach(() => {
    calls.length = 0;
    global.fetch = buildFetch(PACKUMENT) as typeof fetch;
  });

  it('строит spec из coopenomics.backend: container/url/health/pullJwt/env', async () => {
    const spec = await build().fetchInstallSpec({
      packageId: '@voskhod/chatcoop',
      version: '1.2.0',
    });
    expect(spec).toEqual({
      version: '1.2.0',
      url: 'http://ext-chatcoop:3001/v1/graphql',
      healthUrl: 'http://ext-chatcoop:3001/_health',
      imageRef: 'registry.coopenomics.world/voskhod/chatcoop:1.2.0',
      containerName: 'ext-chatcoop',
      pullJwt: 'per-package-jwt',
      // Секрета ядра в окружении контейнера нет (487-17): пайщика приложение
      // опознаёт через порт ядра, токен приложения добавляет установка.
      containerEnv: {
        SUBGRAPH_PORT: '3001',
        COOPNAME: 'voskhod',
        TIMEZONE: process.env.TIMEZONE || 'Europe/Moscow',
      },
      // Манифест пакета портов не заявляет — заявка пустая.
      corePorts: { ports: [], chainActions: [] },
      // Манифест базы не запрашивает — контейнер без DATABASE_URL.
      database: false,
      // Порты приложений (487-48) манифест не заявляет — пусто.
      appPorts: { provides: [], uses: [], publicPaths: [] },
    });

    // токен пакета выдаётся по tenant JWT кооператива, подписи запроса нет
    const tokenCall = calls.find((c) => c.url.includes('/token'));
    expect(tokenCall?.method).toBe('POST');
    expect(tokenCall?.headers['Authorization']).toBe('Bearer tenant-jwt');
    expect(tokenCall?.headers['X-Signature']).toBeUndefined();
    // registry-запрос с Bearer per-package JWT
    const regCall = calls.find((c) => c.url.includes('/registry/'));
    expect(regCall?.headers['Authorization']).toBe('Bearer per-package-jwt');
  });

  it('happy: манифест запрашивает базу — spec несёт database: true (487-42)', async () => {
    const withDb = structuredClone(PACKUMENT) as typeof PACKUMENT;
    (withDb.versions['1.2.0'].coopenomics.backend as Record<string, unknown>).database = {};
    global.fetch = buildFetch(withDb) as typeof fetch;
    const spec = await build().fetchInstallSpec({ packageId: '@voskhod/chatcoop', version: '1.2.0' });
    expect(spec?.database).toBe(true);
  });

  it('happy: манифест заявляет порты приложений — spec несёт provides/uses без мусора (487-48)', async () => {
    const withPorts = structuredClone(PACKUMENT) as typeof PACKUMENT;
    const manifest = withPorts.versions['1.2.0'].coopenomics as Record<string, unknown>;
    manifest.provides = ['organization-lookup', 'organization-lookup', 'Bad Name', 42];
    manifest.uses = ['matrix-room-messaging', '../etc'];
    // Публичные пути (487-42): выход наверх, абсолютный путь и прописные отброшены.
    manifest.publicPaths = ['livekit-webhook', 'calendar/feed.ics', '../app-ports/x', '/abs', 'a/../b', 'Upper', 'a//b', 7];
    global.fetch = buildFetch(withPorts) as typeof fetch;
    const spec = await build().fetchInstallSpec({ packageId: '@voskhod/chatcoop', version: '1.2.0' });
    expect(spec?.appPorts).toEqual({
      provides: ['organization-lookup'],
      uses: ['matrix-room-messaging'],
      publicPaths: ['livekit-webhook', 'calendar/feed.ics'],
    });
  });

  it('happy: манифест объявляет шаги совета и документы в реестрах ядра — spec несёт объявление для ядра (487-46)', async () => {
    const withRegistries = structuredClone(PACKUMENT) as typeof PACKUMENT;
    const manifest = withRegistries.versions['1.2.0'].coopenomics as Record<string, unknown>;
    const coreRegistries = { onboardingSteps: [{ step_key: 'marketplace_provision', order: 10 }], documents: [] };
    manifest.coreRegistries = coreRegistries;
    global.fetch = buildFetch(withRegistries) as typeof fetch;
    const spec = await build().fetchInstallSpec({ packageId: '@voskhod/chatcoop', version: '1.2.0' });
    expect(spec?.corePorts?.registries).toEqual(coreRegistries);
  });

  it('side: объявление в реестрах ядра не объект (строка, массив) — в spec его нет (487-46)', async () => {
    for (const bad of ['x', [{ step_key: 'a' }]]) {
      const pkg = structuredClone(PACKUMENT) as typeof PACKUMENT;
      (pkg.versions['1.2.0'].coopenomics as Record<string, unknown>).coreRegistries = bad;
      global.fetch = buildFetch(pkg) as typeof fetch;
      const spec = await build().fetchInstallSpec({ packageId: '@voskhod/chatcoop', version: '1.2.0' });
      expect(spec?.corePorts?.registries).toBeUndefined();
    }
  });

  it('happy: манифест с coopenomics.federation добавляет federation.* порты и передаёт декларацию в registries (99D-4)', async () => {
    const withFederation = structuredClone(PACKUMENT) as typeof PACKUMENT;
    const manifest = withFederation.versions['1.2.0'].coopenomics as Record<string, unknown>;
    manifest.ports = ['document'];
    manifest.federation = {
      app: 'probe',
      dtoVersions: ['1.0'],
      ports: ['federation.sync', 'federation.route', 'federation.clearing'],
      hooks: ['onSync', 'onRoute', 'onClearingEvent'],
    };
    global.fetch = buildFetch(withFederation) as typeof fetch;
    const spec = await build().fetchInstallSpec({ packageId: '@voskhod/chatcoop', version: '1.2.0' });
    expect(spec?.corePorts?.ports).toEqual([
      'document',
      'federation.clearing',
      'federation.route',
      'federation.sync',
    ]);
    expect(spec?.corePorts?.registries).toEqual({
      federation: {
        app: 'probe',
        dtoVersions: ['1.0'],
        ports: ['federation.clearing', 'federation.route', 'federation.sync'],
        hooks: ['onClearingEvent', 'onRoute', 'onSync'],
      },
    });
  });

  it('side: манифест без coopenomics.federation полностью обратно совместим (99D-4)', async () => {
    const spec = await build().fetchInstallSpec({ packageId: '@voskhod/chatcoop', version: '1.2.0' });
    expect(spec?.corePorts?.registries).toBeUndefined();
  });

  it('break: tenant JWT от ядра ещё не получен — в каталог не ходим', async () => {
    await expect(
      build(tenantToken(null)).fetchInstallSpec({ packageId: '@voskhod/chatcoop', version: '' }),
    ).rejects.toThrow(/tenant JWT/);
    expect(calls).toEqual([]);
  });

  it('latestVersion → dist-tags.latest пакета для кооператива', async () => {
    expect(await build().latestVersion('@voskhod/chatcoop')).toBe('1.2.0');
    global.fetch = buildFetch({ versions: {} }) as typeof fetch;
    expect(await build().latestVersion('@voskhod/chatcoop')).toBeNull();
  });

  it("version='' → dist-tags.latest", async () => {
    const spec = await build().fetchInstallSpec({ packageId: '@voskhod/chatcoop', version: '' });
    expect(spec?.imageRef).toContain(':1.2.0');
  });

  it('версия без coopenomics.backend → null (frontend-only)', async () => {
    const spec = await build().fetchInstallSpec({
      packageId: '@voskhod/chatcoop',
      version: '0.9.0',
    });
    expect(spec).toBeNull();
  });

  it('packageId без scope-формы → null без сетевых вызовов', async () => {
    const spec = await build().fetchInstallSpec({ packageId: 'demoapp', version: '1.0.0' });
    expect(spec).toBeNull();
    expect(calls).toEqual([]);
  });

  describe('fetchInstallSha256 (E12-2, FrontendManifestVerifierPort)', () => {
    it('возвращает coopenomics.frontend.installSha256 версии', async () => {
      const sha = await build().fetchInstallSha256('@voskhod/chatcoop', '1.2.0');
      expect(sha).toBe('c'.repeat(64));
    });

    it('версия без декларации / неизвестная версия / мусорный id → null', async () => {
      const metadata = build();
      expect(await metadata.fetchInstallSha256('@voskhod/chatcoop', '0.9.0')).toBeNull();
      expect(await metadata.fetchInstallSha256('@voskhod/chatcoop', '9.9.9')).toBeNull();
      expect(await metadata.fetchInstallSha256('demoapp', '1.0.0')).toBeNull();
    });

    it('транспортная ошибка → throw (fail-closed на стороне кэша)', async () => {
      global.fetch = (async () => new Response('down', { status: 503 })) as typeof fetch;
      await expect(
        build().fetchInstallSha256('@voskhod/chatcoop', '1.2.0'),
      ).rejects.toThrow(/503/);
    });
  });
});
