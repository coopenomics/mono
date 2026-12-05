import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Стол приложения при обновлении (04.12.2026, слово владельца): старая версия
 * работает, пока новая не подключилась. Узел не ответил — список неизвестен,
 * стол ничего не снимает; новая версия не загрузилась — стол остаётся на
 * прежней. Снимает стол только ответ узла без пакета.
 */
const get = vi.fn();
const offers: Array<{ packageId: string; title: string }> = [];
vi.mock('axios', () => ({ default: { get: (...args: unknown[]) => get(...args) } }));
vi.mock('src/shared/config', () => ({ env: { BACKEND_URL: 'http://node' } }));
vi.mock('src/shared/api/access-token', () => ({ resolveAccessToken: async () => 'token' }));
vi.mock('src/widgets/IsolatedAppFrame', () => ({
  requireFrameDescriptor: (code: string) => {
    if (code === 'broken') throw new Error('описатель не разобран');
    // Описатель стола всегда несёт перечень кошельков приложения (487-51).
    return { workspace: { title: code }, entry: null, html: code, walletCards: [], ...(code === 'titled' ? { appTitle: 'Стол заказов' } : {}) };
  },
  setFrameCapabilities: () => undefined,
}));
vi.mock('src/processes/init-installed-extensions/frame-descriptor', () => ({
  frameWorkspace: (packageId: string, descriptor: { html: string }) => [{ workspace: packageId, title: descriptor.html }],
}));
vi.mock('src/processes/init-installed-extensions/frame-surfaces', () => ({ registerFrameSurfaces: () => undefined }));
vi.mock('src/entities/AppVersion', () => ({
  useAppFrames: () => ({ offer: (packageId: string, title: string) => offers.push({ packageId, title }) }),
}));

const PACKAGE = '@voskhod/marketplace';

function listOf(version: string | null) {
  return { data: { items: version ? [{ packageId: PACKAGE, version, grants: [] }] : [] } };
}

function script(body: string, version: string) {
  return { data: body, headers: { 'x-package-version': version } };
}

describe('apps.frame — стол приложения при обновлении', () => {
  beforeEach(() => {
    vi.resetModules();
    get.mockReset();
    offers.length = 0;
  });

  it('happy: [apps.frame.happy.50] новая версия подключилась — стол на новой версии', async () => {
    const { installRemoteExtensions } = await import('src/processes/init-installed-extensions/remote-loader');
    get.mockResolvedValueOnce(listOf('0.2.8')).mockResolvedValueOnce(script('v028', '0.2.8'));
    await installRemoteExtensions('voskhod', {} as never);
    get.mockResolvedValueOnce(listOf('0.2.9')).mockResolvedValueOnce(script('v029', '0.2.9'));
    const packages = await installRemoteExtensions('voskhod', {} as never);
    expect(packages?.map((p) => p.configs[0]?.title)).toEqual(['v029']);
  });

  it('happy: [apps.frame.happy.56] тост новой версии называет приложение, а не его первый стол', async () => {
    const { installRemoteExtensions } = await import('src/processes/init-installed-extensions/remote-loader');
    get.mockResolvedValueOnce(listOf('0.2.21')).mockResolvedValueOnce(script('titled', '0.2.21'));
    await installRemoteExtensions('voskhod', {} as never);
    expect(offers).toEqual([{ packageId: PACKAGE, title: 'Стол заказов' }]);
    get.mockResolvedValueOnce(listOf('0.2.22')).mockResolvedValueOnce(script('v022', '0.2.22'));
    await installRemoteExtensions('voskhod', {} as never);
    expect(offers[1]).toEqual({ packageId: PACKAGE, title: 'v022' });
  });

  it('side: [apps.frame.side.50] узел не ответил списком — проход отдаёт null, стол ничего не снимает', async () => {
    const { installRemoteExtensions } = await import('src/processes/init-installed-extensions/remote-loader');
    get.mockRejectedValueOnce(new Error('timeout'));
    await expect(installRemoteExtensions('voskhod', {} as never)).resolves.toBeNull();
  });

  it('break: [apps.frame.break.50] новая версия не загрузилась — стол остаётся на прежней; пакета нет в ответе — стол снят', async () => {
    const { installRemoteExtensions } = await import('src/processes/init-installed-extensions/remote-loader');
    get.mockResolvedValueOnce(listOf('0.2.8')).mockResolvedValueOnce(script('v028', '0.2.8'));
    await installRemoteExtensions('voskhod', {} as never);
    get.mockResolvedValueOnce(listOf('0.2.9')).mockResolvedValueOnce(script('broken', '0.2.9'));
    const during = await installRemoteExtensions('voskhod', {} as never);
    expect(during?.map((p) => [p.packageId, p.configs[0]?.title])).toEqual([[PACKAGE, 'v028']]);
    get.mockResolvedValueOnce(listOf(null));
    await expect(installRemoteExtensions('voskhod', {} as never)).resolves.toEqual([]);
  });
});
