import { DynamicModule, Global, Inject, Injectable, Logger, Module, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import Redis from 'ioredis';
import { Pool } from 'pg';
import { BusReader, MemoryCursorStore, type BusCursorStore, type BusEvent, type BusRedis, type StreamEntry } from './bus-reader';

export interface ExtensionEventsOptions {
  /** Адрес Redis шины с ролью приложения (`EVENTS_REDIS_URL`). */
  redisUrl: string;
  /** Префикс потоков шины (`EVENTS_STREAM_PREFIX`). */
  streamPrefix: string;
  /** Темы шины, заявленные в манифесте (`EVENTS_TOPICS`). */
  topics: string[];
  /**
   * Адрес базы приложения (`DATABASE_URL`): закладки тем хранятся в таблице
   * `app_event_cursors`. Без базы закладки живут в памяти, и перезапуск
   * приложения начинает чтение с новых событий.
   */
  databaseUrl?: string;
  /**
   * Что получает обработчик (06.12.2026, находка П6 аудита приложений
   * каталога):
   *  - `envelope` (по умолчанию) — событие шины целиком, {@link BusEvent};
   *  - `core` — то, что передавало ядро: данные события (`event.data`) под
   *    тем же именем; форк — под именем ядра `fork::*` с номером блока.
   *
   * Код, перенесённый из ядра, ждёт форму ядра. Приложения разворачивали
   * конверт сами, тремя способами, и «Карта кооператора» читала поля действия
   * не с того уровня: свидетельства молча не выпускались.
   */
  deliver?: 'envelope' | 'core';
  /**
   * Настройки местной шины приложения: модуль подключает `EventEmitterModule`
   * сам, и приложение задаёт их здесь (у «Стола заказов» — до 20 слушателей
   * одного события). Подстановочные имена выключены всегда.
   */
  emitter?: { maxListeners?: number; verboseMemoryLeak?: boolean };
}

/** Настройки местной шины приложения: подстановочные имена выключены всегда. */
export function emitterOptionsOf(options: Pick<ExtensionEventsOptions, 'emitter'>): { wildcard: false; maxListeners?: number; verboseMemoryLeak?: boolean } {
  return { ...options.emitter, wildcard: false };
}

/** Имя события форка в ядре: синкеры зеркал подписаны на него. */
export const CORE_FORK_EVENT = 'fork::*';

/** Данные события форка в форме ядра. */
export interface CoreForkEvent {
  /** Номер блока, с которого ветка цепи отменена. */
  block_num: number;
  /** Номер события форка — группирует откат одного форка. */
  event_id: string;
}

/**
 * Имя и данные события для обработчика по режиму подписки.
 * @see ExtensionEventsOptions.deliver
 */
export function deliveryOf(event: BusEvent, deliver: 'envelope' | 'core' = 'envelope'): { name: string; payload: unknown } {
  if (deliver !== 'core') return { name: event.type, payload: event };
  if (event.type === 'fork') {
    const data = (event.data ?? {}) as { block_num?: number | string };
    const fork: CoreForkEvent = { block_num: Number(data.block_num ?? event.blockNum), event_id: event.id };
    return { name: CORE_FORK_EVENT, payload: fork };
  }
  return { name: event.type, payload: event.data };
}

export const EXTENSION_EVENTS_OPTIONS = Symbol('ExtensionSdk.EventsOptions');

/** Redis шины для читателя: отдельное соединение под блокирующее чтение. */
export class IoredisBus implements BusRedis {
  private readonly client: Redis;

  constructor(url: string, onError: (message: string) => void) {
    // Проверка готовности командой INFO роли приложения недоступна — отключена.
    this.client = new Redis(url, { enableReadyCheck: false, maxRetriesPerRequest: null });
    this.client.on('error', (error) => onError(error.message));
  }

  async xread(streams: string[], cursors: string[], blockMs: number, count: number): Promise<Array<[string, StreamEntry[]]> | null> {
    const result = await this.client.xread('COUNT', count, 'BLOCK', blockMs, 'STREAMS', ...streams, ...cursors);
    return result as Array<[string, StreamEntry[]]> | null;
  }

  async last(stream: string): Promise<StreamEntry | null> {
    const rows = (await this.client.xrevrange(stream, '+', '-', 'COUNT', 1)) as StreamEntry[];
    return rows[0] ?? null;
  }

  async close(): Promise<void> {
    this.client.disconnect();
  }
}

/** Закладки тем в базе приложения: таблица `app_event_cursors`. */
export class PostgresCursorStore implements BusCursorStore {
  private ready: Promise<void> | null = null;
  /** Одно соединение: закладка сохраняется после каждого события, по очереди. */
  private readonly pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 1 });
    // Обрыв простаивающего соединения пул восстанавливает сам; без слушателя Node уронил бы процесс.
    this.pool.on('error', () => undefined);
  }

  private async query<T>(text: string, params: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(text, params)).rows as T[];
  }

  private init(): Promise<void> {
    this.ready ??= this.query(`CREATE TABLE IF NOT EXISTS "app_event_cursors" (
      "topic" character varying(64) NOT NULL PRIMARY KEY,
      "cursor" character varying(128) NOT NULL,
      "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
    )`).then(() => undefined);
    return this.ready;
  }

  async load(topic: string): Promise<string | null> {
    await this.init();
    const rows = await this.query<{ cursor: string }>('SELECT "cursor" FROM "app_event_cursors" WHERE "topic" = $1', [topic]);
    return rows[0]?.cursor ?? null;
  }

  async save(topic: string, cursor: string): Promise<void> {
    await this.init();
    await this.query(
      `INSERT INTO "app_event_cursors" ("topic", "cursor") VALUES ($1, $2)
       ON CONFLICT ("topic") DO UPDATE SET "cursor" = EXCLUDED."cursor", "updated_at" = now()`,
      [topic, cursor],
    );
  }
}

/**
 * Читатель шины в приложении Nest: событие шины объявляется в местной шине
 * приложения под тем же именем, что в ядре, и его получают обработчики
 * `@OnEvent`. Событие, полученное из шины, — {@link BusEvent}: данные лежат
 * в `event.data`.
 */
@Injectable()
export class ExtensionEventsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('ExtensionEvents');
  private reader: BusReader | null = null;
  private redis: IoredisBus | null = null;

  constructor(
    @Inject(EXTENSION_EVENTS_OPTIONS) private readonly options: ExtensionEventsOptions,
    private readonly emitter: EventEmitter2,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.options.topics.length === 0) return;
    this.redis = new IoredisBus(this.options.redisUrl, (message) => this.logger.warn(`Redis шины событий: ${message}`));
    this.reader = new BusReader({
      redis: this.redis,
      streamPrefix: this.options.streamPrefix,
      topics: this.options.topics,
      cursors: this.options.databaseUrl ? new PostgresCursorStore(this.options.databaseUrl) : new MemoryCursorStore(),
      handle: (event) => this.dispatch(event),
      log: (message) => this.logger.log(message),
    });
    // Чтение запускается в фоне: недоступный Redis не держит подъём приложения.
    void this.reader.start().catch((error: unknown) => this.logger.error(`Чтение шины событий не запущено: ${(error as Error).message}`));
  }

  async onModuleDestroy(): Promise<void> {
    await this.reader?.stop();
    await this.redis?.close();
  }

  /** Обработчики получают событие по очереди; ошибка обработчика возвращает событие на повтор. */
  private async dispatch(event: BusEvent): Promise<void> {
    const { name, payload } = deliveryOf(event, this.options.deliver);
    await this.emitter.emitAsync(name, payload);
  }
}

/**
 * Модуль шины событий узла для приложения каталога.
 *
 * ```ts
 * ExtensionEventsModule.forRoot({
 *   redisUrl: cfg.eventsRedisUrl, streamPrefix: cfg.eventsStreamPrefix,
 *   topics: cfg.eventsTopics, databaseUrl: cfg.databaseUrl,
 * })
 * // в сервисе приложения — как в монолите:
 * @OnEvent('participant::registered', { suppressErrors: false })
 * async onRegistered(event: BusEvent<{ username: string }>) { … }
 * ```
 *
 * `suppressErrors: false` обязателен: без него Nest проглатывает ошибку
 * обработчика, закладка двигается, и событие теряется. Модуль сам подключает
 * `EventEmitterModule`; приложению подключать его повторно нельзя — получится
 * две несвязанные шины.
 */
@Global()
@Module({})
export class ExtensionEventsModule {
  static forRoot(options: ExtensionEventsOptions): DynamicModule {
    return {
      module: ExtensionEventsModule,
      imports: [EventEmitterModule.forRoot(emitterOptionsOf(options))],
      providers: [{ provide: EXTENSION_EVENTS_OPTIONS, useValue: options }, ExtensionEventsService],
      exports: [ExtensionEventsService],
    };
  }
}
