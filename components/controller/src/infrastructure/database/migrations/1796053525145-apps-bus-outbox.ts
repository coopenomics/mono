import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Исходящие события шины приложений каталога (487-42, решение владельца
 * 30.11.2026).
 *
 * Ядро — единственный издатель шины: событие цепи либо ядра сначала
 * записывается в эту таблицу, затем издатель переносит его в поток Redis узла
 * (`bus:<кооператив>:<тема>`), откуда его читают приложения каталога.
 * С таблицей событие переживает простой Redis и падение ядра.
 *
 * Строка проходит две ступени:
 *   - подготовлена (`seq` пуст) — событие сохранено, ядро ещё обрабатывает
 *     его своими слушателями либо ждёт разбора блока;
 *   - выпущена (`seq` задан) — ядро закончило, событие можно издавать.
 *     `seq` задаёт порядок издания: он равен порядку, в котором события
 *     получают слушатели самого ядра (дельты блока, затем его действия).
 *
 * `event_id` уникален: повторная доставка события от parser2 строку не
 * дублирует. Изданные строки стираются через сутки — журнал для приложений
 * хранит Redis.
 */
const UP: readonly string[] = [
  `CREATE SEQUENCE IF NOT EXISTS "apps_bus_outbox_seq"`,
  `CREATE TABLE IF NOT EXISTS "apps_bus_outbox" (
    "id" bigserial NOT NULL,
    "topic" character varying(32) NOT NULL,
    "event_id" character varying(255) NOT NULL,
    "type" character varying(160) NOT NULL,
    "subject" character varying(160),
    "block_num" bigint,
    "payload" jsonb NOT NULL,
    "seq" bigint,
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    "published_at" TIMESTAMP WITH TIME ZONE,
    CONSTRAINT "PK_apps_bus_outbox" PRIMARY KEY ("id"),
    CONSTRAINT "UQ_apps_bus_outbox_event_id" UNIQUE ("event_id")
  )`,
  `CREATE INDEX IF NOT EXISTS "IDX_apps_bus_outbox_ready" ON "apps_bus_outbox" ("seq") WHERE "seq" IS NOT NULL AND "published_at" IS NULL`,
  `CREATE INDEX IF NOT EXISTS "IDX_apps_bus_outbox_staged" ON "apps_bus_outbox" ("id") WHERE "seq" IS NULL`,
  `CREATE INDEX IF NOT EXISTS "IDX_apps_bus_outbox_published_at" ON "apps_bus_outbox" ("published_at") WHERE "published_at" IS NOT NULL`,
  `COMMENT ON COLUMN "apps_bus_outbox"."topic" IS 'Тема шины: chain — события цепи кооператива, core — события ядра'`,
  `COMMENT ON COLUMN "apps_bus_outbox"."type" IS 'Имя события, под которым его получают слушатели: delta::<контракт>::<таблица>, action::<контракт>::<действие>, fork, participant::registered'`,
  `COMMENT ON COLUMN "apps_bus_outbox"."seq" IS 'Порядок издания; пусто — событие подготовлено, ядро его ещё обрабатывает'`,
];

const DOWN: readonly string[] = [`DROP TABLE IF EXISTS "apps_bus_outbox"`, `DROP SEQUENCE IF EXISTS "apps_bus_outbox_seq"`];

export class CoreAppsBusOutbox1796053525145 implements SchemaMigration {
  name = 'CoreAppsBusOutbox1796053525145';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
