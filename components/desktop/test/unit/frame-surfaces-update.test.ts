import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VNode } from 'vue';

/**
 * Места приложения на столе при обновлении версии (05.12.2026).
 *
 * Реестры окна поверх стола и вкладки участка пишут запись один раз за сеанс.
 * Окно держало вид рамки первой версии: «Стол заказов» 0.2.18 без перечня
 * операций ядра, затем 0.2.20 с перечнем — без перезагрузки окно оставалось с
 * пустым перечнем, и стол отказывал рамке в каждом запросе ядра. Места берут
 * вид последней подключённой версии.
 */
const overlays: Array<{ id: string; component: { setup: () => () => VNode | null } }> = [];
const tabs: Array<{ id: string; component: { setup: (props: { braname: string }) => () => VNode | null } }> = [];

vi.mock('src/shared/lib/menuBadges', () => ({ registerMenuBadge: () => undefined, refreshMenuBadges: () => undefined }));
vi.mock('src/shared/lib/realtime', () => ({ registerLiveReload: () => undefined }));
vi.mock('src/shared/lib/overlays', () => ({
  registerGlobalOverlay: (id: string, component: never) => {
    if (overlays.some((o) => o.id === id)) return;
    overlays.push({ id, component });
  },
}));
vi.mock('src/shared/lib/branch-tabs', () => ({
  registerBranchTab: (entry: never & { id: string }) => {
    if (tabs.some((t) => t.id === entry.id)) return;
    tabs.push(entry);
  },
}));
vi.mock('src/widgets/IsolatedAppFrame', () => ({
  AppOverlayHost: { name: 'AppOverlayHost' },
  IsolatedAppFrame: { name: 'IsolatedAppFrame' },
  appField: async () => 0,
  liveTableRef: (table: string) => table,
}));

const PACKAGE = '@voskhod/marketplace';

function descriptor(version: string, coreOperations: string[]) {
  const page = { name: 'cart', workspace: 'market', branch: null };
  return {
    workspace: { name: 'market', title: version, icon: 'store', pages: [page] },
    workspaces: [{ name: 'market', title: version, icon: 'store', pages: [page] }],
    coreOperations,
    chainTables: [],
    branchTabs: [{ id: 'orders', title: 'Заказы', icon: 'list', page: 'cart', involved: { query: 'q', tables: [] } }],
    overlays: [{ id: 'cart', query: 'q', tables: [] }],
    html: null,
    entry: 'index.html',
  } as never;
}

describe('apps.frame — места приложения при обновлении версии', () => {
  beforeEach(() => {
    vi.resetModules();
    overlays.length = 0;
    tabs.length = 0;
  });

  it('happy: [apps.frame.happy.51] окно поверх стола после обновления видит перечень операций новой версии', async () => {
    const { registerFrameSurfaces } = await import('src/processes/init-installed-extensions/frame-surfaces');
    registerFrameSurfaces(PACKAGE, descriptor('0.2.18', []), '/v1/apps-frontend/0.2.18/index.html');
    registerFrameSurfaces(PACKAGE, descriptor('0.2.20', ['getAccount']), '/v1/apps-frontend/0.2.20/index.html');

    expect(overlays).toHaveLength(1);
    const vnode = overlays[0].component.setup()();
    const frame = (vnode?.props as { frame: { coreOperations: string[]; src: string } }).frame;
    expect(frame.coreOperations).toEqual(['getAccount']);
    expect(frame.src).toBe('/v1/apps-frontend/0.2.20/index.html');
  });

  it('happy: [apps.frame.happy.52] вкладка участка после обновления открывает рамку новой версии со своим участком', async () => {
    const { registerFrameSurfaces } = await import('src/processes/init-installed-extensions/frame-surfaces');
    registerFrameSurfaces(PACKAGE, descriptor('0.2.18', []), null);
    registerFrameSurfaces(PACKAGE, descriptor('0.2.20', ['getBranches']), null);

    expect(tabs).toHaveLength(1);
    const props = tabs[0].component.setup({ braname: 'krg' })()?.props as { coreOperations: string[]; fixedPage: unknown };
    expect(props.coreOperations).toEqual(['getBranches']);
    expect(props.fixedPage).toEqual({ page: 'cart', params: { braname: 'krg' } });
  });

  it('side: [apps.frame.side.51] вид рамки у каждого пакета свой', async () => {
    const { registerFrameSurfaces, surfaceView } = await import('src/processes/init-installed-extensions/frame-surfaces');
    registerFrameSurfaces(PACKAGE, descriptor('0.2.20', ['getAccount']), null);
    registerFrameSurfaces('@voskhod/ku', descriptor('0.2.2', ['getMeets']), null);

    expect(surfaceView(PACKAGE)?.coreOperations).toEqual(['getAccount']);
    expect(surfaceView('@voskhod/ku')?.coreOperations).toEqual(['getMeets']);
    expect(surfaceView('@voskhod/absent')).toBeUndefined();
  });
});
