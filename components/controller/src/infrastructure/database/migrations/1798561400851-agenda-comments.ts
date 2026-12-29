import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Обсуждения вопросов повестки стола совета (FF5-4):
 * - `agenda_comments` — сообщения членов совета по `(coopname, decision_id)`, без записи в блокчейн;
 * - `agenda_comment_reads` — отметка последнего прочтения обсуждения каждым членом совета.
 */
const UP: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "agenda_comments" (
    "id"              BIGSERIAL PRIMARY KEY,
    "coopname"        CHARACTER VARYING(13) NOT NULL,
    "decision_id"     BIGINT NOT NULL,
    "author_username" CHARACTER VARYING(13) NOT NULL,
    "body"            TEXT NOT NULL,
    "mentions"        JSONB NOT NULL DEFAULT '[]'::jsonb,
    "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now(),
    "edited_at"       TIMESTAMPTZ,
    "deleted_at"      TIMESTAMPTZ,
    "notified_at"     TIMESTAMPTZ
  )`,
  `COMMENT ON TABLE "agenda_comments" IS 'Сообщения обсуждений вопросов повестки совета; в блокчейн не записываются'`,
  `CREATE INDEX IF NOT EXISTS "idx_agenda_comments_decision"
    ON "agenda_comments" ("coopname", "decision_id", "created_at" ASC, "id" ASC)
    WHERE "deleted_at" IS NULL`,
  `CREATE INDEX IF NOT EXISTS "idx_agenda_comments_unnotified"
    ON "agenda_comments" ("coopname", "decision_id", "created_at" ASC)
    WHERE "notified_at" IS NULL AND "deleted_at" IS NULL`,
  `CREATE TABLE IF NOT EXISTS "agenda_comment_reads" (
    "coopname"     CHARACTER VARYING(13) NOT NULL,
    "decision_id"  BIGINT NOT NULL,
    "username"     CHARACTER VARYING(13) NOT NULL,
    "last_read_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "PK_agenda_comment_reads" PRIMARY KEY ("coopname", "decision_id", "username")
  )`,
  `COMMENT ON TABLE "agenda_comment_reads" IS 'Время последнего прочтения обсуждения вопроса повестки каждым членом совета'`,
];

const DOWN: readonly string[] = [
  `DROP TABLE IF EXISTS "agenda_comment_reads"`,
  `DROP INDEX IF EXISTS "idx_agenda_comments_unnotified"`,
  `DROP INDEX IF EXISTS "idx_agenda_comments_decision"`,
  `DROP TABLE IF EXISTS "agenda_comments"`,
];

export class CoreAgendaComments1798561400851 implements SchemaMigration {
  name = 'CoreAgendaComments1798561400851';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
