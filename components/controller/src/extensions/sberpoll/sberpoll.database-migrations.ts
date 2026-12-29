import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

const UP: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "sberpoll_credentials" (
    "id" uuid NOT NULL DEFAULT gen_random_uuid(),
    "coopname" text NOT NULL,
    "sber_env" text NOT NULL DEFAULT 'sandbox',
    "sber_account_number" text NOT NULL DEFAULT '',
    "sber_client_id_enc" text,
    "sber_client_secret_enc" text,
    "sber_client_secret_rotated_at" TIMESTAMP WITH TIME ZONE,
    "sber_p12_enc" text,
    "sber_p12_passphrase_enc" text,
    "sber_p12_expires_at" TIMESTAMP WITH TIME ZONE,
    "sber_p12_subject_cn" text,
    "sber_p12_sha256" text,
    "sber_access_token_enc" text,
    "sber_access_token_expires_at" TIMESTAMP WITH TIME ZONE,
    "sber_refresh_token_enc" text,
    "sber_refresh_token_expires_at" TIMESTAMP WITH TIME ZONE,
    "sber_has_excessive_scopes" boolean NOT NULL DEFAULT false,
    "poll_interval_minutes" integer NOT NULL DEFAULT 5,
    "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT "PK_sberpoll_credentials" PRIMARY KEY ("id"),
    CONSTRAINT "UQ_sberpoll_credentials_coopname" UNIQUE ("coopname")
  )`,

  `CREATE TABLE IF NOT EXISTS "sberpoll_sync_state" (
    "account_number" text NOT NULL,
    "last_modify_date" text,
    "last_full_reconcile_date" text,
    "last_success_at" TIMESTAMP WITH TIME ZONE,
    "last_error_code" text,
    "last_error_at" TIMESTAMP WITH TIME ZONE,
    "consecutive_failures" integer NOT NULL DEFAULT 0,
    CONSTRAINT "PK_sberpoll_sync_state" PRIMARY KEY ("account_number")
  )`,

  `CREATE TABLE IF NOT EXISTS "sberpoll_unmatched_transactions" (
    "id" uuid NOT NULL DEFAULT gen_random_uuid(),
    "operation_id" text NOT NULL,
    "account_number" text NOT NULL,
    "transaction_date" TIMESTAMP WITH TIME ZONE NOT NULL,
    "amount" numeric(18,2) NOT NULL,
    "currency" text NOT NULL DEFAULT 'RUB',
    "payer_inn" text,
    "payer_name" text,
    "payment_purpose" text NOT NULL DEFAULT '',
    "extracted_marker" text,
    "reason_code" text NOT NULL,
    "candidate_payment_id" text,
    "status" text NOT NULL DEFAULT 'OPEN',
    "resolved_by" text,
    "resolved_at" TIMESTAMP WITH TIME ZONE,
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT "PK_sberpoll_unmatched_transactions" PRIMARY KEY ("id"),
    CONSTRAINT "UQ_sberpoll_unmatched_operation_id" UNIQUE ("operation_id")
  )`,

  `CREATE INDEX IF NOT EXISTS "IDX_sberpoll_unmatched_status_created" ON "sberpoll_unmatched_transactions" ("status", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "IDX_sberpoll_unmatched_payer_inn" ON "sberpoll_unmatched_transactions" ("payer_inn")`,
];

const DOWN: readonly string[] = [
  `DROP TABLE IF EXISTS "sberpoll_unmatched_transactions"`,
  `DROP TABLE IF EXISTS "sberpoll_sync_state"`,
  `DROP TABLE IF EXISTS "sberpoll_credentials"`,
];

export class SberpollBaseline1797000000001 implements SchemaMigration {
  name = 'SberpollBaseline1797000000001';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}

export const sberpollDatabaseMigrations = [SberpollBaseline1797000000001];
