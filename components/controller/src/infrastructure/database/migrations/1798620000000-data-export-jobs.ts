import type { SchemaMigration as MigrationInterface, SchemaQueryRunner as QueryRunner } from '@coopenomics/extension-kit';

/**
 * Таблица фоновых заданий экспорта реестров и подписанных документов кооператива (FF5-6).
 *
 * Хранит параметры выгрузки, ход подготовки, метаданные итогового ZIP-архива
 * (размер, SHA-256, сводка), срок временного хранения (24 часа) и счётчик скачиваний.
 */
export class CoreDataExportJobs1798620000000 implements MigrationInterface {
  name = 'CoreDataExportJobs1798620000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "data_export_jobs" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "coopname" character varying(64) NOT NULL,
        "created_by_username" character varying(64) NOT NULL,
        "created_by_user_id" character varying(64) NOT NULL,
        "sections" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "table_format" character varying(16) NOT NULL,
        "include_document_files" boolean NOT NULL DEFAULT true,
        "include_attachments" boolean NOT NULL DEFAULT true,
        "date_from" TIMESTAMP WITH TIME ZONE,
        "date_to" TIMESTAMP WITH TIME ZONE,
        "verification_method" character varying(16) NOT NULL,
        "status" character varying(16) NOT NULL,
        "progress_percent" integer NOT NULL DEFAULT 0,
        "progress_message" text,
        "file_name" character varying(255),
        "file_rel_path" character varying(512),
        "mime_type" character varying(128),
        "size_bytes" bigint,
        "checksum_sha256" character varying(64),
        "summary" jsonb,
        "error_code" character varying(64),
        "error_message" text,
        "download_count" integer NOT NULL DEFAULT 0,
        "last_downloaded_at" TIMESTAMP WITH TIME ZONE,
        "started_at" TIMESTAMP WITH TIME ZONE,
        "completed_at" TIMESTAMP WITH TIME ZONE,
        "expires_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_data_export_jobs" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      'CREATE INDEX "IDX_data_export_jobs_coop_created" ON "data_export_jobs" ("coopname", "created_at" DESC)'
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_data_export_jobs_status_created" ON "data_export_jobs" ("status", "created_at" ASC)'
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_data_export_jobs_status_expires" ON "data_export_jobs" ("status", "expires_at")'
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "IDX_data_export_jobs_status_expires"');
    await queryRunner.query('DROP INDEX "IDX_data_export_jobs_status_created"');
    await queryRunner.query('DROP INDEX "IDX_data_export_jobs_coop_created"');
    await queryRunner.query('DROP TABLE "data_export_jobs"');
  }
}
