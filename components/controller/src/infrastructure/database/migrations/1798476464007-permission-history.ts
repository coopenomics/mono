import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Локальная история разрешений (ключей) аккаунтов кооператива для верификатора документов (35E-1).
 *
 * Структура совместима с таблицей `permission_history` глобального верификатора:
 * хранится полный снимок `authority` (`keys`, `accounts`, `waits`, `threshold`, `parent`),
 * дополненный полем `source` (`live` | `backfill` | `rpc_seed`).
 */
const UP: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "permission_history" (
    "id"              BIGSERIAL PRIMARY KEY,
    "username"        TEXT        NOT NULL,
    "permission_name" TEXT        NOT NULL,
    "parent"          TEXT        NOT NULL DEFAULT '',
    "threshold"       INTEGER     NOT NULL DEFAULT 1,
    "keys"            JSONB       NOT NULL DEFAULT '[]'::jsonb,
    "accounts"        JSONB       NOT NULL DEFAULT '[]'::jsonb,
    "waits"           JSONB       NOT NULL DEFAULT '[]'::jsonb,
    "block_num"       BIGINT      NOT NULL,
    "block_time"      TIMESTAMPTZ NOT NULL,
    "is_deleted"      BOOLEAN     NOT NULL DEFAULT FALSE,
    "source"          TEXT        NOT NULL DEFAULT 'live',
    "event_id"        TEXT,
    "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_permission_history_natural"
    ON "permission_history" ("block_num", "username", "permission_name")`,
  `CREATE INDEX IF NOT EXISTS "idx_permission_history_temporal"
    ON "permission_history" ("username", "permission_name", "block_time" DESC, "block_num" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_permission_history_keys"
    ON "permission_history" USING GIN ("keys" jsonb_path_ops)`,
];

const DOWN: readonly string[] = [
  `DROP INDEX IF EXISTS "idx_permission_history_keys"`,
  `DROP INDEX IF EXISTS "idx_permission_history_temporal"`,
  `DROP INDEX IF EXISTS "uq_permission_history_natural"`,
  `DROP TABLE IF EXISTS "permission_history"`,
];

export class CorePermissionHistory1798476464007 implements SchemaMigration {
  name = 'CorePermissionHistory1798476464007';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
