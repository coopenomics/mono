import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const m = vi.hoisted(() => ({
  loadNodeSyncState: vi.fn(),
  loadSystemInfo: vi.fn(),
}));

vi.mock('src/entities/System/api', () => ({
  api: {
    loadNodeSyncState: m.loadNodeSyncState,
    loadSystemInfo: m.loadSystemInfo,
  },
}));

vi.mock('@coopenomics/sdk', () => ({
  Zeus: {
    NodeSyncStatus: {
      SYNCED: 'SYNCED',
      LAGGING: 'LAGGING',
      DISCONNECTED: 'DISCONNECTED',
    },
    NodeSyncOutage: {
      CHAIN: 'CHAIN',
      READER: 'READER',
      NODE: 'NODE',
    },
  },
}));

const {
  classifyNodeSyncError,
  diagnoseNodeSyncFailure,
  probeSiteReachable,
} = await import('src/entities/System/model/nodeSyncFailure');
const { Zeus } = await import('@coopenomics/sdk');
const { nodeSyncScreen } = await import('src/entities/System/model/nodeSyncPresentation');
const { useSystemStore } = await import('src/entities/System/model/store');

const synced = {
  status: 'SYNCED',
  outage: null,
  current_block_num: 100,
  head_block_num: 100,
  lag_blocks: 0,
  catch_up_blocks_per_second: null,
  estimated_seconds_remaining: null,
  cursor_updated_at: '2026-12-31T10:00:00.000Z',
};

describe('различение сбоя связи и недоступности узла', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    m.loadNodeSyncState.mockReset();
    m.loadSystemInfo.mockReset();
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('классифицирует ошибку ответа сервера, сетевой сбой, истёкшую сессию CoopID и AbortError', () => {
    expect(classifyNodeSyncError(Object.assign(new Error('502'), { name: 'GraphQLResponseError', status: 502 }))).toBe('server');
    expect(classifyNodeSyncError(Object.assign(new Error('boom'), { status: 503 }))).toBe('server');
    expect(classifyNodeSyncError(Object.assign(new Error('aborted'), { name: 'AbortError' }))).toBe('aborted');
    expect(
      classifyNodeSyncError(
        Object.assign(new Error('session expired'), {
          name: 'AuthV2Error',
          code: 'session_binding_expired',
          abortRequest: true,
        }),
      ),
    ).toBe('aborted');
    expect(
      classifyNodeSyncError(
        Object.assign(new Error('refresh network failed'), {
          name: 'AuthV2Error',
          code: 'network_error',
          abortRequest: true,
        }),
      ),
    ).toBe('network');
    expect(classifyNodeSyncError(new TypeError('Load failed'))).toBe('network');
  });

  it('истёкшая сессия CoopID (abortRequest) не вызывает «Техническое обслуживание» и не зовёт пробу', async () => {
    const probe = vi.fn();
    const outcome = await diagnoseNodeSyncFailure(
      Object.assign(new Error('session expired'), {
        name: 'AuthV2Error',
        code: 'session_binding_expired',
        abortRequest: true,
      }),
      { browserOnline: true, probeSite: probe },
    );
    expect(outcome).toBe('ignore');
    expect(probe).not.toHaveBeenCalled();
  });

  it('прерванный запрос не переводит стол в аварийный экран и не зовёт пробу', async () => {
    const probe = vi.fn();
    const outcome = await diagnoseNodeSyncFailure(
      Object.assign(new Error('aborted'), { name: 'AbortError' }),
      { browserOnline: true, probeSite: probe },
    );
    expect(outcome).toBe('ignore');
    expect(probe).not.toHaveBeenCalled();
  });

  it('ошибка от сервера — наша сторона, без пробы связи', async () => {
    const probe = vi.fn();
    const outcome = await diagnoseNodeSyncFailure(
      Object.assign(new Error('502'), { name: 'GraphQLResponseError', status: 502 }),
      { browserOnline: true, probeSite: probe },
    );
    expect(outcome).toBe('server-unavailable');
    expect(probe).not.toHaveBeenCalled();
  });

  it('браузер офлайн — проверка интернета, без пробы связи', async () => {
    const probe = vi.fn();
    const outcome = await diagnoseNodeSyncFailure(new TypeError('Load failed'), {
      browserOnline: false,
      probeSite: probe,
    });
    expect(outcome).toBe('offline');
    expect(probe).not.toHaveBeenCalled();
  });

  it('сеть не ответила, а сайт отвечает — недоступен бэкенд, это техобслуживание', async () => {
    const outcome = await diagnoseNodeSyncFailure(new TypeError('Load failed'), {
      browserOnline: true,
      probeSite: async () => true,
    });
    expect(outcome).toBe('server-unavailable');
  });

  it('сеть не ответила, и сайт тоже не отвечает — проверка интернета', async () => {
    const outcome = await diagnoseNodeSyncFailure(new TypeError('Load failed'), {
      browserOnline: true,
      probeSite: async () => false,
    });
    expect(outcome).toBe('offline');
  });

  it('проба /version отличает ответ сайта от обрыва и соблюдает предел ожидания', async () => {
    const responded = vi.fn().mockResolvedValue({ ok: true });
    await expect(probeSiteReachable({ fetchImpl: responded as unknown as typeof fetch })).resolves.toBe(true);
    expect(responded).toHaveBeenCalledWith(
      '/version',
      expect.objectContaining({ cache: 'no-store', method: 'GET' }),
    );

    const rejected = vi.fn().mockRejectedValue(new TypeError('Load failed'));
    await expect(probeSiteReachable({ fetchImpl: rejected as unknown as typeof fetch })).resolves.toBe(false);

    vi.useFakeTimers();
    const hanging = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    });
    const pending = probeSiteReachable({ fetchImpl: hanging as unknown as typeof fetch, timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toBe(false);
  });

  it('ошибка запроса не выдумывает DISCONNECTED узла: экран выбирается по диагностике', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    m.loadNodeSyncState.mockRejectedValueOnce(new TypeError('Load failed'));
    const store = useSystemStore();

    await store.loadNodeSyncState();

    expect(store.syncState).toBeNull();
    expect(store.connectionFailure).toBe('offline');
    expect(nodeSyncScreen(store.syncState, store.connectionFailure, '/voskhod/user/wallet')).toBe('offline');
  });

  it('сайт отвечает, запрос к узлу не дошёл — показываем техобслуживание', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    m.loadNodeSyncState.mockRejectedValueOnce(new TypeError('NetworkError when attempting to fetch resource.'));
    const store = useSystemStore();

    await store.loadNodeSyncState();

    expect(fetchMock).toHaveBeenCalledWith('/version', expect.objectContaining({ cache: 'no-store' }));
    expect(store.connectionFailure).toBe('server-unavailable');
    expect(nodeSyncScreen(store.syncState, store.connectionFailure, '/voskhod/user/wallet')).toBe('maintenance');
  });

  it('ответ сервера DISCONNECTED остаётся серверной причиной, а не сбоем интернета', async () => {
    m.loadNodeSyncState.mockResolvedValueOnce({
      status: 'DISCONNECTED',
      outage: 'CHAIN',
      current_block_num: null,
      head_block_num: null,
      lag_blocks: null,
    });
    const store = useSystemStore();

    await store.loadNodeSyncState();

    expect(store.connectionFailure).toBeNull();
    expect(store.syncState?.status).toBe('DISCONNECTED');
    expect(nodeSyncScreen(store.syncState, store.connectionFailure, '/voskhod/user/wallet')).toBe('maintenance');
  });

  it('успешный ответ и подписка снимают сбой связи', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    m.loadNodeSyncState.mockRejectedValueOnce(new TypeError('offline'));
    const store = useSystemStore();
    await store.loadNodeSyncState();
    expect(store.connectionFailure).toBe('offline');

    m.loadNodeSyncState.mockResolvedValueOnce(synced);
    await store.loadNodeSyncState();
    expect(store.connectionFailure).toBeNull();
    expect(store.syncState?.status).toBe('SYNCED');

    vi.stubGlobal('navigator', { onLine: false });
    m.loadNodeSyncState.mockRejectedValueOnce(new TypeError('offline'));
    await store.loadNodeSyncState();
    expect(store.connectionFailure).toBe('offline');

    store.applyServerNodeSyncState(synced as never);
    expect(store.connectionFailure).toBeNull();
    expect(store.syncState?.status).toBe('SYNCED');
  });

  it('события браузера offline/online сразу переключают сбой связи и перечитывают узел', async () => {
    vi.useFakeTimers();
    const listeners = new Map<string, Set<() => void>>();
    const fakeWindow = {
      addEventListener: (name: string, handler: () => void) => {
        const set = listeners.get(name) ?? new Set();
        set.add(handler);
        listeners.set(name, set);
      },
      removeEventListener: (name: string, handler: () => void) => {
        listeners.get(name)?.delete(handler);
      },
    };
    vi.stubGlobal('window', fakeWindow);
    m.loadNodeSyncState.mockResolvedValue(synced);
    const store = useSystemStore();

    store.startSystemMonitoring();
    expect(listeners.get('offline')?.size).toBe(1);

    for (const handler of listeners.get('offline') ?? []) handler();
    expect(store.connectionFailure).toBe('offline');

    for (const handler of listeners.get('online') ?? []) handler();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.loadNodeSyncState).toHaveBeenCalledTimes(1);
    expect(store.connectionFailure).toBeNull();
    expect(store.syncState?.status).toBe('SYNCED');

    store.stopSystemMonitoring();
    expect(listeners.get('online')?.size).toBe(0);
    expect(listeners.get('offline')?.size).toBe(0);
  });

  it('при входе в блокировку с холодного старта опрос ускоряется до 3 с, а stopSystemMonitoring не воскрешает таймер', async () => {
    vi.useFakeTimers();
    const fakeWindow = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('navigator', { onLine: false });

    let rejectInitial!: (err: Error) => void;
    m.loadNodeSyncState.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectInitial = reject;
        }),
    );
    m.loadNodeSyncState.mockResolvedValue(synced);

    const store = useSystemStore();
    // Как в init-app: первый опрос запускается до startSystemMonitoring.
    const initial = store.loadNodeSyncState();
    store.startSystemMonitoring();

    // На старте состояние ещё null — интервал 30 с. После сбоя первого опроса
    // опрос должен перепланироваться на 3 с, а не ждать оставшиеся 30 с.
    rejectInitial(new TypeError('offline'));
    await initial;
    expect(store.connectionFailure).toBe('offline');

    await vi.advanceTimersByTimeAsync(3000);
    expect(m.loadNodeSyncState).toHaveBeenCalledTimes(2);
    expect(store.connectionFailure).toBeNull();

    // Остановка мониторинга во время идущего опроса не воскрешает таймер.
    let resolveInFlight!: (val: unknown) => void;
    m.loadNodeSyncState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInFlight = resolve;
        }),
    );
    const pending = store.loadNodeSyncState();
    store.stopSystemMonitoring();
    resolveInFlight(synced);
    await pending;

    await vi.advanceTimersByTimeAsync(60_000);
    expect(m.loadNodeSyncState).toHaveBeenCalledTimes(3);
  });

  it('ручной повтор отменяет фоновый 3-секундный таймер, а обновление по подписке во время опроса не останавливает цикл', async () => {
    vi.useFakeTimers();
    const fakeWindow = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('navigator', { onLine: true });

    const store = useSystemStore();
    store.startSystemMonitoring();

    // Имитируем блокировку, чтобы таймер работал с шагом 3 с.
    vi.stubGlobal('navigator', { onLine: false });
    m.loadNodeSyncState.mockRejectedValueOnce(new TypeError('offline'));
    await store.loadNodeSyncState();
    expect(store.connectionFailure).toBe('offline');

    // Через 2.5 с пользователь нажимает «Проверить снова», запрос идёт 2 с (пересекая отметку 3 с).
    await vi.advanceTimersByTimeAsync(2500);
    let resolveRetry!: (val: unknown) => void;
    m.loadNodeSyncState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRetry = resolve;
        }),
    );
    const retryPromise = store.loadNodeSyncState();
    // Отметка 3 с прошла — фоновый таймер не должен был запустить параллельный опрос и сбить seq.
    await vi.advanceTimersByTimeAsync(2000);
    expect(m.loadNodeSyncState).toHaveBeenCalledTimes(2);

    resolveRetry(synced);
    await retryPromise;
    expect(store.connectionFailure).toBeNull();
    expect(store.syncState?.status).toBe('SYNCED');

    // Обновление по подписке получено во время идущего опроса — цикл мониторинга продолжается.
    let resolveStale!: (val: unknown) => void;
    m.loadNodeSyncState.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStale = resolve;
        }),
    );
    const stalePromise = store.loadNodeSyncState();
    store.applyServerNodeSyncState(synced as never);
    resolveStale(synced);
    await stalePromise;

    m.loadNodeSyncState.mockResolvedValue(synced);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(m.loadNodeSyncState).toHaveBeenCalledTimes(4);

    store.stopSystemMonitoring();
  });

  it('экран по состоянию узла: догон, обслуживание, сбой связи и служебные страницы', () => {
    expect(nodeSyncScreen(null, null, '/voskhod/user/wallet')).toBeNull();
    expect(nodeSyncScreen(synced as never, null, '/voskhod/user/wallet')).toBeNull();
    expect(nodeSyncScreen({ status: Zeus.NodeSyncStatus.LAGGING }, null, '/voskhod/user/wallet')).toBe('sync');
    expect(nodeSyncScreen({ status: Zeus.NodeSyncStatus.DISCONNECTED }, null, '/voskhod/user/wallet')).toBe('maintenance');
    expect(nodeSyncScreen(synced as never, 'offline', '/voskhod/user/wallet')).toBe('offline');
    expect(nodeSyncScreen(synced as never, 'server-unavailable', '/voskhod/user/wallet')).toBe('maintenance');
    expect(nodeSyncScreen(synced as never, 'offline', '/voskhod/install')).toBeNull();
    expect(nodeSyncScreen(synced as never, 'offline', '/voskhod/_dev/ui')).toBeNull();
  });
});
