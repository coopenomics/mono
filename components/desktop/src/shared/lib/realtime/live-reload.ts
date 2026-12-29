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
   */
  refresh(): Promise<void>;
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
  return { schedule, clear };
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
): LiveReloadHandle & { dispose: () => void } {
  const debounceMs = options?.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  let freshThrough = 0;
  let signalled = 0;
  let pendingSignals: ChainChangeSignal[] = [];
  let needsFullReload = false;
  let disposed = false;

  const flight = createQueuedFlight(async () => {
    const block = signalled;
    const signals = needsFullReload ? undefined : pendingSignals.splice(0);
    if (needsFullReload) {
      needsFullReload = false;
      pendingSignals = [];
    }
    try {
      const result = await reload(signals);
      if (!disposed && result !== false && block > freshThrough) freshThrough = block;
    } catch (error) {
      console.warn('[live-reload] перечитывание не удалось — повторит следующий сигнал', error);
    }
  });

  const debouncer = createDebouncer(debounceMs, () => {
    void flight.run();
  });

  const consumer: LiveConsumer = {
    keys: new Set(tables.map((t) => keyOf(t.code, t.table))),
    onChange(signal) {
      if (signal.block_num > 0 && signal.block_num < freshThrough) return;
      if (signal.block_num > signalled) signalled = signal.block_num;
      pendingSignals.push(signal);
      debouncer.schedule();
    },
    onResync(reason, channelAlive) {
      if (channelAlive && reason.includes(SAFETY_REASON)) return;
      needsFullReload = true;
      debouncer.schedule();
    },
  };
  consumers.add(consumer);

  return {
    refresh() {
      debouncer.clear();
      needsFullReload = true;
      return flight.run();
    },
    dispose() {
      disposed = true;
      consumers.delete(consumer);
      debouncer.clear();
      pendingSignals = [];
      flight.dispose();
    },
  };
}

/**
 * Живое обновление экрана: пока компонент открыт и активен (с учётом KeepAlive),
 * изменения в `tables` перечитываются через `reload`. При уходе страницы в кэш
 * KeepAlive подписка снимается, а при возврате восстанавливается и дочитывает
 * данные только если за время паузы были сигналы по отслеживаемым таблицам.
 */
export function useLiveReload(
  tables: ChainTableRef[],
  reload: (signals?: ChainChangeSignal[]) => unknown,
  options?: LiveReloadOptions,
): LiveReloadHandle {
  let handle: (LiveReloadHandle & { dispose: () => void }) | null = null;
  let deactivatedAtRevision: number | null = null;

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
      const missed = latestRevisionFor(tables) > deactivatedAtRevision;
      deactivatedAtRevision = null;
      if (missed) void handle?.refresh();
    }
  });
  onDeactivated(() => {
    deactivatedAtRevision = latestRevisionFor(tables);
    detach();
  });
  onUnmounted(detach);

  return {
    refresh: () => (handle ? handle.refresh() : Promise.resolve(reload()).then(() => undefined)),
  };
}
