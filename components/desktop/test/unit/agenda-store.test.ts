import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

/**
 * Загрузка повестки совета.
 *
 * Случай 16.10.2026 (стенд 5): председатель открыл вопрос № 3 из оповещения о новом
 * решении и увидел «вопроса нет», а через пару секунд вопрос появился. Живое
 * обновление повестки (скрытое) сбрасывало флаг загрузки в начале — каркас первой
 * загрузки гас, пока список ещё грузился.
 */
const m = vi.hoisted(() => ({ loadAgenda: vi.fn(), loadAgendaItem: vi.fn() }));
vi.mock('src/entities/Agenda/api', () => ({
  api: { loadAgenda: m.loadAgenda, loadAgendaItem: m.loadAgendaItem },
}));

const { useAgendaStore } = await import('src/entities/Agenda/model/store');

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const question = (id: number) => ({ table: { id } }) as never;

describe('useAgendaStore.loadAgenda', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    m.loadAgenda.mockReset();
    m.loadAgendaItem.mockReset();
  });

  it('скрытое обновление во время первой загрузки не гасит флаг загрузки', async () => {
    const first = deferred<unknown[]>();
    const hidden = deferred<unknown[]>();
    m.loadAgenda.mockReturnValueOnce(first.promise).mockReturnValueOnce(hidden.promise);
    const store = useAgendaStore();

    const visibleLoad = store.loadAgenda({ coopname: 'voskhod' });
    expect(store.loading).toBe(true);

    const hiddenLoad = store.refresh({ coopname: 'voskhod' });
    expect(store.loading).toBe(true);

    hidden.resolve([question(1), question(3)]);
    await hiddenLoad;
    expect(store.loading).toBe(true);

    first.resolve([question(1), question(3)]);
    await visibleLoad;
    expect(store.loading).toBe(false);
  });

  it('ответ более раннего запроса, пришедший позже, не затирает свежий список', async () => {
    const stale = deferred<unknown[]>();
    const fresh = deferred<unknown[]>();
    m.loadAgenda.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    const store = useAgendaStore();

    const staleLoad = store.refresh({ coopname: 'voskhod' });
    const freshLoad = store.loadAgenda({ coopname: 'voskhod' });

    fresh.resolve([question(1), question(3)]);
    await freshLoad;
    stale.resolve([question(1)]);
    await staleLoad;

    expect(store.agenda.map((item: { table: { id: number } }) => item.table.id)).toEqual([1, 3]);
    expect(store.loading).toBe(false);
  });

  it('ошибка первой загрузки снимает флаг загрузки', async () => {
    m.loadAgenda.mockRejectedValueOnce(new Error('сеть'));
    const store = useAgendaStore();

    await expect(store.loadAgenda({ coopname: 'voskhod' })).rejects.toThrow('сеть');
    expect(store.loading).toBe(false);
  });

  it('повторный store.refresh во время летящего обновления дожидается хвостового перечитывания', async () => {
    const first = deferred<unknown[]>();
    const second = deferred<unknown[]>();
    m.loadAgenda.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const store = useAgendaStore();

    let firstDone = false;
    let secondDone = false;

    const p1 = store.refresh({ coopname: 'voskhod' }).then(() => {
      firstDone = true;
    });
    const p2 = store.refresh({ coopname: 'voskhod' }).then(() => {
      secondDone = true;
    });

    expect(m.loadAgenda).toHaveBeenCalledTimes(1);
    expect(store.refreshing).toBe(true);

    first.resolve([question(1)]);
    await p1;
    expect(firstDone).toBe(true);
    expect(secondDone).toBe(false);
    expect(store.refreshing).toBe(true);
    expect(m.loadAgenda).toHaveBeenCalledTimes(2);

    second.resolve([question(1), question(2)]);
    await p2;
    expect(secondDone).toBe(true);
    expect(store.refreshing).toBe(false);
    expect(store.agenda.map((item: { table: { id: number } }) => item.table.id)).toEqual([1, 2]);
  });

  it('refreshItem точечно обновляет существующий вопрос, добавляет новый и удаляет снятый при null', async () => {
    m.loadAgenda.mockResolvedValueOnce([
      { table: { id: 1, votes_for: [] } },
      { table: { id: 2, votes_for: [] } },
    ]);
    const store = useAgendaStore();
    await store.loadAgenda({ coopname: 'voskhod' });

    m.loadAgendaItem.mockResolvedValueOnce({ table: { id: 1, votes_for: ['alice'] } });
    expect(await store.refreshItem(1)).toBe(true);
    expect((store.agenda.find((item: { table: { id: number } }) => item.table.id === 1) as any).table.votes_for).toEqual(['alice']);

    m.loadAgendaItem.mockResolvedValueOnce({ table: { id: 3, votes_for: [] } });
    expect(await store.refreshItem(3)).toBe(true);
    expect(store.agenda.map((item: { table: { id: number } }) => item.table.id)).toEqual([3, 1, 2]);

    m.loadAgendaItem.mockResolvedValueOnce(null);
    expect(await store.refreshItem(2)).toBe(true);
    expect(store.agenda.map((item: { table: { id: number } }) => item.table.id)).toEqual([3, 1]);
  });

  it('refresh и refreshItem возвращают false при ошибке сети без проброса исключения', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      m.loadAgenda.mockRejectedValueOnce(new Error('offline'));
      m.loadAgendaItem.mockRejectedValueOnce(new Error('offline'));
      const store = useAgendaStore();

      await expect(store.refresh({ coopname: 'voskhod' })).resolves.toBe(false);
      await expect(store.refreshItem(5)).resolves.toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('две параллельные видимые загрузки не гасят loading раньше завершения второй', async () => {
    const first = deferred<unknown>();
    const second = deferred<unknown>();
    m.loadAgendaItem.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const store = useAgendaStore();

    const p1 = store.loadAgendaItem(7, false);
    const p2 = store.loadAgendaItem(8, false);
    expect(store.loading).toBe(true);

    first.resolve(question(7));
    await p1;
    expect(store.loading).toBe(true);

    second.resolve(question(8));
    await p2;
    expect(store.loading).toBe(false);
  });
});
