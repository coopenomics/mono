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
import { frameBackdrop, resetPooledFrames, setFrameBackdrop } from 'src/widgets/IsolatedAppFrame/model/frame-pool';

const { installFrameBackdrop, QUASAR_DIALOG_BODY_CLASS, QUASAR_DIALOG_BACKDROP_SELECTOR } = await import(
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
});
