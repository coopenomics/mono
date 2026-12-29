import { describe, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => ({
  mounted: [] as Array<() => void>,
  activated: [] as Array<() => void>,
  deactivated: [] as Array<() => void>,
  unmounted: [] as Array<() => void>,
}));

vi.mock('vue', () => ({
  onMounted: (fn: () => void) => hooks.mounted.push(fn),
  onActivated: (fn: () => void) => hooks.activated.push(fn),
  onDeactivated: (fn: () => void) => hooks.deactivated.push(fn),
  onUnmounted: (fn: () => void) => hooks.unmounted.push(fn),
}));

const { dispatchChainChange, useLiveReload } = await import('src/shared/lib/realtime/live-reload');

/**
 * Регрессия FF5-3: страница в KeepAlive (`ListOfAgendaQuestions`) при уходе в
 * кэш (`onDeactivated`) обязана снимать подписку `useLiveReload`, чтобы не
 * перечитывать данные в фоне и не дублировать запросы открытой страницы вопроса.
 */
describe('useLiveReload — жизненный цикл KeepAlive', () => {
  it('снимает подписку в onDeactivated и дочитывает в onActivated только если были сигналы', async () => {
    vi.useFakeTimers();
    try {
      hooks.mounted.length = 0;
      hooks.activated.length = 0;
      hooks.deactivated.length = 0;
      hooks.unmounted.length = 0;

      const reload = vi.fn().mockResolvedValue(true);
      useLiveReload([{ code: 'soviet', table: 'decisions' }], reload, { debounceMs: 50 });

      // Первый вход: onMounted -> onActivated (лишнего refresh нет).
      hooks.mounted.forEach((fn) => fn());
      hooks.activated.forEach((fn) => fn());
      await vi.advanceTimersByTimeAsync(100);
      expect(reload).not.toHaveBeenCalled();

      // Уход в KeepAlive без изменений -> возврат без лишнего refresh.
      hooks.deactivated.forEach((fn) => fn());
      hooks.activated.forEach((fn) => fn());
      await vi.advanceTimersByTimeAsync(100);
      expect(reload).not.toHaveBeenCalled();

      // Уход в KeepAlive -> сигнал во время паузы НЕ запускает reload в фоне.
      hooks.deactivated.forEach((fn) => fn());
      dispatchChainChange({ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '7', block_num: 500 });
      await vi.advanceTimersByTimeAsync(200);
      expect(reload).not.toHaveBeenCalled();

      // Возврат на экран -> подписка восстановлена и выполняется дочитка пропущенного.
      hooks.activated.forEach((fn) => fn());
      await vi.advanceTimersByTimeAsync(100);
      expect(reload).toHaveBeenCalledTimes(1);

      // Сигнал поступил перед самым уходом в KeepAlive (debounce ещё не сработал) -> при возврате не теряется.
      dispatchChainChange({ code: 'soviet', table: 'decisions', scope: 'voskhod', primary_key: '8', block_num: 501 });
      await vi.advanceTimersByTimeAsync(20);
      hooks.deactivated.forEach((fn) => fn());
      await vi.advanceTimersByTimeAsync(200);
      expect(reload).toHaveBeenCalledTimes(1);

      hooks.activated.forEach((fn) => fn());
      await vi.advanceTimersByTimeAsync(100);
      expect(reload).toHaveBeenCalledTimes(2);

      hooks.unmounted.forEach((fn) => fn());
    } finally {
      vi.useRealTimers();
    }
  });
});
