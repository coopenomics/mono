import { describe, expect, it } from 'vitest';

/**
 * Хранилище браузера в рамке приложения (05.12.2026). Изолированная рамка не
 * получает `localStorage`: черновики форм и скрытые подсказки на тестнете не
 * сохранялись. Рамка подставляет хранилище в памяти.
 */
const { installFrameStorage } = await import('@coopenomics/ui-kit/lib/frameStorage');

function closedWindow(): Window {
  const target = {} as Record<string, unknown>;
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(target, name, {
      configurable: true,
      get() {
        throw new Error('SecurityError: The document is sandboxed and lacks the allow-same-origin flag');
      },
    });
  }
  return target as unknown as Window;
}

describe('хранилище браузера в рамке', () => {
  it('happy: [apps.frame.happy.55] рамка без хранилища получает хранилище в памяти: запись читается, удаление стирает', () => {
    const target = closedWindow();
    installFrameStorage(target);
    target.localStorage.setItem('marketplace:create-offer-draft', '{"name":"Творог"}');
    expect(target.localStorage.getItem('marketplace:create-offer-draft')).toBe('{"name":"Творог"}');
    expect(target.localStorage.length).toBe(1);
    target.localStorage.removeItem('marketplace:create-offer-draft');
    expect(target.localStorage.getItem('marketplace:create-offer-draft')).toBeNull();
    target.sessionStorage.setItem('k', 'v');
    expect(target.sessionStorage.getItem('k')).toBe('v');
  });

  it('side: [apps.frame.side.55] у страницы есть своё хранилище — подмены нет; повторный вызов не стирает записи', () => {
    const own = { getItem: () => null } as unknown as Storage;
    const open = { localStorage: own, sessionStorage: own } as unknown as Window;
    installFrameStorage(open);
    expect(open.localStorage).toBe(own);

    const target = closedWindow();
    installFrameStorage(target);
    target.localStorage.setItem('k', 'v');
    installFrameStorage(target);
    expect(target.localStorage.getItem('k')).toBe('v');
  });
});
