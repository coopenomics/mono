/**
 * Затемнение вокруг рамки приложения каталога (04.12.2026, 487-46).
 *
 * Окно Quasar в рамке (диалог, боковая панель) затемняло только рамку: на
 * столе выходила «зебра» — серая страница приложения среди светлых шапки и
 * меню. Клиент моста следит за классом окна на body и сообщает столу командой
 * `backdrop`; набор окон затемняет всё вокруг окна приложения тем же цветом.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIDGE_MARK, parseBridgeRequest } from 'src/widgets/IsolatedAppFrame/model/bridge';
import {
  frameBackdrop,
  frameClip,
  frameLayout,
  frameOpened,
  isFrameFull,
  resetPooledFrames,
  setFrameBackdrop,
  setFrameFull,
} from 'src/widgets/IsolatedAppFrame/model/frame-pool';

const {
  installFrameBackdrop,
  installFullFrame,
  isFrameLayout,
  placeFramePage,
  frameScrollElement,
  FRAME_PAGE_ATTR,
  QUASAR_DIALOG_BODY_CLASS,
  QUASAR_DIALOG_BACKDROP_SELECTOR,
} = await import(
  '@coopenomics/ui-kit/lib/frameBridge'
);

/**
 * Документ рамки, как его делает Quasar: обычное окно добавляет в body узел
 * с затемнением `.q-dialog__backdrop`, класс body не меняет; развёрнутое окно
 * ставит класс `q-body--dialog`. До 08.12.2026 тест ставил класс body и для
 * обычного окна — проверка проходила, а на столе затемнение не включалось.
 */
function fakeDocument() {
  const classes = new Set<string>();
  let dialogs = 0;
  /** Окно закрыто, затемнение Quasar ещё гаснет (класс *-leave-active). */
  let leaving = 0;
  let notify: (() => void) | null = null;
  vi.stubGlobal(
    'MutationObserver',
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe() {}
      disconnect() {
        notify = null;
      }
    },
  );
  const doc = {
    body: { classList: { contains: (name: string) => classes.has(name) } },
    querySelectorAll: (selector: string) =>
      selector === QUASAR_DIALOG_BACKDROP_SELECTOR
        ? [
            ...Array.from({ length: dialogs }, () => ({ className: 'q-dialog__backdrop fixed-full' })),
            ...Array.from({ length: leaving }, () => ({ className: 'q-dialog__backdrop q-transition--fade-leave-active' })),
          ]
        : [],
  } as unknown as Document;
  /** Обычное окно: узел затемнения в body. */
  const toggle = (on: boolean) => {
    dialogs = Math.max(0, dialogs + (on ? 1 : -1));
    notify?.();
  };
  /** Развёрнутое окно: класс body. */
  const toggleMaximized = (on: boolean) => {
    if (on) classes.add(QUASAR_DIALOG_BODY_CLASS);
    else classes.delete(QUASAR_DIALOG_BODY_CLASS);
    notify?.();
  };
  /** Окно закрыто: затемнение Quasar гаснет 300 мс, затем Quasar удаляет узел из документа. */
  const startLeave = () => {
    dialogs = Math.max(0, dialogs - 1);
    leaving += 1;
    notify?.();
  };
  const finishLeave = () => {
    leaving = Math.max(0, leaving - 1);
    notify?.();
  };
  return { doc, toggle, toggleMaximized, startLeave, finishLeave };
}

const backdrop = (params: unknown) => parseBridgeRequest({ coopBridge: BRIDGE_MARK, id: 5, method: 'backdrop', params });

describe('apps.frame-backdrop — затемнение вокруг рамки', () => {
  beforeEach(() => resetPooledFrames());

  it('happy: [apps.frame-backdrop.happy.01] окно в рамке открыто и закрыто — стол получает по команде на каждую смену', () => {
    const { doc, toggle } = fakeDocument();
    const bridge = { backdrop: vi.fn().mockResolvedValue(undefined) };
    installFrameBackdrop(bridge, doc);
    expect(bridge.backdrop).not.toHaveBeenCalled();
    toggle(true);
    toggle(true);
    toggle(false);
    toggle(false);
    expect(bridge.backdrop.mock.calls).toEqual([[true], [false]]);
  });

  it('happy: [apps.frame-backdrop.happy.03] обычное окно Quasar не трогает класс body — стол всё равно получает команду', () => {
    const { doc, toggle } = fakeDocument();
    const bridge = { backdrop: vi.fn().mockResolvedValue(undefined) };
    installFrameBackdrop(bridge, doc);
    toggle(true);
    expect(doc.body.classList.contains(QUASAR_DIALOG_BODY_CLASS)).toBe(false);
    expect(bridge.backdrop.mock.calls).toEqual([[true]]);
  });

  it('side: [apps.frame-backdrop.side.02] развёрнутое окно — по классу body; закрытие последнего окна снимает затемнение', () => {
    const { doc, toggle, toggleMaximized } = fakeDocument();
    const bridge = { backdrop: vi.fn().mockResolvedValue(undefined) };
    installFrameBackdrop(bridge, doc);
    toggleMaximized(true);
    toggle(true);
    toggleMaximized(false);
    toggle(false);
    expect(bridge.backdrop.mock.calls).toEqual([[true], [false]]);
  });

  it('side: [apps.frame-backdrop.side.01] старый стол отказал в команде — отказ не роняет приложение', async () => {
    const { doc, toggle } = fakeDocument();
    const bridge = { backdrop: vi.fn().mockRejectedValue(new Error('unknownMethod')) };
    installFrameBackdrop(bridge, doc);
    expect(() => toggle(true)).not.toThrow();
    await Promise.resolve();
    expect(bridge.backdrop).toHaveBeenCalledWith(true);
  });

  it('side: [apps.frame-backdrop.side.03] окно закрыто — стол гасит затемнение в начале исчезновения затемнения Quasar, а не после него', () => {
    const { doc, toggle, startLeave, finishLeave } = fakeDocument();
    const bridge = { backdrop: vi.fn().mockResolvedValue(undefined) };
    installFrameBackdrop(bridge, doc);
    toggle(true);
    startLeave();
    expect(bridge.backdrop.mock.calls).toEqual([[true], [false]]);
    finishLeave();
    expect(bridge.backdrop.mock.calls).toEqual([[true], [false]]);
  });

  it('happy: [apps.frame-backdrop.happy.02] стол держит затемнение за приложением и снимает его закрытием', () => {
    expect(backdrop({ on: true })).toEqual({ id: 5, method: 'backdrop', params: { on: true } });
    setFrameBackdrop('@voskhod/marketplace', true);
    expect(frameBackdrop()).toBe('@voskhod/marketplace');
    setFrameBackdrop('@voskhod/marketplace', false);
    expect(frameBackdrop()).toBeNull();
  });

  it('break: [apps.frame-backdrop.break.01] признак не булев — отказ; закрытие чужого окна затемнение не снимает; выход снимает', () => {
    for (const on of ['true', 1, undefined, null]) expect(backdrop({ on })).toMatchObject({ refusal: 'badRequest' });
    setFrameBackdrop('@voskhod/marketplace', true);
    setFrameBackdrop('@voskhod/chatcoop', false);
    expect(frameBackdrop()).toBe('@voskhod/marketplace');
    resetPooledFrames();
    expect(frameBackdrop()).toBeNull();
  });

  // ── Рамка во весь экран (09.12.2026) ───────────────────────────────────────
  // Растягивание рамки на время окна давало рывок: браузер показывал старый
  // кадр рамки в новом размере. Рамка теперь всегда во весь экран, стол
  // обрезает её по месту страницы; окно снимает обрезку, размер не меняется.
  const BOX = { top: 64, left: 280, width: 1160, height: 836 };

  /** Документ рамки для размещения страницы: корень #app, голова, окно 1440×900. */
  function placeDocument() {
    const root = { attrs: new Map<string, string>(), classes: new Set<string>(), scrollTop: 0 };
    const rootEl = {
      setAttribute: (name: string, value: string) => root.attrs.set(name, value),
      classList: { add: (name: string) => root.classes.add(name) },
    };
    const styles = new Map<string, { id: string; textContent: string }>();
    const doc = {
      head: { appendChild: (el: { id: string; textContent: string }) => styles.set(el.id, el) },
      body: { children: [] },
      defaultView: { innerWidth: 1440, innerHeight: 900 },
      createElement: () => ({ id: '', textContent: '' }),
      getElementById: (id: string) => (id === 'app' ? rootEl : (styles.get(id) ?? null)),
      querySelector: (selector: string) => (selector === `[${FRAME_PAGE_ATTR}]` && root.attrs.has(FRAME_PAGE_ATTR) ? rootEl : null),
      scrollingElement: { scrollTop: 0 },
    } as unknown as Document;
    const css = () => [...styles.values()].map((style) => style.textContent).join('\n');
    return { doc, root, rootEl, css };
  }

  it('happy: [apps.frame-backdrop.happy.04] рамка во весь экран — окно снимает обрезку и затемнение стола, закрытие возвращает обрезку', () => {
    setFrameFull('@voskhod/marketplace', true);
    expect(isFrameFull('@voskhod/marketplace')).toBe(true);
    expect(frameClip(BOX)).toBe('inset(64px calc(100% - 1440px) calc(100% - 900px) 280px)');
    expect(frameLayout(BOX, { width: 1440, height: 900 })).toEqual({ ...BOX, viewportWidth: 1440, viewportHeight: 900 });
    setFrameBackdrop('@voskhod/marketplace', true);
    expect(frameOpened()).toBe('@voskhod/marketplace');
    expect(frameBackdrop()).toBe('@voskhod/marketplace');
    setFrameBackdrop('@voskhod/marketplace', false);
    expect(frameOpened()).toBeNull();
    expect(frameBackdrop()).toBeNull();
  });

  it('side: [apps.frame-backdrop.side.04] рамка размером со страницу — окно затемняет по-старому; выход снимает признак во весь экран', () => {
    setFrameBackdrop('@voskhod/chatcoop', true);
    expect(frameOpened()).toBeNull();
    expect(frameBackdrop()).toBe('@voskhod/chatcoop');
    setFrameFull('@voskhod/marketplace', true);
    setFrameFull('@voskhod/marketplace', true);
    setFrameFull('@voskhod/marketplace', false);
    expect(isFrameFull('@voskhod/marketplace')).toBe(false);
    setFrameFull('@voskhod/marketplace', true);
    resetPooledFrames();
    expect(isFrameFull('@voskhod/marketplace')).toBe(false);
    expect(frameOpened()).toBeNull();
  });

  it('break: [apps.frame-backdrop.break.02] init — только булев признак fullFrame; прежняя команда expand — неизвестна; место без чисел — не место', () => {
    const request = (method: string, params: unknown) => parseBridgeRequest({ coopBridge: BRIDGE_MARK, id: 6, method, params });
    expect(request('init', { fullFrame: true })).toEqual({ id: 6, method: 'init', params: { fullFrame: true } });
    for (const fullFrame of ['true', 1, undefined, null]) expect(request('init', { fullFrame, other: 1 })).toEqual({ id: 6, method: 'init', params: {} });
    expect(request('expand', { step: 'measure' })).toMatchObject({ refusal: 'unknownMethod' });
    expect(isFrameLayout({ ...BOX, viewportWidth: 1440, viewportHeight: 900 })).toBe(true);
    for (const reply of [null, {}, { ...BOX, viewportWidth: 1440 }, { ...BOX, top: '1', viewportWidth: 1440, viewportHeight: 900 }, { ...BOX, left: Number.NaN, viewportWidth: 1440, viewportHeight: 900 }]) {
      expect(isFrameLayout(reply)).toBe(false);
    }
  });

  it('side: [apps.frame-backdrop.side.05] клиент — страница на месте рамки с собственной прокруткой; новое место по layout; обрезка возвращается после затемнения окна', async () => {
    const { doc, root, rootEl, css } = placeDocument();
    expect(frameScrollElement(doc)).toBe((doc as unknown as { scrollingElement: unknown }).scrollingElement);
    const listeners: Array<(layout: unknown) => void> = [];
    installFullFrame({ on: ((_: string, handler: (layout: unknown) => void) => (listeners.push(handler), () => undefined)) as never }, { ...BOX, viewportWidth: 1440, viewportHeight: 900 }, doc);
    expect(root.attrs.has(FRAME_PAGE_ATTR)).toBe(true);
    expect(root.classes.has('scroll-y')).toBe(true);
    expect(frameScrollElement(doc)).toBe(rootEl);
    expect(css()).toContain('position: fixed !important; top: 64px; left: 280px; width: 1160px; height: 836px;');
    expect(css()).toContain('--coop-frame-top: 64px; --coop-frame-left: 280px; --coop-frame-right: 0px; --coop-frame-bottom: 0px; --coop-frame-height: 836px;');
    expect(css()).toContain('min-height: 836px !important');
    expect(css()).toContain(`[${FRAME_PAGE_ATTR}] .tabbar { top: 0; }`);
    // Меню стола закрыли — место страницы шире.
    listeners.forEach((handler) => handler({ ...BOX, left: 0, width: 1440, viewportWidth: 1440, viewportHeight: 900 }));
    expect(css()).toContain('left: 0px; width: 1440px;');
    listeners.forEach((handler) => handler({ top: 'x' }));
    expect(css()).toContain('left: 0px; width: 1440px;');
    // Корня страницы нет — размещать нечего, рамка остаётся как есть.
    const empty = { ...doc, getElementById: () => null, body: { children: [] } } as unknown as Document;
    expect(placeFramePage(empty, { ...BOX, viewportWidth: 1440, viewportHeight: 900 })).toBe(false);

    vi.useFakeTimers();
    try {
      const { doc: frameDoc, toggle, startLeave } = fakeDocument();
      const bridge = { backdrop: vi.fn().mockResolvedValue(undefined) };
      installFrameBackdrop(bridge, frameDoc);
      toggle(true);
      startLeave();
      // Затемнение окна гаснет 300 мс — обрезка рамки ещё снята.
      expect(bridge.backdrop.mock.calls).toEqual([[true]]);
      // Новое окно до конца затемнения — обрезка так и остаётся снятой.
      toggle(true);
      startLeave();
      await vi.advanceTimersByTimeAsync(299);
      expect(bridge.backdrop.mock.calls).toEqual([[true]]);
      await vi.advanceTimersByTimeAsync(1);
      expect(bridge.backdrop.mock.calls).toEqual([[true], [false]]);
    } finally {
      vi.useRealTimers();
    }
  });
});
