export interface QueuedFlight<Args extends unknown[]> {
  run(...args: Args): Promise<void>;
  dispose(): void;
}

export interface QueuedFlightOptions {
  /** Вызывается при переходе между состояниями «запрос летит» и «простой». */
  onBusyChange?: (busy: boolean) => void;
}

interface DeferredVoid {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
}

function createDeferredVoid(): DeferredVoid {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Одиночный полёт с хвостовой очередью: повторный вызов во время уже летящего
 * запроса не запускает параллельный, а планирует ровно один хвостовой запуск с
 * последними аргументами и возвращает промис именно этого хвостового запуска.
 */
export function createQueuedFlight<Args extends unknown[]>(
  execute: (...args: Args) => Promise<void>,
  options?: QueuedFlightOptions,
): QueuedFlight<Args> {
  let inFlight: Promise<void> | null = null;
  let queued: (DeferredVoid & { args: Args }) | null = null;
  let disposed = false;

  const enqueue = (args: Args): Promise<void> => {
    if (!queued) queued = { ...createDeferredVoid(), args };
    else queued.args = args;
    return queued.promise;
  };

  const finish = () => {
    if (!queued) {
      options?.onBusyChange?.(false);
      return;
    }
    const next = queued;
    queued = null;
    if (disposed) {
      options?.onBusyChange?.(false);
      next.resolve();
      return;
    }
    void start(next.args).then(next.resolve, next.reject);
  };

  const start = (args: Args): Promise<void> => {
    options?.onBusyChange?.(true);
    let settled = false;
    let current!: Promise<void>;
    current = (async () => {
      try {
        await execute(...args);
      } finally {
        settled = true;
        if (inFlight === current) inFlight = null;
        finish();
      }
    })();
    if (!settled) inFlight = current;
    return current;
  };

  return {
    run(...args: Args): Promise<void> {
      if (disposed) return Promise.resolve();
      return inFlight ? enqueue(args) : start(args);
    },
    dispose() {
      disposed = true;
      if (!queued) return;
      const next = queued;
      queued = null;
      next.resolve();
    },
  };
}
