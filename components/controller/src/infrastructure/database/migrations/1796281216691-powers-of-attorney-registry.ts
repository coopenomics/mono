import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Реестр доверенностей кооператива переходит в ядро (решение владельца
 * 03.12.2026, вынос «Кооперативного участка», 487-43).
 *
 * Учёт вело расширение участков в таблице `ku_powers_of_attorney`. Теперь
 * доверенности выдают приложения, а ядро держит один реестр и сквозной номер
 * на кооператив. Узел, где расширение стояло, сохраняет строки: таблица
 * переименовывается. Новый узел получает пустую таблицу.
 *
 * Новые столбцы: `source` — пакет приложения, выдавшего доверенность;
 * `subject_title` — название участка для писем о продлении. Прежние строки
 * выдал «Кооперативный участок», название участка берётся из решения собрания
 * об учреждении, если таблица собраний есть на узле.
 */
const UP: readonly string[] = [
  `DO $$
   BEGIN
     IF to_regclass('public.ku_powers_of_attorney') IS NOT NULL AND to_regclass('public.powers_of_attorney') IS NULL THEN
       ALTER TABLE "ku_powers_of_attorney" RENAME TO "powers_of_attorney";
       ALTER SEQUENCE IF EXISTS "ku_powers_of_attorney_id_seq" RENAME TO "powers_of_attorney_id_seq";
       ALTER INDEX IF EXISTS "ku_powers_of_attorney_pkey" RENAME TO "powers_of_attorney_pkey";
       ALTER INDEX IF EXISTS "UQ_ku_poa_document" RENAME TO "UQ_poa_document";
       ALTER INDEX IF EXISTS "IDX_ku_poa_number" RENAME TO "IDX_poa_number";
       ALTER INDEX IF EXISTS "IDX_ku_poa_holder" RENAME TO "IDX_poa_holder";
       ALTER INDEX IF EXISTS "IDX_ku_poa_valid_until" RENAME TO "IDX_poa_valid_until";
       ALTER INDEX IF EXISTS "IDX_ku_poa_source" RENAME TO "IDX_poa_source";
     END IF;
   END $$`,
  `CREATE TABLE IF NOT EXISTS "powers_of_attorney" (
     "id" serial PRIMARY KEY,
     "coopname" varchar(12) NOT NULL,
     "number" integer NOT NULL,
     "type" varchar(32) NOT NULL,
     "registry_id" integer NOT NULL,
     "braname" varchar(12) NOT NULL,
     "holder" varchar(12) NOT NULL,
     "document_hash" varchar(64) NOT NULL,
     "source_hash" varchar(64) NULL,
     "document" jsonb NOT NULL,
     "countersigned" jsonb NULL,
     "protocol_number" varchar(32) NOT NULL DEFAULT '',
     "protocol_date" varchar(16) NOT NULL DEFAULT '',
     "issued_at" date NOT NULL,
     "valid_until" date NOT NULL,
     "status" varchar(16) NOT NULL DEFAULT 'pending',
     "signed_at" timestamptz NOT NULL DEFAULT now(),
     "resolved_at" timestamptz NULL,
     "renewal_notified_at" timestamptz NULL,
     "created_at" timestamptz NOT NULL DEFAULT now()
   )`,
  `ALTER TABLE "powers_of_attorney" ADD COLUMN IF NOT EXISTS "source" varchar(214) NOT NULL DEFAULT ''`,
  `ALTER TABLE "powers_of_attorney" ADD COLUMN IF NOT EXISTS "subject_title" varchar(255) NOT NULL DEFAULT ''`,
  `UPDATE "powers_of_attorney" SET "source" = '@voskhod/ku' WHERE "source" = ''`,
  `DO $$
   BEGIN
     IF to_regclass('public.ku_decisions') IS NOT NULL THEN
       UPDATE "powers_of_attorney" p
          SET "subject_title" = d.branch_name
         FROM (
           SELECT DISTINCT ON (coopname, braname) coopname, braname, branch_name
             FROM "ku_decisions"
            WHERE type = 'createbranch' AND coalesce(branch_name, '') <> ''
            ORDER BY coopname, braname, "_updated_at" DESC
         ) d
        WHERE p.coopname = d.coopname AND p.braname = d.braname AND p.subject_title = '';
     END IF;
   END $$`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_poa_document" ON "powers_of_attorney" ("document_hash")`,
  `CREATE INDEX IF NOT EXISTS "IDX_poa_number" ON "powers_of_attorney" ("coopname", "number")`,
  `CREATE INDEX IF NOT EXISTS "IDX_poa_holder" ON "powers_of_attorney" ("coopname", "braname", "holder", "type")`,
  `CREATE INDEX IF NOT EXISTS "IDX_poa_valid_until" ON "powers_of_attorney" ("coopname", "status", "valid_until")`,
  `CREATE INDEX IF NOT EXISTS "IDX_poa_source" ON "powers_of_attorney" ("source_hash")`,
];

const DOWN: readonly string[] = [
  `ALTER TABLE "powers_of_attorney" DROP COLUMN IF EXISTS "subject_title"`,
  `ALTER TABLE "powers_of_attorney" DROP COLUMN IF EXISTS "source"`,
];

export class CorePowersOfAttorneyRegistry1796281216691 implements SchemaMigration {
  name = 'CorePowersOfAttorneyRegistry1796281216691';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
