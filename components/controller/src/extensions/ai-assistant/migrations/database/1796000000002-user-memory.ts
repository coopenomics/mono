import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

const UP: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "ai_user_memory" (
    "id" uuid NOT NULL DEFAULT gen_random_uuid(),
    "username" character varying(64) NOT NULL,
    "fact" character varying(500) NOT NULL,
    "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT "PK_ai_user_memory" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "IDX_ai_user_memory_username" ON "ai_user_memory" ("username", "updated_at" DESC)`,
];

const DOWN: readonly string[] = [`DROP TABLE IF EXISTS "ai_user_memory"`];

export class AiAssistantUserMemory1796000000002 implements SchemaMigration {
  name = 'AiAssistantUserMemory1796000000002';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
