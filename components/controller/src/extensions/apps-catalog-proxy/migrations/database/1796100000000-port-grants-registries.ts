import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Объявления приложения в реестрах ядра (03.12.2026, 487-46).
 *
 * Расширение в монолите кладёт шаги подключения совета, документы, оферту и
 * программу во вступлении в реестры ядра при запуске. Приложение в своём
 * контейнере объявляет то же в манифесте; ядро держит объявление в заявке
 * пакета и раскладывает по реестрам при каждом своём запуске — реестры живут
 * в памяти ядра.
 */
const UP: readonly string[] = ['ALTER TABLE "apps_port_grants" ADD COLUMN IF NOT EXISTS "registries" jsonb'];

const DOWN: readonly string[] = ['ALTER TABLE "apps_port_grants" DROP COLUMN IF EXISTS "registries"'];

export class AppsCatalogProxyPortGrantsRegistries1796100000000 implements SchemaMigration {
  name = 'AppsCatalogProxyPortGrantsRegistries1796100000000';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
