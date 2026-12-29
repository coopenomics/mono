import { onActivated, onDeactivated, onMounted, onUnmounted } from 'vue';
import { createQueuedFlight } from './queued-flight';

/**
 * Живое обновление экрана по ленте изменений цепи (`chainChanges`).
 *
 * Экран, который загружает данные при открытии, объявляет, из каких таблиц
 * цепи они собраны, — и перечитывает их, когда узел сообщает, что там
 * изменилась строка. Сигнал приходит, когда изменение уже в базе узла, поэтому
 * запрос по нему читает новое. Подписка на всё приложение одна
 * (`core:chain-changes`), экраны лишь подключаются к ней на время открытия.
 *
 * Двойное обновление после мутации — норма: ответ мутации приходит после
 * разбора блока, а сигнал того же блока — около того же момента. Перечитывание
 * одно в полёте, повторы за время полёта сливаются в одно хвостовое, а
 * соседние сигналы одного блока собираются короткой задержкой.
 */

/** Таблица цепи: контракт и имя таблицы. */
export interface ChainTableRef {
  code: string;
  table: string;
}

/** Сигнал ленты — где и в каком блоке изменилась строка. */
export interface ChainChangeSignal {
  code: string;
  table: string;
  scope: string;
  primary_key: string;
  /** Блок изменения; 0 — данные узла вне цепи. */
  block_num: number;
}

/**
 * Ссылка на таблицу цепи по описанию контракта из cooptypes:
 * `liveTable(Ledger2Contract, Ledger2Contract.Tables.UserWallets)`.
 * Таблица базы узла — `{ code: <расширение>, table: <имя из @Entity> }`.
 */
export function liveTable(
  contract: { contractName: { production: string } },
  table: { tableName: string },
): ChainTableRef {
  return { code: contract.contractName.production, table: table.tableName };
}

export interface LiveReloadOptions {
  /** Сколько собирать соседние сигналы перед перечитыванием, мс. */
  debounceMs?: number;
}

export interface LiveReloadHandle {
  /**
   * Перечитать сейчас — через тот же одиночный полёт. Экран зовёт его после
   * своей мутации вместо прямого вызова загрузки: если сигнал уже запустил
   * перечитывание, второе к нему присоединится, а не пойдёт параллельно.
   * Передача `signals` запускает точечную дочитку без полного перечитывания,
   * объединяясь с уже накопленными сигналами окна debounce.
   */
  refresh(signals?: ChainChangeSignal[]): Promise<void>;
}

interface LiveConsumer {
  keys: Set<string>;
  onChange(signal: ChainChangeSignal): void;
  onResync(reason: string, channelAlive: boolean): void;
}

const DEFAULT_DEBOUNCE_MS = 150;
/** Страховочная дочитка канала: при живом канале экранам она не нужна. */
// i18n-ignore: служебная метка причины дочитки, сравнивается в коде (includes), до пайщика не доходит
const SAFETY_REASON = 'страховка';

const consumers = new Set<LiveConsumer>();
let changeRevision = 0;
let lastResyncRevision = 0;
const tableRevisions = new Map<string, number>();

const keyOf = (code: string, table: string) => `${code}::${table}`;

function latestRevisionFor(tables: ChainTableRef[]): number {
  let latest = lastResyncRevision;
  for (const t of tables) {
    const rev = tableRevisions.get(keyOf(t.code, t.table)) ?? 0;
    if (rev > latest) latest = rev;
  }
  return latest;
}

/** Подписка ядра кладёт сюда каждый сигнал ленты. */
export function dispatchChainChange(signal: ChainChangeSignal): void {
  const key = keyOf(signal.code, signal.table);
  tableRevisions.set(key, ++changeRevision);
  for (const consumer of consumers) {
    if (consumer.keys.has(key)) consumer.onChange(signal);
  }
}

/**
 * Дочитка после переподключения, возврата вкладки или по страховке канала.
 * Страховка при живом канале экраны не трогает — иначе это был бы опрос раз в
 * минуту на каждом открытом экране.
 */
export function resyncLiveConsumers(reason: string, channelAlive: boolean): void {
  if (!(channelAlive && reason.includes(SAFETY_REASON))) {
    lastResyncRevision = ++changeRevision;
  }
  for (const consumer of consumers) consumer.onResync(reason, channelAlive);
}

/** Таблицы, которые сейчас слушает хоть один экран, — для наблюдения. */
export function liveTablesInUse(): string[] {
  const keys = new Set<string>();
  consumers.forEach((c) => c.keys.forEach((k) => keys.add(k)));
  return [...keys];
}

function createDebouncer(delayMs: number, callback: () => void) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
  };
  const schedule = () => {
    if (timer) return;
    // timing: debounce — соседние сигналы одного блока перечитываются одним запросом.
    timer = setTimeout(() => {
      timer = null;
      callback();
    }, delayMs);
  };
  return { schedule, clear, isPending: () => timer !== null };
}

interface LiveReloadState {
  freshThrough: number;
  signalled: number;
  pendingSignals: ChainChangeSignal[];
  needsFullReload: boolean;
  busy: boolean;
  disposed: boolean;
}

function createReloadFlight(
  state: LiveReloadState,
  reload: (signals?: ChainChangeSignal[]) => unknown,
) {
  return createQueuedFlight(
    async () => {
      const block = state.signalled;
      const signals = state.needsFullReload ? undefined : state.pendingSignals.splice(0);
      if (state.needsFullReload) {
        state.needsFullReload = false;
        state.pendingSignals = [];
      }
      try {
        const result = await reload(signals);
        if (state.disposed) return;
        if (result === false) {
          state.needsFullReload = true;
          return;
        }
        if (block > state.freshThrough) state.freshThrough = block;
      } catch (error) {
        if (!state.disposed) state.needsFullReload = true;
        console.warn('[live-reload] перечитывание не удалось — повторит следующий сигнал', error);
      }
    },
    { onBusyChange: (value) => { state.busy = value; } },
  );
}

/**
 * Подключить потребителя вне компонента (стор, процесс). Возвращает функцию
 * снятия. В компонентах — `useLiveReload`.
 *
 * В `reload` передаётся пачка сигналов, накопившихся за окно debounce; при
 * ресинхронизации или явном `refresh()` аргумент `signals` равен `undefined`
 * (полное перечитывание). Возврат `false` из `reload` означает тихий сбой —
 * отметка прочитанного блока не сдвигается.
 */
export function registerLiveReload(
  tables: ChainTableRef[],
  reload: (signals?: ChainChangeSignal[]) => unknown,
  options?: LiveReloadOptions,
): LiveReloadHandle & { dispose: () => void; hasPending: () => boolean } {
  const debounceMs = options?.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const state: LiveReloadState = {
    freshThrough: 0,
    signalled: 0,
    pendingSignals: [],
    needsFullReload: false,
    busy: false,
    disposed: false,
  };
  const flight = createReloadFlight(state, reload);
  const debouncer = createDebouncer(debounceMs, () => { void flight.run(); });

  const consumer: LiveConsumer = {
    keys: new Set(tables.map((t) => keyOf(t.code, t.table))),
    onChange(signal) {
      if (signal.block_num > 0 && signal.block_num < state.freshThrough) return;
      if (signal.block_num > state.signalled) state.signalled = signal.block_num;
      state.pendingSignals.push(signal);
      debouncer.schedule();
    },
    onResync(reason, channelAlive) {
      if (channelAlive && reason.includes(SAFETY_REASON)) return;
      state.needsFullReload = true;
      debouncer.schedule();
    },
  };
  consumers.add(consumer);

  return {
    refresh(signals?: ChainChangeSignal[]) {
      debouncer.clear();
      if (signals && signals.length > 0) state.pendingSignals.push(...signals);
      else state.needsFullReload = true;
      return flight.run();
    },
    hasPending() {
      return state.busy || debouncer.isPending() || state.pendingSignals.length > 0 || state.needsFullReload;
    },
    dispose() {
      state.disposed = true;
      consumers.delete(consumer);
      debouncer.clear();
      state.pendingSignals = [];
      flight.dispose();
    },
  };
}

/**
 * Живое обновление экрана: пока компонент открыт и активен (с учётом KeepAlive),
 * изменения в `tables` перечитываются через `reload`. При уходе страницы в кэш
 * KeepAlive подписка снимается, а при возврате восстанавливается и дочитывает
 * данные если за время паузы были сигналы либо деактивация прервала незавершённое обновление.
 */
export function useLiveReload(
  tables: ChainTableRef[],
  reload: (signals?: ChainChangeSignal[]) => unknown,
  options?: LiveReloadOptions,
): LiveReloadHandle {
  let handle: (LiveReloadHandle & { dispose: () => void; hasPending: () => boolean }) | null = null;
  let deactivatedAtRevision: number | null = null;
  let dirtyOnDeactivate = false;

  const attach = () => {
    if (handle) return;
    handle = registerLiveReload(tables, reload, options);
  };

  const detach = () => {
    handle?.dispose();
    handle = null;
  };

  onMounted(attach);
  onActivated(() => {
    attach();
    if (deactivatedAtRevision !== null) {
      const missed = dirtyOnDeactivate || latestRevisionFor(tables) > deactivatedAtRevision;
      deactivatedAtRevision = null;
      dirtyOnDeactivate = false;
      if (missed) void handle?.refresh();
    }
  });
  onDeactivated(() => {
    dirtyOnDeactivate = handle?.hasPending() ?? false;
    deactivatedAtRevision = latestRevisionFor(tables);
    detach();
  });
  onUnmounted(detach);

  return {
    refresh: (signals?: ChainChangeSignal[]) =>
      handle ? handle.refresh(signals) : Promise.resolve(reload(signals)).then(() => undefined),
  };
}
