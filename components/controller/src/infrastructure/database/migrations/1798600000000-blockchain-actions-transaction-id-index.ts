import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Индекс по `blockchain_actions.transaction_id` без учёта регистра: force-recovery
 * ищет все действия транзакции подписания протокола (`meet::newgdecision`) по
 * `lower(transaction_id)`, а таблица журнала растёт на каждое действие цепи.
 */
const UP: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS "IDX_blockchain_actions_transaction_id_lower" ON "blockchain_actions" (lower("transaction_id"))`,
];

const DOWN: readonly string[] = [
  `DROP INDEX IF EXISTS "IDX_blockchain_actions_transaction_id_lower"`,
];

export class CoreBlockchainActionsTransactionIdIndex1798600000000 implements SchemaMigration {
  name = 'CoreBlockchainActionsTransactionIdIndex1798600000000';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
