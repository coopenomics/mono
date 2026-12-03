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
    const route = (config as { routes: Array<{ path: string; children?: Array<{ path: string }> }> }).routes[0];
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
    const route = (config as { routes: Array<{ children?: Array<{ meta: { requires: string } }> }> }).routes[0];
    expect(route.children?.map((child) => child.meta.requires)).toEqual(['App:use', 'App:council']);
  });

  it('side: одностраничное приложение — относительный адрес: под кооператив его размещает хранилище стола', () => {
    const [config] = frameWorkspace('@voskhod/exampleapp', {
      ...base,
      workspace: { name: 'exampleapp', title: 'Пример', icon: 'extension', access: 'members', pages: [] },
    } as never);
    const route = (config as { routes: Array<{ path: string }> }).routes[0];
    expect(route.path).toBe('exampleapp');
  });
});
