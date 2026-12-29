import { describe, expect, it, vi } from 'vitest';
import { createQueuedFlight } from 'src/shared/lib/realtime/queued-flight';
import { dispatchChainChange, registerLiveReload, resyncLiveConsumers } from 'src/shared/lib/realtime/live-reload';

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * Регрессия FF5-3: при быстром голосовании подряд по нескольким карточкам
 * второй `await live.refresh()` не должен завершаться старым запросом,
 * начатым до второй мутации — иначе спиннер снимется до появления нового голоса.
 */
describe('registerLiveReload singleFlight', () => {
  it('повторный refresh во время летящего запроса дожидается хвостового перечитывания', async () => {
    const first = deferred();
    const second = deferred();
    const reload = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const live = registerLiveReload([{ code: 'soviet', table: 'decisions' }], reload);

    let firstDone = false;
    let secondDone = false;
    let thirdDone = false;

    const p1 = live.refresh().then(() => {
      firstDone = true;
    });
    const p2 = live.refresh().then(() => {
      secondDone = true;
    });
    const p3 = live.refresh().then(() => {
      thirdDone = true;
    });

    expect(reload).toHaveBeenCalledTimes(1);

    first.resolve();
    await p1;
    // Первый запрос завершился, но второй и третий ждут хвостового перечитывания.
    expect(firstDone).toBe(true);
    expect(secondDone).toBe(false);
    expect(thirdDone).toBe(false);
    expect(reload).toHaveBeenCalledTimes(2);

    second.resolve();
    await Promise.all([p2, p3]);
    expect(secondDone).toBe(true);
    expect(thirdDone).toBe(true);
    // Второй и третий вызовы слились в один хвостовой запрос.
    expect(reload).toHaveBeenCalledTimes(2);

    live.dispose();
  });

  it('явный refresh сбрасывает запущенный debounce-таймер сигнала и не порождает второй запрос', async () => {
    vi.useFakeTimers();
    try {
      const first = deferred();
      const reload = vi.fn().mockReturnValue(first.promise);
      const live = registerLiveReload([{ code: 'soviet', table: 'decisions' }], reload, { debounceMs: 150 });

      dispatchChainChange({ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '1', block_num: 100 });
      const p = live.refresh();
      expect(reload).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(200);
      first.resolve();
      await p;

      expect(reload).toHaveBeenCalledTimes(1);
      live.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('dispose отменяет хвостовое перечитывание и завершает ожидающий промис без лишнего вызова reload', async () => {
    const first = deferred();
    const reload = vi.fn().mockReturnValueOnce(first.promise);
    const live = registerLiveReload([{ code: 'soviet', table: 'decisions' }], reload);

    const p1 = live.refresh();
    const p2 = live.refresh();
    expect(reload).toHaveBeenCalledTimes(1);

    live.dispose();
    await p2;

    first.resolve();
    await p1;
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('возврат false из reload не сдвигает freshThrough — повторный сигнал того же блока не теряется', async () => {
    vi.useFakeTimers();
    try {
      const reload = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      const live = registerLiveReload([{ code: 'soviet', table: 'decisions' }], reload, { debounceMs: 50 });

      dispatchChainChange({ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '7', block_num: 200 });
      await vi.advanceTimersByTimeAsync(60);
      expect(reload).toHaveBeenCalledTimes(1);

      // Предыдущая попытка вернула false — сигнал более раннего или того же блока 199 не отброшен.
      dispatchChainChange({ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '7', block_num: 199 });
      await vi.advanceTimersByTimeAsync(60);
      expect(reload).toHaveBeenCalledTimes(2);

      live.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('передаёт накопленные сигналы окна debounce в reload, а при явном refresh передаёт undefined', async () => {
    vi.useFakeTimers();
    try {
      const reload = vi.fn().mockResolvedValue(true);
      const live = registerLiveReload([{ code: 'soviet', table: 'decisions' }], reload, { debounceMs: 50 });

      dispatchChainChange({ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '10', block_num: 300 });
      dispatchChainChange({ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '11', block_num: 300 });
      await vi.advanceTimersByTimeAsync(60);

      expect(reload).toHaveBeenCalledTimes(1);
      expect(reload.mock.calls[0][0]).toHaveLength(2);
      expect(reload.mock.calls[0][0].map((s: { primary_key: string }) => s.primary_key)).toEqual(['10', '11']);

      await live.refresh();
      expect(reload).toHaveBeenCalledTimes(2);
      expect(reload.mock.calls[1][0]).toBeUndefined();

      live.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('синхронное исключение в execute не блокирует createQueuedFlight навсегда', async () => {
    const busyStates: boolean[] = [];
    const fn = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(() => {
        throw new Error('sync boom');
      })
      .mockResolvedValueOnce(undefined);
    const flight = createQueuedFlight(fn, { onBusyChange: (b) => busyStates.push(b) });

    await expect(flight.run()).rejects.toThrow('sync boom');
    await expect(flight.run()).resolves.toBeUndefined();

    expect(fn).toHaveBeenCalledTimes(2);
    expect(busyStates).toEqual([true, false, true, false]);
  });

  it('сбой reload после resync восстанавливает needsFullReload — следующий сигнал читает полностью', async () => {
    vi.useFakeTimers();
    try {
      const reload = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      const live = registerLiveReload([{ code: 'soviet', table: 'decisions' }], reload, { debounceMs: 50 });

      resyncLiveConsumers('реконнект', true);
      await vi.advanceTimersByTimeAsync(60);
      expect(reload).toHaveBeenCalledTimes(1);
      expect(reload.mock.calls[0][0]).toBeUndefined();

      // Поступает одиночный сигнал — но предыдущий resync упал, поэтому ожидаем полное перечитывание (undefined).
      dispatchChainChange({ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '7', block_num: 310 });
      await vi.advanceTimersByTimeAsync(60);
      expect(reload).toHaveBeenCalledTimes(2);
      expect(reload.mock.calls[1][0]).toBeUndefined();

      live.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('точечный refresh(signals) сбрасывает debounce и объединяется с накопленным сигналом', async () => {
    vi.useFakeTimers();
    try {
      const reload = vi.fn().mockResolvedValue(true);
      const live = registerLiveReload([{ code: 'soviet', table: 'decisions' }], reload, { debounceMs: 150 });

      dispatchChainChange({ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '7', block_num: 400 });
      await live.refresh([{ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '7', block_num: 0 }]);
      await vi.advanceTimersByTimeAsync(200);

      expect(reload).toHaveBeenCalledTimes(1);
      expect(reload.mock.calls[0][0]?.map((s: { primary_key: string }) => s.primary_key)).toEqual(['7', '7']);

      live.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
