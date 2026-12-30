import type { SchemaMigration as MigrationInterface, SchemaQueryRunner as QueryRunner } from '@coopenomics/extension-kit';

/**
 * Назначения ролей с областью роли (решение владельца 30.12.2026): общая роль
 * платформы хранится без приложения (`extension_name IS NULL`), собственная
 * роль приложения — со своим приложением. Одинаковый ключ роли у разных
 * приложений больше не смешивает назначения.
 */
export class CoreRoleAssignmentsScope1798610000000 implements MigrationInterface {
  name = 'CoreRoleAssignmentsScope1798610000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "UQ_role_assignments_active"');
    await queryRunner.query('ALTER TABLE "role_assignments" ALTER COLUMN "extension_name" DROP NOT NULL');
    await queryRunner.query(
      `UPDATE "role_assignments" SET "extension_name" = NULL WHERE "role" IN ('cashier', 'accountant', 'auditor')`
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "UQ_role_assignments_platform_active" ON "role_assignments" ("coopname", "username", "role") WHERE "revoked_at" IS NULL AND "extension_name" IS NULL'
    );
    await queryRunner.query(
      'CREATE UNIQUE INDEX "UQ_role_assignments_app_active" ON "role_assignments" ("coopname", "username", "extension_name", "role") WHERE "revoked_at" IS NULL AND "extension_name" IS NOT NULL'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "UQ_role_assignments_platform_active"');
    await queryRunner.query('DROP INDEX "UQ_role_assignments_app_active"');
    await queryRunner.query(
      `UPDATE "role_assignments" SET "extension_name" = CASE "role" WHEN 'cashier' THEN 'cashier' WHEN 'auditor' THEN 'soviet' WHEN 'accountant' THEN 'reports' ELSE 'core' END WHERE "extension_name" IS NULL`
    );
    await queryRunner.query('ALTER TABLE "role_assignments" ALTER COLUMN "extension_name" SET NOT NULL');
    await queryRunner.query(
      'CREATE UNIQUE INDEX "UQ_role_assignments_active" ON "role_assignments" ("coopname", "username", "role") WHERE "revoked_at" IS NULL'
    );
  }
}
