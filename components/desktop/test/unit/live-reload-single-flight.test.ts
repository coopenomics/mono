import { describe, expect, it, vi } from 'vitest';
import { registerLiveReload } from 'src/shared/lib/realtime/live-reload';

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
});
