import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Прежняя заявка приложения на время обновления (05.12.2026, 487-54).
 *
 * При обновлении ядро выпускает новой версии новый ключ портов. Прежний ключ стирался
 * сразу, и работающая версия получала отказ на каждом порту, если новая не
 * встала. Теперь прежние ключ, порты, действия цепи и реестры живут рядом
 * с новыми, пока оркестратор не подтвердит новую версию либо не вернёт прежнюю.
 */
const UP: readonly string[] = [
  'ALTER TABLE "apps_port_grants" ADD COLUMN IF NOT EXISTS "previous_token_hash" character varying(64)',
  'ALTER TABLE "apps_port_grants" ADD COLUMN IF NOT EXISTS "previous" jsonb',
  'CREATE UNIQUE INDEX IF NOT EXISTS "UQ_apps_port_grants_previous_token_hash" ON "apps_port_grants" ("previous_token_hash")',
];

const DOWN: readonly string[] = [
  'DROP INDEX IF EXISTS "UQ_apps_port_grants_previous_token_hash"',
  'ALTER TABLE "apps_port_grants" DROP COLUMN IF EXISTS "previous"',
  'ALTER TABLE "apps_port_grants" DROP COLUMN IF EXISTS "previous_token_hash"',
];

export class AppsCatalogProxyPortGrantsPrevious1796485250534 implements SchemaMigration {
  name = 'AppsCatalogProxyPortGrantsPrevious1796485250534';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
