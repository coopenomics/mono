import type { SchemaMigration, SchemaQueryRunner } from '@coopenomics/extension-kit';

/**
 * Таблицы движка Федерации цифровых кооперативов v4.0 (задача 99D-5, ARCH §3):
 * - `intercoop_links` — форкоустойчивая проекция таблицы цепи `intercoop::links` + off-chain метаданные;
 * - `intercoop_changelog` — transactional outbox репликации каталогов и статусов;
 * - `intercoop_peer_cursors` — курсоры потребления логов прямых соседей;
 * - `intercoop_graph_state` — актуальные подписанные `LinkStateAnnouncement` узлов графа;
 * - `intercoop_holds` — активные и недавние двухфазные резервы (`initiator` / `transit` / `target`);
 * - `intercoop_ledger_entries` — построчная детализация обязательств из `action trace` (`parser2`);
 * - `intercoop_reconciliations` — расчётные периоды, Акты сверки и банковские погашения;
 * - `intercoop_manifest_cache` — локальный кэш манифестов совместимости (`ANO_SIGNED` / `PINNED_CUSTOM`).
 */
const UP: readonly string[] = [
  // 1. intercoop_links (extends ChainRecord + BaseChainRepository + ForkRegistry)
  `CREATE TABLE IF NOT EXISTS "intercoop_links" (
    "_id"                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "block_num"             INTEGER,
    "present"               BOOLEAN NOT NULL DEFAULT true,
    "status"                CHARACTER VARYING(32) NOT NULL DEFAULT 'proposed',
    "_created_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
    "_updated_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
    "link_id"               CHARACTER VARYING(24) NOT NULL,
    "coopname"              CHARACTER VARYING(13) NOT NULL,
    "edge_key"              CHARACTER VARYING(64) NOT NULL,
    "peer_chain_id"         CHARACTER VARYING(64) NOT NULL,
    "peer_account"          CHARACTER VARYING(13) NOT NULL,
    "blockchain_status"     SMALLINT NOT NULL DEFAULT 0,
    "manifest_mode"         CHARACTER VARYING(32) NOT NULL DEFAULT 'ano_signed',
    "manifest_hash"         CHARACTER VARYING(64) NOT NULL,
    "protocol_min"          INTEGER NOT NULL DEFAULT 1,
    "protocol_max"          INTEGER NOT NULL DEFAULT 1,
    "outbound_balance"      CHARACTER VARYING(64) NOT NULL DEFAULT '0.0000 RUB',
    "inbound_balance"       CHARACTER VARYING(64) NOT NULL DEFAULT '0.0000 RUB',
    "open_balance_limit"    CHARACTER VARYING(64) NOT NULL DEFAULT '0.0000 RUB',
    "decayed_clearing_vol"  BIGINT NOT NULL DEFAULT 0,
    "decay_updated_at"      TIMESTAMPTZ,
    "ledger_chain_hash"     CHARACTER VARYING(64) NOT NULL DEFAULT '0000000000000000000000000000000000000000000000000000000000000000',
    "ledger_seq"            BIGINT NOT NULL DEFAULT 0,
    "last_reconcile_hash"   CHARACTER VARYING(64) NOT NULL DEFAULT '0000000000000000000000000000000000000000000000000000000000000000',
    "last_reconcile_at"     TIMESTAMPTZ,
    "enabled_apps"          JSONB NOT NULL DEFAULT '[]'::jsonb,
    "endpoint_url"          TEXT,
    "peer_rpc_url"          TEXT,
    "degraded_reason"       CHARACTER VARYING(128),
    "peer_org_meta"         JSONB,
    "last_attested_at"      TIMESTAMPTZ,
    "unreachable_since"     TIMESTAMPTZ
  )`,
  `COMMENT ON TABLE "intercoop_links" IS 'Форкоустойчивая проекция таблицы цепи intercoop::links и off-chain атрибуты рёбер федерации'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_intercoop_links_coop_edge"
    ON "intercoop_links" ("coopname", "edge_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_links_status"
    ON "intercoop_links" ("status")`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_links_peer"
    ON "intercoop_links" ("peer_chain_id", "peer_account")`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_links_coop_link_id"
    ON "intercoop_links" ("coopname", "link_id")`,

  // 2. intercoop_changelog (Transactional Outbox + pg_notify)
  `CREATE TABLE IF NOT EXISTS "intercoop_changelog" (
    "seq"             BIGSERIAL PRIMARY KEY,
    "origin_chain_id" CHARACTER VARYING(64) NOT NULL,
    "origin_coop"     CHARACTER VARYING(13) NOT NULL,
    "origin_seq"      BIGINT NOT NULL,
    "hop_count"       INTEGER NOT NULL DEFAULT 0,
    "max_hops"        INTEGER NOT NULL DEFAULT 10,
    "app"             CHARACTER VARYING(13) NOT NULL,
    "entity_type"     CHARACTER VARYING(128) NOT NULL,
    "entity_key"      CHARACTER VARYING(256) NOT NULL,
    "op"              CHARACTER VARYING(16) NOT NULL,
    "dto_version"     CHARACTER VARYING(32) NOT NULL,
    "payload"         JSONB NOT NULL,
    "payload_hash"    CHARACTER VARYING(64) NOT NULL,
    "proof"           JSONB,
    "origin_sig"      TEXT NOT NULL,
    "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `COMMENT ON TABLE "intercoop_changelog" IS 'Transactional outbox репликации каталогов и статусов Федерации v4.0'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_intercoop_changelog_origin"
    ON "intercoop_changelog" ("origin_chain_id", "origin_coop", "origin_seq")`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_changelog_app_seq"
    ON "intercoop_changelog" ("app", "seq")`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_changelog_entity"
    ON "intercoop_changelog" ("app", "entity_type", "entity_key", "seq" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_changelog_created_at"
    ON "intercoop_changelog" ("created_at")`,

  // 3. intercoop_peer_cursors
  `CREATE TABLE IF NOT EXISTS "intercoop_peer_cursors" (
    "edge_key"     CHARACTER VARYING(64) NOT NULL,
    "app"          CHARACTER VARYING(13) NOT NULL,
    "last_seq"     BIGINT NOT NULL DEFAULT 0,
    "last_sync_at" TIMESTAMPTZ,
    "updated_at"   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "PK_intercoop_peer_cursors" PRIMARY KEY ("edge_key", "app")
  )`,
  `COMMENT ON TABLE "intercoop_peer_cursors" IS 'Курсоры потребления журналов репликации прямых соседей федерации'`,

  // 4. intercoop_graph_state
  `CREATE TABLE IF NOT EXISTS "intercoop_graph_state" (
    "node_chain_id" CHARACTER VARYING(64) NOT NULL,
    "node_account"  CHARACTER VARYING(13) NOT NULL,
    "seq"           BIGINT NOT NULL DEFAULT 0,
    "neighbors"     JSONB NOT NULL DEFAULT '[]'::jsonb,
    "signature"     TEXT NOT NULL,
    "announced_at"  TIMESTAMPTZ NOT NULL,
    "expires_at"    TIMESTAMPTZ NOT NULL,
    "updated_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "PK_intercoop_graph_state" PRIMARY KEY ("node_chain_id", "node_account")
  )`,
  `COMMENT ON TABLE "intercoop_graph_state" IS 'Подписанные объявления топологии LinkStateAnnouncement узлов графа федерации'`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_graph_state_expires"
    ON "intercoop_graph_state" ("expires_at")`,

  // 5. intercoop_holds
  `CREATE TABLE IF NOT EXISTS "intercoop_holds" (
    "hold_id"         CHARACTER VARYING(128) PRIMARY KEY,
    "role"            CHARACTER VARYING(16) NOT NULL,
    "status"          CHARACTER VARYING(32) NOT NULL,
    "app"             CHARACTER VARYING(13) NOT NULL,
    "edge_key"        CHARACTER VARYING(64),
    "resource_key"    CHARACTER VARYING(256) NOT NULL,
    "qty"             CHARACTER VARYING(64) NOT NULL,
    "route_nodes"     JSONB NOT NULL,
    "route_length"    INTEGER NOT NULL,
    "amounts_by_edge" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "fx_quotes"       JSONB NOT NULL DEFAULT '[]'::jsonb,
    "ticket_json"     JSONB,
    "proof_json"      JSONB,
    "expires_at"      TIMESTAMPTZ NOT NULL,
    "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at"      TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `COMMENT ON TABLE "intercoop_holds" IS 'Активные и недавние двухфазные каскадные резервы HoldTicket'`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_holds_status_expires"
    ON "intercoop_holds" ("status", "expires_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_holds_edge_status"
    ON "intercoop_holds" ("edge_key", "status")`,

  // 6. intercoop_ledger_entries
  `CREATE TABLE IF NOT EXISTS "intercoop_ledger_entries" (
    "edge_key"            CHARACTER VARYING(64) NOT NULL,
    "seq"                 BIGINT NOT NULL,
    "direction"           CHARACTER VARYING(16) NOT NULL,
    "app"                 CHARACTER VARYING(13) NOT NULL,
    "amount"              CHARACTER VARYING(64) NOT NULL,
    "unit"                CHARACTER VARYING(16) NOT NULL,
    "op_ref"              CHARACTER VARYING(64) NOT NULL,
    "doc_hash"            CHARACTER VARYING(64) NOT NULL,
    "ledger_chain_hash"   CHARACTER VARYING(64) NOT NULL,
    "reconcile_period_id" CHARACTER VARYING(64),
    "block_num"           INTEGER,
    "trx_id"              CHARACTER VARYING(64),
    "created_at"          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT "PK_intercoop_ledger_entries" PRIMARY KEY ("edge_key", "seq")
  )`,
  `COMMENT ON TABLE "intercoop_ledger_entries" IS 'Построчная детализация обязательств ребра из action trace (parser2)'`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_ledger_entries_period"
    ON "intercoop_ledger_entries" ("edge_key", "reconcile_period_id", "app")`,

  // 7. intercoop_reconciliations
  `CREATE TABLE IF NOT EXISTS "intercoop_reconciliations" (
    "id"                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    "edge_key"             CHARACTER VARYING(64) NOT NULL,
    "period_id"            CHARACTER VARYING(64) NOT NULL,
    "status"               CHARACTER VARYING(32) NOT NULL,
    "from_seq"             BIGINT NOT NULL DEFAULT 0,
    "to_seq"               BIGINT NOT NULL DEFAULT 0,
    "expected_ledger_hash" CHARACTER VARYING(64) NOT NULL,
    "reconcile_act_hash"   CHARACTER VARYING(64),
    "outbound_total"       CHARACTER VARYING(64) NOT NULL DEFAULT '0.0000',
    "inbound_total"        CHARACTER VARYING(64) NOT NULL DEFAULT '0.0000',
    "net_amount"           CHARACTER VARYING(64) NOT NULL DEFAULT '0.0000',
    "unit"                 CHARACTER VARYING(16) NOT NULL,
    "settlement_reference" CHARACTER VARYING(256),
    "settled_at"           TIMESTAMPTZ,
    "created_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
    "updated_at"           TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `COMMENT ON TABLE "intercoop_reconciliations" IS 'Расчётные периоды, двусторонние Акты сверки и отметки банковских погашений'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_intercoop_reconciliations_edge_period"
    ON "intercoop_reconciliations" ("edge_key", "period_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_reconciliations_edge_status"
    ON "intercoop_reconciliations" ("edge_key", "status")`,

  // 8. intercoop_manifest_cache
  `CREATE TABLE IF NOT EXISTS "intercoop_manifest_cache" (
    "manifest_hash"     CHARACTER VARYING(64) PRIMARY KEY,
    "mode"              CHARACTER VARYING(32) NOT NULL,
    "version"           INTEGER NOT NULL,
    "payload_json"      JSONB NOT NULL,
    "signature"         TEXT,
    "signer_public_key" CHARACTER VARYING(128),
    "source_url"        TEXT,
    "fetched_at"        TIMESTAMPTZ NOT NULL DEFAULT now(),
    "expires_at"        TIMESTAMPTZ NOT NULL
  )`,
  `COMMENT ON TABLE "intercoop_manifest_cache" IS 'Локальный кэш подписанного манифеста совместимости АНО и парно закреплённых манифестов'`,
  `CREATE INDEX IF NOT EXISTS "idx_intercoop_manifest_cache_mode_ver"
    ON "intercoop_manifest_cache" ("mode", "version" DESC)`,
];

const DOWN: readonly string[] = [
  `DROP TABLE IF EXISTS "intercoop_manifest_cache"`,
  `DROP TABLE IF EXISTS "intercoop_reconciliations"`,
  `DROP TABLE IF EXISTS "intercoop_ledger_entries"`,
  `DROP TABLE IF EXISTS "intercoop_holds"`,
  `DROP TABLE IF EXISTS "intercoop_graph_state"`,
  `DROP TABLE IF EXISTS "intercoop_peer_cursors"`,
  `DROP TABLE IF EXISTS "intercoop_changelog"`,
  `DROP TABLE IF EXISTS "intercoop_links"`,
];

export class CoreCreateIntercoopTables1798700000000 implements SchemaMigration {
  name = 'CoreCreateIntercoopTables1798700000000';

  public async up(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of UP) await queryRunner.query(sql);
  }

  public async down(queryRunner: SchemaQueryRunner): Promise<void> {
    for (const sql of DOWN) await queryRunner.query(sql);
  }
}
