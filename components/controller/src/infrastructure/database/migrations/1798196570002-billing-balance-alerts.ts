import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Учёт отправленных предупреждений о низком остатке кошелька членских взносов
 * (`billing_balance_alerts`) и признак вида списания (`payment_kind`) в журнале
 * платежей хаба (`billing_payment_log`).
 *
 * Таблица `billing_balance_alerts` хранит последний отправленный уровень
 * предупреждения (`low` или `depleted`) на кооператив: одно письмо на уровень
 * за цикл пополнения, сброс после пополнения выше порога.
 *
 * Колонка `payment_kind` (`pay` | `converttoaxn`) отделяет расходы на
 * документооборот от календарных оплат подписок при оценке суточного расхода.
 */
const UP: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "billing_balance_alerts" (
    "coopname" character varying(64) PRIMARY KEY,
    "last_level" character varying(16) NOT NULL,
    "last_notified_at" timestamp NOT NULL DEFAULT now(),
    "updated_at" timestamp NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE "billing_payment_log" ADD COLUMN IF NOT EXISTS "payment_kind" character varying(16) NULL`,
];

const DOWN: readonly string[] = [
  `ALTER TABLE "billing_payment_log" DROP COLUMN IF EXISTS "payment_kind"`,
  `DROP TABLE IF EXISTS "billing_balance_alerts"`,
];

export class CoreBillingBalanceAlerts1798196570002 implements SchemaMigration {
  name = 'CoreBillingBalanceAlerts1798196570002';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
