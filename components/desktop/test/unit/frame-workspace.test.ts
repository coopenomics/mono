/**
 * Адрес стола приложения каталога (487-42): многостраничное приложение
 * регистрируется под кооперативом (`/:coopname/<имя>`), как столы встроенных
 * приложений; одностраничное под кооператив размещает хранилище стола —
 * двойной `/:coopname/` ломал адрес. Без кооператива в адресе стол скрывал левое меню столов —
 * председатель открыл «Информационные рассылки» и потерял меню.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('src/widgets/IsolatedAppFrame', () => ({
  IsolatedAppFrame: {},
  FrameAnchor: {},
  FramePageSlot: {},
  FRAME_ACCESS_GRANT: { members: 'App:use', council: 'App:council', chairman: 'App:chairman' },
  frameGrantsFor: () => [],
}));
// Оболочка страницы участка (вариант А, 487-43) — компонент .vue: адрес стола от неё не зависит.
vi.mock('src/widgets/BranchPage', () => ({ BranchFrameHost: {} }));

const { frameWorkspace } = await import('src/processes/init-installed-extensions/frame-descriptor');

const base = { coopenomicsFrontend: 'frame', html: '<p/>' } as const;

describe('адрес стола приложения в рамке', () => {
  it('happy: многостраничное приложение — под кооперативом, страницы вложены', () => {
    const [config] = frameWorkspace('@voskhod/greetings', {
      ...base,
      workspace: {
        name: 'greetings',
        title: 'Информационные рассылки',
        icon: 'campaign',
        access: 'chairman',
        pages: [{ name: 'templates', path: 'templates', title: 'Шаблоны', icon: 'description' }],
      },
    } as never);
    const route = (config as unknown as { routes: Array<{ path: string; children?: Array<{ path: string }> }> }).routes[0];
    expect(route.path).toBe('/:coopname/greetings');
    expect(route.children?.[0].path).toBe('templates');
  });

  it('happy: страница со своим уровнем доступа требует его право, остальные — право стола', () => {
    const [config] = frameWorkspace('@voskhod/chatcoop', {
      ...base,
      workspace: {
        name: 'chatcoop',
        title: 'Кооперативный мессенджер',
        icon: 'forum',
        access: 'members',
        pages: [
          { name: 'chat', path: 'chat', title: 'Быстрый клиент', icon: 'forum', hidden: false, menu: null, access: null },
          { name: 'rooms', path: 'rooms', title: 'Комнаты секретаря', icon: 'lock', hidden: false, menu: null, access: 'council' },
        ],
      },
    } as never);
    const route = (config as unknown as { routes: Array<{ children?: Array<{ meta: { requires: string } }> }> }).routes[0];
    expect(route.children?.map((child) => child.meta.requires)).toEqual(['App:use', 'App:council']);
  });

  // 03.12.2026 (487-46): «Стол заказов» в рамке — четыре стола и права страниц из таблицы прав приложения.
  it('happy: несколько столов пакета — стол на каждый; право страницы приложения важнее уровня доступа', () => {
    const page = (name: string, extra: Record<string, unknown> = {}) => ({
      name, path: name, title: name, icon: 'store', hidden: false, menu: null, access: null, branch: null, requires: null, ...extra,
    });
    const market = { name: 'market', title: 'Стол заказов', icon: 'store', access: 'members', pages: [page('showcase', { workspace: 'market', requires: 'Order:create' })] };
    const admin = {
      name: 'market-admin', title: 'Администратор', icon: 'admin_panel_settings', access: 'members',
      pages: [page('moderation', { workspace: 'market-admin', requires: 'Review:moderate' }), page('rules', { workspace: 'market-admin', access: 'council' })],
    };
    const configs = frameWorkspace('@voskhod/marketplace', { ...base, workspace: market, workspaces: [market, admin] } as never);
    type Route = { path: string; name: string; children?: Array<{ name: string; meta: { requires: string } }> };
    const routes = configs.map((config) => (config as unknown as { routes: Route[] }).routes[0]);
    expect(configs.map((config) => (config as { workspace: string }).workspace)).toEqual(['market', 'market-admin']);
    expect(routes.map((route) => route.path)).toEqual(['/:coopname/market', '/:coopname/market-admin']);
    expect(routes[1].children?.map((child) => [child.name, child.meta.requires])).toEqual([
      ['market-admin-moderation', 'Review:moderate'],
      ['market-admin-rules', 'App:council'],
    ]);
  });

  // 04.12.2026: переключатель столов ставит столы приложения под его названием.
  it('happy: название приложения из описателя — у каждого стола приложения', () => {
    const configs = frameWorkspace('@voskhod/marketplace', {
      ...base,
      appTitle: 'Стол заказов',
      workspace: { name: 'market', title: 'Стол заказчика', icon: 'shopping_cart', access: 'members', pages: [] },
      workspaces: [
        { name: 'market', title: 'Стол заказчика', icon: 'shopping_cart', access: 'members', pages: [] },
        { name: 'market-admin', title: 'Стол администратора', icon: 'admin_panel_settings', access: 'chairman', pages: [] },
      ],
    } as never);
    expect(configs.map((config) => config.app_title)).toEqual(['Стол заказов', 'Стол заказов']);
  });

  it('side: описатель без названия приложения — поля нет, стол возьмёт своё название', () => {
    const [config] = frameWorkspace('@voskhod/exampleapp', {
      ...base,
      workspace: { name: 'exampleapp', title: 'Пример', icon: 'extension', access: 'members', pages: [] },
    } as never);
    expect(config.app_title).toBeUndefined();
  });

  it('side: одностраничное приложение — относительный адрес: под кооператив его размещает хранилище стола', () => {
    const [config] = frameWorkspace('@voskhod/exampleapp', {
      ...base,
      workspace: { name: 'exampleapp', title: 'Пример', icon: 'extension', access: 'members', pages: [] },
    } as never);
    const route = (config as unknown as { routes: Array<{ path: string }> }).routes[0];
    expect(route.path).toBe('exampleapp');
  });

  // 09.12.2026: гостевые страницы — каталог «Стола заказов» открыт без входа и
  // выбирается председателем стартовой страницей для гостей.
  it('happy: гостевая страница открыта без входа, остальные страницы стола требуют входа', () => {
    const [config] = frameWorkspace('@voskhod/marketplace', {
      ...base,
      workspace: {
        name: 'market',
        title: 'Стол заказчика',
        icon: 'storefront',
        access: 'members',
        pages: [
          { name: 'catalog', path: 'catalog', title: 'Каталог', icon: 'store', hidden: false, menu: null, access: null, requires: 'Order:create', guest: true },
          { name: 'cart', path: 'cart', title: 'Корзина', icon: 'shopping_cart', hidden: false, menu: null, access: null, requires: 'Order:create', guest: false },
        ],
      },
    } as never);
    const route = (config as unknown as { routes: Array<{ meta: { requiresAuth: boolean }; children?: Array<{ meta: { requiresAuth: boolean; guest?: boolean; requires: string } }> }> }).routes[0];
    expect(route.meta.requiresAuth).toBe(false);
    expect(route.children?.map((child) => [child.meta.requiresAuth, child.meta.guest ?? false])).toEqual([[false, true], [true, false]]);
    // Пайщику гостевая страница по-прежнему видна по праву приложения.
    expect(route.children?.[0].meta.requires).toBe('Order:create');
  });

  it('break: стол без гостевых страниц требует входа целиком', () => {
    const [config] = frameWorkspace('@voskhod/ku', {
      ...base,
      workspace: {
        name: 'ku',
        title: 'Кооперативный участок',
        icon: 'holiday_village',
        access: 'members',
        pages: [{ name: 'branches', path: 'branches', title: 'Участки', icon: 'list', hidden: false, menu: null, access: null, guest: false, gate: false }],
      },
    } as never);
    const route = (config as unknown as { routes: Array<{ meta: { requiresAuth: boolean }; children?: Array<{ meta: { requiresAuth: boolean; guest?: boolean } }> }> }).routes[0];
    expect(route.meta.requiresAuth).toBe(true);
    expect(route.children?.[0].meta.requiresAuth).toBe(true);
    expect(route.children?.[0].meta.guest).toBeUndefined();
  });

  it('happy: страница-шлюз приложения получает meta.gate=true в маршруте стола', () => {
    const [config] = frameWorkspace('@voskhod/marketplace', {
      ...base,
      workspace: {
        name: 'market',
        title: 'Стол заказчика',
        icon: 'storefront',
        access: 'members',
        pages: [
          { name: 'onboarding', path: 'onboarding/member-cpp', title: 'Подключение', icon: 'handshake', hidden: false, menu: null, access: null, requires: 'Onboarding:orderer', guest: false, gate: true },
          { name: 'catalog', path: 'catalog', title: 'Каталог', icon: 'store', hidden: false, menu: null, access: null, requires: 'Order:create', guest: true, gate: false },
        ],
      },
    } as never);
    const route = (config as unknown as { routes: Array<{ children?: Array<{ meta: { gate?: boolean } }> }> }).routes[0];
    expect(route.children?.map((child) => child.meta.gate)).toEqual([true, undefined]);
  });
});
