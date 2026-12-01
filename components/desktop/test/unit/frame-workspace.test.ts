/**
 * Адрес стола приложения каталога (487-42): страницы приложения в рамке
 * регистрируются под кооперативом (`/:coopname/<имя>`), как столы встроенных
 * приложений. Без кооператива в адресе стол скрывал левое меню столов —
 * председатель открыл «Информационные рассылки» и потерял меню.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('src/widgets/IsolatedAppFrame', () => ({
  IsolatedAppFrame: {},
  FramePageSlot: {},
  FRAME_ACCESS_GRANT: { members: 'App:use', council: 'App:council', chairman: 'App:chairman' },
  frameGrantsFor: () => [],
}));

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

  it('side: одностраничное приложение — тоже под кооперативом', () => {
    const [config] = frameWorkspace('@voskhod/exampleapp', {
      ...base,
      workspace: { name: 'exampleapp', title: 'Пример', icon: 'extension', access: 'members', pages: [] },
    } as never);
    const route = (config as { routes: Array<{ path: string }> }).routes[0];
    expect(route.path).toBe('/:coopname/exampleapp');
  });
});
