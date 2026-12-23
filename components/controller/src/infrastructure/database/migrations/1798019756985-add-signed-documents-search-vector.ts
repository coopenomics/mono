import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Полнотекстовый вектор `search_vector` и GIN-индекс для реестра подписанных документов:
 * штатный PostgreSQL FTS (`russian` + `simple`) без внешних расширений, с приоритетом
 * заголовка и номера протокола совета (вес A), подписантов и хэшей (вес B) и текста (вес C).
 */
const UP: readonly string[] = [
  `ALTER TABLE "signed_documents" ADD COLUMN IF NOT EXISTS "search_vector" tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('russian'::regconfig, coalesce("full_title", '')), 'A') ||
    setweight(
      to_tsvector(
        'russian'::regconfig,
        coalesce("document_aggregate"->'statement'->'documentAggregate'->'document'->'meta'->>'decision_id', '') || ' ' ||
        coalesce("document_aggregate"->'decision'->'documentAggregate'->'document'->'meta'->>'decision_id', '') || ' ' ||
        CASE
          WHEN coalesce("document_aggregate"->'statement'->'documentAggregate'->'document'->'meta'->>'decision_id', '') <> ''
            OR coalesce("document_aggregate"->'decision'->'documentAggregate'->'document'->'meta'->>'decision_id', '') <> ''
          THEN 'протокол'
          ELSE ''
        END
      ),
      'A'
    ) ||
    setweight(to_tsvector('russian'::regconfig, coalesce("signers_text", '') || ' ' || coalesce("username", '')), 'B') ||
    setweight(to_tsvector('simple'::regconfig, coalesce("hash", '') || ' ' || coalesce("package", '')), 'B') ||
    setweight(to_tsvector('russian'::regconfig, coalesce("content_text", '')), 'C')
  ) STORED`,
  `CREATE INDEX IF NOT EXISTS "IDX_signed_documents_search_vector" ON "signed_documents" USING gin ("search_vector")`,
];

const DOWN: readonly string[] = [
  `DROP INDEX IF EXISTS "IDX_signed_documents_search_vector"`,
  `ALTER TABLE "signed_documents" DROP COLUMN IF EXISTS "search_vector"`,
];

export class CoreAddSignedDocumentsSearchVector1798019756985 implements SchemaMigration {
  name = 'CoreAddSignedDocumentsSearchVector1798019756985';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
