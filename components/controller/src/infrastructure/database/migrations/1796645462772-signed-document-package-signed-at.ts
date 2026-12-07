import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Реестр документов сортирует пакеты по последней подписи (C28-107, слово
 * владельца 07.12.2026).
 *
 * Реестр показывает пакет строкой его заявления. По дате подписи заявления
 * пакет, по которому совет только что принял решение, стоит ниже свежих
 * заявлений, если само заявление подписано раньше. `package_signed_at` — время
 * последнего подписанного документа пакета; узел держит его одинаковым у всех
 * строк пакета и пересчитывает при записи документа. Прежние строки получают
 * значение здесь.
 */
const UP: readonly string[] = [
  `ALTER TABLE "signed_documents" ADD COLUMN IF NOT EXISTS "package_signed_at" timestamptz NULL`,
  `UPDATE "signed_documents" AS s SET "package_signed_at" = p."last_signed_at"
   FROM (
     SELECT "coopname", "package", max("signed_at") AS "last_signed_at"
     FROM "signed_documents"
     GROUP BY "coopname", "package"
   ) AS p
   WHERE s."coopname" = p."coopname" AND s."package" = p."package"`,
  `CREATE INDEX IF NOT EXISTS "IDX_signed_documents_package_signed_at" ON "signed_documents" ("coopname", "package_signed_at" DESC)`,
  `COMMENT ON COLUMN "signed_documents"."package_signed_at" IS 'Время последнего подписанного документа пакета; по нему реестр сортирует пакеты'`,
];

const DOWN: readonly string[] = [
  `DROP INDEX IF EXISTS "IDX_signed_documents_package_signed_at"`,
  `ALTER TABLE "signed_documents" DROP COLUMN IF EXISTS "package_signed_at"`,
];

export class CoreSignedDocumentPackageSignedAt1796645462772 implements SchemaMigration {
  name = 'CoreSignedDocumentPackageSignedAt1796645462772';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
