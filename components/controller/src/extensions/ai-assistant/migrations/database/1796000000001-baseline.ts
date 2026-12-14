import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

const UP: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "ai_sessions" (
    "id" uuid NOT NULL DEFAULT gen_random_uuid(),
    "username" character varying(64) NOT NULL,
    "title" character varying(255) NOT NULL DEFAULT 'Новый диалог',
    "summary" text,
    "summary_upto_message_id" uuid,
    "context_type" character varying(32) NOT NULL DEFAULT 'global',
    "context_id" character varying(128),
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT "PK_ai_sessions" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "IDX_ai_sessions_username_updated" ON "ai_sessions" ("username", "updated_at" DESC)`,

  `CREATE TABLE IF NOT EXISTS "ai_messages" (
    "id" uuid NOT NULL DEFAULT gen_random_uuid(),
    "session_id" uuid NOT NULL,
    "role" character varying(16) NOT NULL,
    "content" text NOT NULL DEFAULT '',
    "tool_calls_json" jsonb,
    "pending_action_json" jsonb,
    "input_tokens" integer NOT NULL DEFAULT 0,
    "output_tokens" integer NOT NULL DEFAULT 0,
    "audio_seconds" double precision NOT NULL DEFAULT 0,
    "cost_rub" double precision NOT NULL DEFAULT 0,
    "model" character varying(128),
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT "PK_ai_messages" PRIMARY KEY ("id"),
    CONSTRAINT "FK_ai_messages_session" FOREIGN KEY ("session_id") REFERENCES "ai_sessions"("id") ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "IDX_ai_messages_session_created" ON "ai_messages" ("session_id", "created_at" ASC)`,

  `CREATE TABLE IF NOT EXISTS "ai_usage_log" (
    "id" BIGSERIAL NOT NULL,
    "date" date NOT NULL DEFAULT CURRENT_DATE,
    "year_month" character varying(7) NOT NULL,
    "username" character varying(64) NOT NULL,
    "role_group" character varying(32) NOT NULL,
    "model" character varying(128) NOT NULL,
    "input_tokens" integer NOT NULL DEFAULT 0,
    "output_tokens" integer NOT NULL DEFAULT 0,
    "audio_seconds" double precision NOT NULL DEFAULT 0,
    "cost_rub" double precision NOT NULL DEFAULT 0,
    "requests_count" integer NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT "PK_ai_usage_log" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "IDX_ai_usage_log_month_group" ON "ai_usage_log" ("year_month", "role_group")`,
  `CREATE INDEX IF NOT EXISTS "IDX_ai_usage_log_user_date" ON "ai_usage_log" ("username", "date")`,
  `CREATE INDEX IF NOT EXISTS idx_ai_usage_user_month ON ai_usage_log (username, year_month)`,
  `CREATE INDEX IF NOT EXISTS "IDX_ai_usage_log_created" ON "ai_usage_log" ("created_at" DESC)`,
];

const DOWN: readonly string[] = [
  `DROP TABLE IF EXISTS "ai_usage_log"`,
  `DROP TABLE IF EXISTS "ai_messages"`,
  `DROP TABLE IF EXISTS "ai_sessions"`,
];

export class AiAssistantBaseline1796000000001 implements SchemaMigration {
  name = 'AiAssistantBaseline1796000000001';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
