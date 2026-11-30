import { Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { config } from '~/config';
import type { AppsBusEvent } from './apps-bus.types';

/**
 * Исходящие события шины приложений: запись в таблицу `apps_bus_outbox`.
 *
 * Событие проходит две ступени. `stage` сохраняет его сразу, как только ядро
 * приняло событие, — до отметки «обработано» у потребителя цепи: упавшее в
 * этот момент ядро получит событие от parser2 повторно, и строка не
 * потеряется. `release` выпускает событие, когда ядро закончило его
 * обработку, и назначает порядок издания.
 *
 * Все записи идут одной очередью в процессе: порядок выпуска совпадает с
 * порядком вызовов, даже когда вызовы не дожидаются друг друга.
 */
@Injectable()
export class AppsBusOutboxService {
  private readonly logger = new Logger(AppsBusOutboxService.name);
  private queue: Promise<unknown> = Promise.resolve();
  private onReleased: (() => void) | null = null;

  constructor(@Inject(KYSELY) private readonly db: Database) {}

  /** Шина включена на узле с приложениями каталога. */
  get enabled(): boolean {
    return config.apps_bus.enabled;
  }

  /** Издатель получает сигнал после каждого выпуска и издаёт события без ожидания таймера. */
  setReleaseListener(listener: () => void): void {
    this.onReleased = listener;
  }

  /**
   * Сохранить событие до окончания его обработки ядром. Повторный вызов с тем
   * же `eventId` строку не дублирует. Ошибка записи поднимается к вызывающему:
   * потребитель цепи не подтвердит событие, и parser2 доставит его снова.
   */
  stage(event: AppsBusEvent): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    return this.enqueue(() => this.insert(event));
  }

  /**
   * Выпустить подготовленное событие: ядро закончило его обработку. Сбой
   * записи вызывающему не поднимается: событие сохранено, и его выпустит
   * проверка застоявшихся строк ({@link releaseStale}).
   */
  release(eventId: string): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    return this.enqueue(async () => {
      await sql`UPDATE "apps_bus_outbox" SET "seq" = nextval('apps_bus_outbox_seq') WHERE "event_id" = ${eventId} AND "seq" IS NULL`.execute(
        this.db
      );
      this.onReleased?.();
    }).catch(() => undefined);
  }

  /** Сохранить и сразу выпустить: событие, которое ядро уже обработало. */
  async emit(event: AppsBusEvent): Promise<void> {
    await this.stage(event);
    await this.release(event.eventId);
  }

  /**
   * Форк: стереть подготовленные события отрезанных блоков. Выпущенные
   * остаются: приложения их уже видели и откатят по событию форка.
   */
  dropStagedAfterBlock(blockNum: number): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    return this.enqueue(async () => {
      await sql`DELETE FROM "apps_bus_outbox" WHERE "seq" IS NULL AND "block_num" > ${blockNum}`.execute(this.db);
    });
  }

  /**
   * Выпустить события, которые остались подготовленными дольше `olderThanMs`:
   * ядро упало между сохранением и выпуском. Порядок — по времени сохранения.
   */
  releaseStale(olderThanMs: number): Promise<number> {
    if (!this.enabled) return Promise.resolve(0);
    return this.enqueue(async () => {
      const border = new Date(Date.now() - olderThanMs);
      const rows = await sql<{ id: string }>`SELECT "id" FROM "apps_bus_outbox" WHERE "seq" IS NULL AND "created_at" <= ${border} ORDER BY "id"`.execute(
        this.db
      );
      for (const row of rows.rows) {
        await sql`UPDATE "apps_bus_outbox" SET "seq" = nextval('apps_bus_outbox_seq') WHERE "id" = ${row.id} AND "seq" IS NULL`.execute(
          this.db
        );
      }
      if (rows.rows.length > 0) this.onReleased?.();
      return rows.rows.length;
    });
  }

  private async insert(event: AppsBusEvent): Promise<void> {
    await sql`INSERT INTO "apps_bus_outbox" ("topic", "event_id", "type", "subject", "block_num", "payload")
      VALUES (${event.topic}, ${event.eventId}, ${event.type}, ${event.subject ?? null}, ${event.blockNum ?? null}, ${JSON.stringify(
        event.data ?? null
      )}::jsonb)
      ON CONFLICT ("event_id") DO NOTHING`.execute(this.db);
  }

  /** Встать в очередь записей. Сбой одной записи очередь не останавливает. */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch((error: unknown) => {
      this.logger.error(`Запись в таблицу исходящих событий шины не выполнена: ${(error as Error).message}`);
    });
    return run;
  }
}
