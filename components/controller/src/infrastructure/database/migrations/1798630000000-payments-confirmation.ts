import type { SchemaMigration as MigrationInterface, SchemaQueryRunner as QueryRunner } from '@coopenomics/extension-kit';

/**
 * Универсальная ссылка на внешнее подтверждение платежа приложением каталога
 * (13F-3): позволяет перейти из реестра платежей кассира в конкретную
 * банковскую или платёжную операцию приложения без зависимости ядра от него.
 */
export class CorePaymentsConfirmation1798630000000 implements MigrationInterface {
  name = 'CorePaymentsConfirmation1798630000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "confirmation" jsonb');
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "payments" DROP COLUMN IF EXISTS "confirmation"');
  }
}
