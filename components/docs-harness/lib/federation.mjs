// Общие помощники визуальных сценариев приложения «Федерация»
// (scenarios/federation/*.mjs).
//
// Стенд ui-docs.yaml поднимает один кооператив (voskhod), поэтому:
// - установка приложения «Федерация» и мастер подключения по домену работают
//   на живом контроллере без подмен;
// - для кадров наполненной карты графа, реестра связей, панели управления и
//   клиринга с расшифровкой и Актами сверки в тестовую PostgreSQL стенда
//   добавляются демонстрационные записи (как в scenarios/chairman/sberpoll.mjs).

import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { env } from './harness.mjs';
import { harnessPorts } from './fixtures.mjs';
import { TOKENS_FILE } from './tokens.mjs';

export const FED = (p) => `${env.APP_PREFIX}/${env.COOPNAME}/federation/${p}`;
export const APPS = (p) => `${env.APP_PREFIX}/${env.COOPNAME}/apps/${p}`;

export function makeChairmanGql() {
  const tokens = JSON.parse(fs.readFileSync(TOKENS_FILE, 'utf8'));
  const token = tokens.ant?.access;
  if (!token) throw new Error('нет access-токена председателя в state/tokens.json');
  const url = `http://127.0.0.1:${harnessPorts().controller}/v1/graphql`;
  return async (query, variables) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ query, variables }),
    });
    const payload = await res.json();
    if (payload.errors?.length) {
      throw new Error(payload.errors.map((e) => e.message).join('; '));
    }
    return payload.data;
  };
}

/** Идемпотентно устанавливает и включает встроенное приложение `federation`. */
export async function ensureFederationEnabled() {
  const gql = makeChairmanGql();
  const EXT_FIELDS = 'name is_installed enabled is_available config';
  const { getExtensions } = await gql(
    `query($d: GetExtensionsInput!){ getExtensions(data: $d){ ${EXT_FIELDS} } }`,
    { d: { name: 'federation' } },
  );
  const ext = getExtensions?.find((e) => e.name === 'federation');
  if (!ext) throw new Error('встроенное приложение federation не найдено в реестре');
  if (!ext.is_installed) {
    await gql(
      `mutation($d: ExtensionInput!){ installExtension(data: $d){ ${EXT_FIELDS} } }`,
      { d: { name: 'federation', enabled: true, config: ext.config ?? {} } },
    );
  } else if (!ext.enabled) {
    await gql(
      `mutation($d: ExtensionInput!){ updateExtension(data: $d){ ${EXT_FIELDS} } }`,
      { d: { name: 'federation', enabled: true, config: ext.config ?? {} } },
    );
  }
}

export function edgeKeyOf(chainId, account) {
  return crypto
    .createHash('sha256')
    .update(`${chainId.toLowerCase()}:${account.toLowerCase()}`)
    .digest('hex');
}

function runPsql(sql) {
  const container = process.env.APP_DB_CONTAINER || 'blackbox-postgres-1';
  const dbName = env.COOPNAME || 'voskhod';
  const r = spawnSync(
    'docker',
    ['exec', container, 'psql', '-U', 'postgres', '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { encoding: 'utf8' },
  );
  if (r.status !== 0) {
    throw new Error(`не удалось подготовить тестовые данные федерации: ${r.stderr || r.stdout}`);
  }
}

/** Очищает демонстрационные записи федерации перед сценарием чистого экрана. */
export function resetFederationDemoData() {
  const coop = env.COOPNAME || 'voskhod';
  const chainMain = '1111111111111111111111111111111111111111111111111111111111111111';
  const chainSib = '2222222222222222222222222222222222222222222222222222222222222222';
  const demoEdges = [
    edgeKeyOf(chainMain, 'rassvet'),
    edgeKeyOf(chainSib, 'soyuz'),
    edgeKeyOf(chainMain, 'uralcoop'),
  ];
  const edgeList = demoEdges.map((edge) => `'${edge}'`).join(', ');
  runPsql(`
    DELETE FROM intercoop_reconciliations WHERE edge_key IN (${edgeList});
    DELETE FROM intercoop_ledger_entries WHERE edge_key IN (${edgeList});
    DELETE FROM intercoop_holds WHERE edge_key IN (${edgeList});
    DELETE FROM intercoop_peer_cursors WHERE edge_key IN (${edgeList});
    DELETE FROM intercoop_graph_state
      WHERE (node_chain_id = '${chainMain}' AND node_account IN ('rassvet', 'uralcoop'))
         OR (node_chain_id = '${chainSib}' AND node_account IN ('soyuz', 'sibcoop'));
    DELETE FROM intercoop_links WHERE coopname = '${coop}' AND edge_key IN (${edgeList});
  `);
}

/**
 * Идемпотентно создаёт демонстрационный граф федерации (3 прямых соседа + 1 транзитный),
 * записи книги обязательств и два расчётных периода для визуальной документации.
 */
export function seedFederationDemoData() {
  const coop = env.COOPNAME || 'voskhod';
  const chainMain = '1111111111111111111111111111111111111111111111111111111111111111';
  const chainSib = '2222222222222222222222222222222222222222222222222222222222222222';
  const manifestHash = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const edgeRassvet = edgeKeyOf(chainMain, 'rassvet');
  const edgeSoyuz = edgeKeyOf(chainSib, 'soyuz');
  const edgeUral = edgeKeyOf(chainMain, 'uralcoop');
  const hash1 = '1010101010101010101010101010101010101010101010101010101010101010';
  const hash2 = '2020202020202020202020202020202020202020202020202020202020202020';
  const hash3 = '3030303030303030303030303030303030303030303030303030303030303030';
  const actHash = '4040404040404040404040404040404040404040404040404040404040404040';

  runPsql(`
    INSERT INTO intercoop_links (
      block_num, present, status, link_id, coopname, edge_key, peer_chain_id, peer_account,
      blockchain_status, manifest_mode, manifest_hash, protocol_min, protocol_max,
      outbound_balance, inbound_balance, open_balance_limit, decayed_clearing_vol,
      decay_updated_at, ledger_chain_hash, ledger_seq, last_reconcile_hash, last_reconcile_at,
      enabled_apps, endpoint_url, peer_rpc_url, degraded_reason, peer_org_meta, last_attested_at
    ) VALUES
      (
        1001, true, 'active', '100001', '${coop}', '${edgeRassvet}', '${chainMain}', 'rassvet',
        1, 'ano_signed', '${manifestHash}', 1, 1,
        '42500.0000 RUB', '31000.0000 RUB', '150000.0000 RUB', 1850000000,
        NULL, '${hash3}', 3, '${actHash}', '2026-12-21 10:00:00+00',
        '["marketplace"]'::jsonb, 'https://rassvet.coop.example', 'https://rpc.rassvet.coop.example',
        NULL,
        '{"short_name":"ПК «Рассвет»","full_name":"Потребительский кооператив «Рассвет»","country":"RU","inn":"7701234567","ogrn":"1157700001234"}'::jsonb,
        '2026-12-31 09:20:00+00'
      ),
      (
        1002, true, 'active', '100002', '${coop}', '${edgeSoyuz}', '${chainSib}', 'soyuz',
        1, 'ano_signed', '${manifestHash}', 1, 1,
        '12000.0000 RUB', '18500.0000 RUB', '100000.0000 RUB', 940000000,
        NULL, '${hash2}', 2, '${actHash}', '2026-12-16 10:00:00+00',
        '["marketplace","edubridge"]'::jsonb, 'https://soyuz.coop.example', 'https://rpc.soyuz.coop.example',
        NULL,
        '{"short_name":"ПК «Союз»","full_name":"Потребительский кооператив «Союз»","country":"RU","inn":"5402345678","ogrn":"1185400005678"}'::jsonb,
        '2026-12-31 09:25:00+00'
      ),
      (
        1003, true, 'paused', '100003', '${coop}', '${edgeUral}', '${chainMain}', 'uralcoop',
        3, 'pinned_custom', '${manifestHash}', 1, 1,
        '0.0000 RUB', '0.0000 RUB', '0.0000 RUB', 240000000,
        NULL, '${hash1}', 1, '${actHash}', '2026-12-10 10:00:00+00',
        '[]'::jsonb, 'https://ural.coop.example', 'https://rpc.ural.coop.example',
        NULL,
        '{"short_name":"ПК «Урал»","full_name":"Потребительский кооператив «Урал»","country":"RU","inn":"6603456789","ogrn":"1196600009012"}'::jsonb,
        '2026-12-30 09:30:00+00'
      )
    ON CONFLICT (coopname, edge_key) DO UPDATE SET
      status = EXCLUDED.status,
      manifest_mode = EXCLUDED.manifest_mode,
      manifest_hash = EXCLUDED.manifest_hash,
      protocol_min = EXCLUDED.protocol_min,
      protocol_max = EXCLUDED.protocol_max,
      outbound_balance = EXCLUDED.outbound_balance,
      inbound_balance = EXCLUDED.inbound_balance,
      open_balance_limit = EXCLUDED.open_balance_limit,
      decayed_clearing_vol = EXCLUDED.decayed_clearing_vol,
      decay_updated_at = EXCLUDED.decay_updated_at,
      ledger_chain_hash = EXCLUDED.ledger_chain_hash,
      ledger_seq = EXCLUDED.ledger_seq,
      last_reconcile_hash = EXCLUDED.last_reconcile_hash,
      last_reconcile_at = EXCLUDED.last_reconcile_at,
      enabled_apps = EXCLUDED.enabled_apps,
      endpoint_url = EXCLUDED.endpoint_url,
      peer_rpc_url = EXCLUDED.peer_rpc_url,
      degraded_reason = EXCLUDED.degraded_reason,
      peer_org_meta = EXCLUDED.peer_org_meta,
      last_attested_at = EXCLUDED.last_attested_at;

    INSERT INTO intercoop_graph_state (
      node_chain_id, node_account, seq, neighbors, signature, announced_at, expires_at
    ) VALUES
      (
        '${chainMain}', 'rassvet', 12,
        '[{"peer":"sibcoop","peer_chain_id":"${chainSib}","status":"active","apps":["marketplace"]}]'::jsonb,
        'SIG_K1_demo_rassvet', now() - interval '5 minutes', now() + interval '24 hours'
      ),
      (
        '${chainSib}', 'soyuz', 9,
        '[{"peer":"sibcoop","peer_chain_id":"${chainSib}","status":"active","apps":["marketplace"]}]'::jsonb,
        'SIG_K1_demo_soyuz', now() - interval '5 minutes', now() + interval '24 hours'
      )
    ON CONFLICT (node_chain_id, node_account) DO UPDATE SET
      neighbors = EXCLUDED.neighbors,
      expires_at = EXCLUDED.expires_at;

    INSERT INTO intercoop_ledger_entries (
      edge_key, seq, direction, app, amount, unit, op_ref, doc_hash,
      ledger_chain_hash, reconcile_period_id, block_num, trx_id, created_at
    ) VALUES
      (
        '${edgeRassvet}', 1, 'outbound', 'marketplace', '25000.0000', 'RUB',
        'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1',
        'd1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1',
        '${hash1}', '2026-11', 1101,
        'f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1',
        '2026-11-28 10:15:00+00'
      ),
      (
        '${edgeRassvet}', 2, 'inbound', 'marketplace', '31000.0000', 'RUB',
        'b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2',
        'd2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2',
        '${hash2}', NULL, 1205,
        'f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2f2',
        '2026-12-15 09:30:00+00'
      ),
      (
        '${edgeRassvet}', 3, 'outbound', 'marketplace', '17500.0000', 'RUB',
        'c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3',
        'd3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3',
        '${hash3}', NULL, 1244,
        'f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3f3',
        '2026-12-29 14:20:00+00'
      )
    ON CONFLICT (edge_key, seq) DO UPDATE SET
      direction = EXCLUDED.direction,
      app = EXCLUDED.app,
      amount = EXCLUDED.amount,
      unit = EXCLUDED.unit,
      op_ref = EXCLUDED.op_ref,
      doc_hash = EXCLUDED.doc_hash,
      ledger_chain_hash = EXCLUDED.ledger_chain_hash,
      reconcile_period_id = EXCLUDED.reconcile_period_id,
      block_num = EXCLUDED.block_num,
      trx_id = EXCLUDED.trx_id,
      created_at = EXCLUDED.created_at;

    INSERT INTO intercoop_reconciliations (
      edge_key, period_id, status, from_seq, to_seq, expected_ledger_hash,
      reconcile_act_hash, outbound_total, inbound_total, net_amount, unit,
      settlement_reference, settled_at, created_at, updated_at
    ) VALUES
      (
        '${edgeRassvet}', '2026-11', 'settled', 1, 1, '${hash1}',
        '${actHash}', '25000.0000', '19000.0000', '6000.0000', 'RUB',
        'ПП № 142 от 30.11.2026', '2026-12-02 10:00:00+00',
        '2026-12-01 10:00:00+00', '2026-12-02 10:00:00+00'
      ),
      (
        '${edgeRassvet}', '2026-12', 'reconciled', 2, 3, '${hash3}',
        '${actHash}', '17500.0000', '31000.0000', '13500.0000', 'RUB',
        NULL, NULL, '2026-12-31 10:00:00+00', '2026-12-31 10:00:00+00'
      )
    ON CONFLICT (edge_key, period_id) DO UPDATE SET
      status = EXCLUDED.status,
      from_seq = EXCLUDED.from_seq,
      to_seq = EXCLUDED.to_seq,
      expected_ledger_hash = EXCLUDED.expected_ledger_hash,
      reconcile_act_hash = EXCLUDED.reconcile_act_hash,
      outbound_total = EXCLUDED.outbound_total,
      inbound_total = EXCLUDED.inbound_total,
      net_amount = EXCLUDED.net_amount,
      unit = EXCLUDED.unit,
      settlement_reference = EXCLUDED.settlement_reference,
      settled_at = EXCLUDED.settled_at,
      created_at = EXCLUDED.created_at,
      updated_at = EXCLUDED.updated_at;
  `);

  return { edgeRassvet, edgeSoyuz, edgeUral };
}
