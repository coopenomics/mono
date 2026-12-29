import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Выраженческие индексы на `blockchain_actions` для быстрого поиска действий
 * пакетов документов (`package`) и связанных соглашений (`document.doc_hash`).
 *
 * Без них сборка повестки совета (`getAgenda`) на каждом вопросе делала
 * последовательное сканирование jsonb по всем строкам `('soviet', 'newsubmitted')`,
 * `newdecision`, `newact`, `newlink`, `newagreement` и `newresolved`.
 */
const UP: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS "IDX_blockchain_actions_package" ON "blockchain_actions" ("account", "name", lower("data" ->> 'package')) WHERE lower("data" ->> 'package') IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS "IDX_blockchain_actions_doc_hash" ON "blockchain_actions" ("account", "name", lower("data" #>> '{document,doc_hash}')) WHERE lower("data" #>> '{document,doc_hash}') IS NOT NULL`,
];

const DOWN: readonly string[] = [
  `DROP INDEX IF EXISTS "IDX_blockchain_actions_doc_hash"`,
  `DROP INDEX IF EXISTS "IDX_blockchain_actions_package"`,
];

export class CoreBlockchainActionsJsonbIndexes1798300000000 implements SchemaMigration {
  name = 'CoreBlockchainActionsJsonbIndexes1798300000000';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
