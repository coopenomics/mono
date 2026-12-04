/**
 * Полоса загрузки стола для страниц приложения в рамке (04.12.2026, 487-46).
 *
 * При переходе стол сообщает рамке страницу, а код страницы приложение грузит
 * само: рамка стояла пустой около секунды, полоса рамки шла под шапкой стола,
 * полоса стола не включалась. Клиент моста передаёт столу «идёт загрузка»
 * командой `loading`; полоса рамки не рисуется.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIDGE_MARK, parseBridgeRequest } from 'src/widgets/IsolatedAppFrame/model/bridge';

vi.stubGlobal('window', {});
vi.stubGlobal('document', {
  createElement: () => ({}),
  documentElement: { classList: { toggle: () => undefined } },
});

const { installFramePageLoading } = await import('@coopenomics/ui-kit/lib/frameBridge');
const { PAGE_LOADING_DELAY_MS, pageLoadingVisible, startPageLoading } = await import('@coopenomics/ui-kit/lib/pageLoading');

/** Клиент моста: команда `loading` и событие `route`, которое шлёт тест. */
function fakeBridge(loading = vi.fn().mockResolvedValue(undefined)) {
  let onRoute: (() => void) | null = null;
  const bridge = {
    loading,
    on: (event: string, handler: () => void) => {
      if (event === 'route') onRoute = handler;
      return () => undefined;
    },
  };
  installFramePageLoading(bridge as never);
  return { loading, route: () => onRoute?.() };
}

const request = (params: unknown) => parseBridgeRequest({ coopBridge: BRIDGE_MARK, id: 7, method: 'loading', params });

describe('apps.frame-page-loading — полоса стола для страниц рамки', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('happy: [apps.frame-page-loading.happy.01] переход на загруженную страницу — «идёт загрузка» и конец после отрисовки', () => {
    const { loading, route } = fakeBridge();
    route();
    expect(loading.mock.calls).toEqual([[true]]);
    vi.runAllTimers();
    expect(loading.mock.calls).toEqual([[true], [false]]);
  });

  it('happy: [apps.frame-page-loading.happy.02] код страницы грузится — полоса стола держится до конца загрузки, полоса рамки не рисуется', () => {
    const { loading, route } = fakeBridge();
    loading.mockClear();
    route();
    const done = startPageLoading();
    vi.advanceTimersByTime(PAGE_LOADING_DELAY_MS * 4);
    expect(loading.mock.calls).toEqual([[true]]);
    expect(pageLoadingVisible.value).toBe(false);
    done();
    vi.runAllTimers();
    expect(loading.mock.calls).toEqual([[true], [false]]);
  });

  it('side: [apps.frame-page-loading.side.01] старый стол отказал в команде — отказ не роняет приложение', async () => {
    const { route } = fakeBridge(vi.fn().mockRejectedValue(new Error('unknownMethod')));
    expect(() => route()).not.toThrow();
    await Promise.resolve();
    vi.runAllTimers();
  });

  it('break: [apps.frame-page-loading.break.01] признак не булев — стол отклоняет команду', () => {
    expect(request({ on: true })).toEqual({ id: 7, method: 'loading', params: { on: true } });
    for (const on of ['true', 1, undefined, null]) expect(request({ on })).toMatchObject({ refusal: 'badRequest' });
  });
});
