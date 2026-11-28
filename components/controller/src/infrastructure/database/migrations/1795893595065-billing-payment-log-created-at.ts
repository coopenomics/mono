import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Индекс журнала биллинг-платежей хаба по времени записи.
 *
 * Метрика запаса членского кошелька (`BillingReserveMetricsService`) раз в
 * пять минут суммирует списания каждого кооператива за последние 30 суток.
 * Журнал растёт с каждой конвертацией и оплатой, поэтому выборка окна идёт
 * по индексу, а не перебором всей таблицы. Прежний индекс был только по
 * `payment_hash` — для идемпотентности.
 */
const UP: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS "idx_billing_payment_log_created_at" ON "billing_payment_log" ("created_at")`,
];

const DOWN: readonly string[] = [`DROP INDEX IF EXISTS "idx_billing_payment_log_created_at"`];

export class CoreBillingPaymentLogCreatedAt1795893595065 implements SchemaMigration {
  name = 'CoreBillingPaymentLogCreatedAt1795893595065';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
