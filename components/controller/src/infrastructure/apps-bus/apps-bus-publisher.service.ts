import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { sql } from 'kysely';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { config } from '~/config';
import { AppsBusOutboxService } from './apps-bus-outbox.service';
import { appsBusStream } from './apps-bus.types';

/** Сколько событий издаётся за один проход. */
const BATCH = 200;
/** Страховочный проход издателя: основной сигнал — выпуск события. */
const FLUSH_FALLBACK_MS = 1000;
/** Проверка событий, которые остались подготовленными после падения ядра. */
const STALE_CHECK_MS = 5000;
/** Уборка изданных строк и страховочная обрезка потоков. */
const CLEANUP_MS = 60 * 60 * 1000;
/** Изданная строка хранится сутки: журнал для приложений держит Redis. */
const PUBLISHED_TTL_MS = 24 * 60 * 60 * 1000;
/** Запас сверх сроков обработки события ядром, после которого строка считается застоявшейся. */
const STALE_MARGIN_MS = 10_000;

/**
 * Запись события в поток вместе с порядковым номером темы. Счётчик и запись
 * идут одной операцией Redis: номера в потоке стоят подряд без пропусков, и
 * приложение по разрыву номеров видит, что часть событий стёрта до чтения.
 * KEYS: поток, счётчик темы. ARGV: граница обрезки по сроку, затем поля события.
 */
const APPEND_SCRIPT = `local n = redis.call('INCR', KEYS[2])
return redis.call('XADD', KEYS[1], 'MINID', '~', ARGV[1], '*', 'seq', n, unpack(ARGV, 2))`;

interface OutboxRow {
  id: string;
  topic: string;
  event_id: string;
  type: string;
  subject: string | null;
  block_num: string | null;
  payload: unknown;
  created_at: Date;
}

/**
 * Издатель шины приложений: переносит выпущенные события из таблицы
 * `apps_bus_outbox` в потоки Redis узла строго по порядку выпуска.
 *
 * Событие в потоке — конверт CloudEvents 1.0 (`id`, `type`, `source`, `time`,
 * `subject`, `data`) плюс номер блока и порядковый номер в теме (`seq`). Запись идёт с обрезкой потока по сроку
 * хранения; предел по числу записей страхует память Redis.
 *
 * Доставка «хотя бы раз»: ядро, упавшее между записью в поток и отметкой
 * строки, издаст событие повторно. Приложение отсекает повтор по `id`.
 */
@Injectable()
export class AppsBusPublisherService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AppsBusPublisherService.name);
  private redis: Redis | null = null;
  private timers: NodeJS.Timeout[] = [];
  private flushing = false;
  private again = false;
  private stopped = false;

  constructor(
    @Inject(KYSELY) private readonly db: Database,
    private readonly outbox: AppsBusOutboxService
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.outbox.enabled) return;
    this.redis = new Redis({ port: config.redis.port, host: config.redis.host, password: config.redis.password });
    this.redis.on('error', (error) => this.logger.warn(`Redis шины приложений недоступен: ${error.message}`));
    this.outbox.setReleaseListener(() => this.wake());

    // После перезапуска обработки в полёте нет: всё подготовленное выпускается сразу.
    const stale = await this.outbox.releaseStale(0).catch(() => 0);
    if (stale > 0) this.logger.warn(`После перезапуска выпущено подготовленных событий шины: ${stale}`);

    // timing: schedule — страховочный проход издателя; основной сигнал — выпуск события
    this.timers.push(setInterval(() => this.wake(), FLUSH_FALLBACK_MS));
    // timing: schedule — выпуск событий, застрявших подготовленными после сбоя обработки
    this.timers.push(setInterval(() => void this.releaseStale(), STALE_CHECK_MS));
    // timing: schedule — уборка изданных строк и страховочная обрезка потоков
    this.timers.push(setInterval(() => void this.cleanup(), CLEANUP_MS));
    this.wake();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
    await this.redis?.quit().catch(() => undefined);
    this.redis = null;
  }

  /** Издать выпущенные события. Одновременные вызовы сливаются в один проход. */
  wake(): void {
    if (this.stopped || !this.redis) return;
    if (this.flushing) {
      this.again = true;
      return;
    }
    this.flushing = true;
    void this.flush()
      .catch((error: unknown) => this.logger.warn(`Издание событий шины отложено: ${(error as Error).message}`))
      .finally(() => {
        this.flushing = false;
        if (this.again) {
          this.again = false;
          this.wake();
        }
      });
  }

  private async flush(): Promise<void> {
    const redis = this.redis;
    if (!redis) return;
    for (;;) {
      const batch = await sql<OutboxRow>`SELECT "id", "topic", "event_id", "type", "subject", "block_num", "payload", "created_at"
        FROM "apps_bus_outbox" WHERE "seq" IS NOT NULL AND "published_at" IS NULL ORDER BY "seq" LIMIT ${BATCH}`.execute(this.db);
      if (batch.rows.length === 0) return;
      // Обрезка по сроку: идентификатор записи потока — время в миллисекундах.
      const minId = `${Date.now() - config.apps_bus.retention_days * 24 * 60 * 60 * 1000}-0`;
      const done: string[] = [];
      try {
        for (const row of batch.rows) {
          const stream = appsBusStream(config.coopname, row.topic);
          await redis.eval(APPEND_SCRIPT, 2, stream, `${stream}:seq`, minId, ...this.fields(row));
          done.push(row.id);
        }
      } finally {
        // Отметка вносится и при сбое посреди пачки: уже записанное в поток повторно не издаётся.
        if (done.length > 0) {
          await sql`UPDATE "apps_bus_outbox" SET "published_at" = now() WHERE "id" IN (${sql.join(done)})`.execute(this.db);
        }
      }
      if (batch.rows.length < BATCH) return;
    }
  }

  /** Поля записи потока — конверт CloudEvents. */
  private fields(row: OutboxRow): string[] {
    const fields = [
      'specversion',
      '1.0',
      'id',
      row.event_id,
      'type',
      row.type,
      'source',
      `coop/${config.coopname}`,
      'time',
      new Date(row.created_at).toISOString(),
      'data',
      JSON.stringify(row.payload ?? null),
    ];
    if (row.subject) fields.push('subject', row.subject);
    if (row.block_num !== null && row.block_num !== undefined) fields.push('blocknum', String(row.block_num));
    return fields;
  }

  private async releaseStale(): Promise<void> {
    const grace =
      Math.max(config.blockchain.delta_listeners_barrier_ms, config.blockchain.action_release_max_wait_ms) + STALE_MARGIN_MS;
    const released = await this.outbox.releaseStale(grace).catch(() => 0);
    if (released > 0) this.logger.warn(`Выпущено застоявшихся событий шины: ${released}`);
  }

  private async cleanup(): Promise<void> {
    try {
      const border = new Date(Date.now() - PUBLISHED_TTL_MS);
      await sql`DELETE FROM "apps_bus_outbox" WHERE "published_at" IS NOT NULL AND "published_at" < ${border}`.execute(this.db);
      const streams = await sql<{ topic: string }>`SELECT DISTINCT "topic" FROM "apps_bus_outbox"`.execute(this.db);
      for (const { topic } of streams.rows) {
        await this.redis?.xtrim(appsBusStream(config.coopname, topic), 'MAXLEN', '~', config.apps_bus.max_len);
      }
    } catch (error: unknown) {
      this.logger.warn(`Уборка шины приложений не выполнена: ${(error as Error).message}`);
    }
  }
}
