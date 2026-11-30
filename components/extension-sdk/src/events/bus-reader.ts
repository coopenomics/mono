/**
 * Чтение шины событий узла приложением каталога (487-42).
 *
 * Шина — потоки Redis узла `bus:<кооператив>:<тема>`; издаёт их ядро после
 * собственной обработки события. Приложение читает потоки блокирующим
 * чтением: соединение открыто постоянно, приложение получает событие без опроса.
 *
 * Гарантии:
 * - порядок внутри темы — как у ядра; события обрабатываются по одному;
 * - доставка «хотя бы раз»: закладка (идентификатор последней записи потока)
 *   сохраняется ПОСЛЕ обработчиков. Упавшее между ними приложение получит
 *   событие снова — обработчик обязан выдерживать повтор. Закладка в базе
 *   приложения, сохранённая одной транзакцией с изменениями обработчика,
 *   делает повтор невидимым;
 * - повтор от издателя (одно событие в двух записях потока) отсекается по
 *   идентификатору события;
 * - пропуск: ядро нумерует события темы подряд (`seq`). Разрыв номеров
 *   значит, что часть событий стёрта из потока до чтения (приложение не
 *   работало дольше срока хранения) — читатель объявляет событие
 *   {@link BUS_GAP_EVENT}, приложение пересчитывает данные целиком.
 */

/** Событие шины, как его получает обработчик. */
export interface BusEvent<T = unknown> {
  /** Тема шины: `chain`, `core`. */
  topic: string;
  /** Идентификатор события: по нему отсекаются повторы. */
  id: string;
  /** Имя события: `delta::soviet::decisions`, `participant::registered`, `fork`. */
  type: string;
  /** О ком или о чём событие. */
  subject: string | null;
  /** Номер блока цепи; у событий ядра его нет. */
  blockNum: number | null;
  /** Время события у ядра (ISO 8601). */
  time: string | null;
  /** Порядковый номер события в теме: номера идут подряд. */
  seq: number | null;
  /** Данные события. */
  data: T;
}

/** Событие «пропуск в теме»: часть событий стёрта из потока до того, как приложение их прочло. */
export const BUS_GAP_EVENT = 'bus::gap';

/** Данные события пропуска. */
export interface BusGap {
  topic: string;
  /** Номер последнего события, которое приложение обработало. */
  lastSeq: number;
  /** Номер события, полученного следом: события между ними стёрты. */
  nextSeq: number;
}

/** Хранилище закладок тем: приложение держит его в своей базе. */
export interface BusCursorStore {
  /** Закладка темы; `null` — приложение тему ещё не читало. */
  load(topic: string): Promise<string | null>;
  save(topic: string, cursor: string): Promise<void>;
}

/** Закладки в памяти: для приложения без базы. Перезапуск начинает с новых событий. */
export class MemoryCursorStore implements BusCursorStore {
  private readonly cursors = new Map<string, string>();

  async load(topic: string): Promise<string | null> {
    return this.cursors.get(topic) ?? null;
  }

  async save(topic: string, cursor: string): Promise<void> {
    this.cursors.set(topic, cursor);
  }
}

/** Запись потока Redis: идентификатор и плоский список «поле, значение». */
export type StreamEntry = [id: string, fields: string[]];

/** Соединение с Redis в объёме, нужном читателю. */
export interface BusRedis {
  /** `XREAD BLOCK … COUNT … STREAMS …` — `null`, если за время ожидания событий нет. */
  xread(streams: string[], cursors: string[], blockMs: number, count: number): Promise<Array<[stream: string, entries: StreamEntry[]]> | null>;
  /** Последняя запись потока; `null` — поток пуст либо его нет. */
  last(stream: string): Promise<StreamEntry | null>;
}

export interface BusReaderOptions {
  redis: BusRedis;
  /** Префикс потоков шины (`EVENTS_STREAM_PREFIX`), например `bus:voskhod:`. */
  streamPrefix: string;
  /** Темы, заявленные приложением (`EVENTS_TOPICS`). */
  topics: string[];
  cursors: BusCursorStore;
  /** Обработка события приложением; исключение — событие будет получено снова. */
  handle: (event: BusEvent) => Promise<void>;
  log?: (message: string) => void;
  /** Ожидание событий одним запросом, мс. */
  blockMs?: number;
  /** Пауза перед повтором после сбоя чтения или обработки, мс. */
  retryMs?: number;
}

/** Событие из записи потока — конверт CloudEvents ядра. */
export function parseBusEntry(topic: string, fields: string[]): BusEvent {
  const map = new Map<string, string>();
  for (let i = 0; i + 1 < fields.length; i += 2) map.set(fields[i], fields[i + 1]);
  let data: unknown = null;
  try {
    data = JSON.parse(map.get('data') ?? 'null');
  } catch {
    data = null;
  }
  const blockNum = map.get('blocknum');
  const seq = map.get('seq');
  return {
    topic,
    id: map.get('id') ?? '',
    type: map.get('type') ?? '',
    subject: map.get('subject') ?? null,
    blockNum: blockNum !== undefined ? Number(blockNum) : null,
    time: map.get('time') ?? null,
    seq: seq !== undefined ? Number(seq) : null,
    data,
  };
}

/** Сколько последних идентификаторов событий темы читатель помнит для отсева повторов издателя. */
const SEEN_LIMIT = 2000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Закладка темы: запись потока и номер события в ней. Хранится строкой `<запись>|<номер>`. */
interface Cursor {
  entryId: string;
  seq: number | null;
}

function parseCursor(value: string): Cursor {
  const [entryId, seq] = value.split('|');
  return { entryId, seq: seq !== undefined && seq !== '' ? Number(seq) : null };
}

function formatCursor(cursor: Cursor): string {
  return cursor.seq === null ? cursor.entryId : `${cursor.entryId}|${cursor.seq}`;
}

export class BusReader {
  private readonly cursors = new Map<string, Cursor>();
  private readonly seen = new Map<string, Set<string>>();
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(private readonly opts: BusReaderOptions) {}

  /** Запустить чтение. Возвращается после определения закладок; чтение идёт в фоне. */
  async start(): Promise<void> {
    if (this.running || this.opts.topics.length === 0) return;
    this.running = true;
    for (const topic of this.opts.topics) await this.initCursor(topic);
    this.loop = this.run();
  }

  /** Остановить чтение; ждёт завершения обработчика события в полёте. */
  async stop(): Promise<void> {
    this.running = false;
    await this.loop?.catch(() => undefined);
    this.loop = null;
  }

  /** Определить закладки без запуска цикла — для тестов. */
  async init(): Promise<void> {
    for (const topic of this.opts.topics) await this.initCursor(topic);
  }

  /** Один проход чтения: получить события и обработать по порядку. */
  async poll(): Promise<number> {
    const topics = this.opts.topics;
    const streams = topics.map((topic) => this.stream(topic));
    const from = topics.map((topic) => (this.cursors.get(topic) as Cursor).entryId);
    const batches = await this.opts.redis.xread(streams, from, this.opts.blockMs ?? 15_000, 100);
    let handled = 0;
    for (const [stream, entries] of batches ?? []) {
      const topic = topics[streams.indexOf(stream)];
      for (const [entryId, fields] of entries) {
        await this.deliver(topic, entryId, parseBusEntry(topic, fields));
        handled += 1;
      }
    }
    return handled;
  }

  private stream(topic: string): string {
    return `${this.opts.streamPrefix}${topic}`;
  }

  private log(message: string): void {
    (this.opts.log ?? console.log)(`[extension-sdk] ${message}`);
  }

  /**
   * Закладка темы при старте. Первое чтение начинается с конца потока:
   * прошлое приложение собирает само при установке.
   */
  private async initCursor(topic: string): Promise<void> {
    const saved = await this.opts.cursors.load(topic);
    if (saved !== null) {
      this.cursors.set(topic, parseCursor(saved));
      return;
    }
    const last = await this.opts.redis.last(this.stream(topic));
    const cursor: Cursor = last ? { entryId: last[0], seq: parseBusEntry(topic, last[1]).seq } : { entryId: '0-0', seq: null };
    await this.opts.cursors.save(topic, formatCursor(cursor));
    this.cursors.set(topic, cursor);
  }

  private async run(): Promise<void> {
    while (this.running) {
      try {
        await this.poll();
      } catch (error) {
        if (!this.running) return;
        // Сбой чтения (Redis перезапущен, роль ещё не выдана заново) и сбой
        // обработчика лечатся одинаково: пауза и повтор с той же закладки.
        this.log(`чтение шины отложено: ${error instanceof Error ? error.message : String(error)}`);
        await sleep(this.opts.retryMs ?? 5_000);
      }
    }
  }

  private async deliver(topic: string, entryId: string, event: BusEvent): Promise<void> {
    const cursor = this.cursors.get(topic) as Cursor;
    // Разрыв номеров: события между закладкой и этой записью стёрты из потока.
    // Номер меньше ожидаемого — поток заведён заново; для приложения это тот же пропуск.
    if (cursor.seq !== null && event.seq !== null && event.seq !== cursor.seq + 1) {
      this.log(`пропуск в теме ${topic}: после события ${cursor.seq} получено ${event.seq}`);
      await this.opts.handle({
        topic,
        id: `gap:${topic}:${cursor.seq}:${event.seq}`,
        type: BUS_GAP_EVENT,
        subject: null,
        blockNum: null,
        time: null,
        seq: null,
        data: { topic, lastSeq: cursor.seq, nextSeq: event.seq } satisfies BusGap,
      });
    }
    const seen = this.seen.get(topic) ?? new Set<string>();
    this.seen.set(topic, seen);
    if (event.id === '' || !seen.has(event.id)) {
      // Исключение обработчика поднимается в цикл: закладка не двигается, читатель получит событие снова.
      await this.opts.handle(event);
      if (event.id !== '') {
        seen.add(event.id);
        if (seen.size > SEEN_LIMIT) seen.delete(seen.values().next().value as string);
      }
    }
    const next: Cursor = { entryId, seq: event.seq ?? cursor.seq };
    await this.opts.cursors.save(topic, formatCursor(next));
    this.cursors.set(topic, next);
  }
}
