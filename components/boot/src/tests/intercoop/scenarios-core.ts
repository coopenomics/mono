/**
 * Сценарии 1–5 сквозной верификации Федерации v4.0 на стенде `three-coop` (99D-11):
 *  1. Взаимное членство (в одной и разных подсетях), аттестация ANO_SIGNED / PINNED_CUSTOM,
 *     Уровень 2, авто-degraded при подмене хэша и автовозврат active, auth replay/401, /metrics (NFR20).
 *  2. Равная репликация в графе с замкнутым циклом (0 петель), замер латентности (NFR1) и фильтр FR18.
 *  3. Сквозная 3-узловая операция A → C → B (HoldTicket, Statement 1110, SOVIET_ROBOT_PORT, sendCommand, NFR2).
 *  4. Конкурентная гонка ≥ 20 параллельных Reserve на остаток 1 (0 двойных заказов, < 200 мс, NFR2, NFR6).
 *  5. Аварийный INTERCOOP_HOLD_EXPIRED после локальной фиксации → компенсация вперёд (NFR6).
 */
import axios from 'axios'
import { expect } from 'vitest'
import {
  buildSignedManifest,
  canonicalJcs,
  percentile,
  sha256Hex,
  waitUntil,
  type ThreeCoopEnv,
} from './three-coop-client'

export interface ThreeCoopRunContext {
  edgeAtoC: string
  edgeCtoA: string
  edgeCtoB: string
  edgeBtoC: string
  edgeAtoB: string
  edgeBtoA: string
  offerAtoB: string
  offerBtoA: string
  pinnedManifestHash: string
  statement1110Hash: string
}

async function seedPinnedManifestInPg(
  env: ThreeCoopEnv,
  coop: 'coopa' | 'coopb',
  manifest: Record<string, unknown>,
  hash: string,
) {
  await env.queryPg(
    coop,
    `INSERT INTO intercoop_manifest_cache (
       manifest_hash, mode, version, payload_json, signature, signer_public_key, source_url, fetched_at, expires_at
     ) VALUES ($1, 'pinned_custom', 1, $2::jsonb, NULL, NULL, 'pinned://three-coop', NOW(), NOW() + INTERVAL '24 hours')
     ON CONFLICT (manifest_hash) DO UPDATE SET payload_json = EXCLUDED.payload_json, expires_at = EXCLUDED.expires_at`,
    [hash, JSON.stringify(manifest)],
  )
}

async function verifyAuthGuardsAndMetrics(env: ThreeCoopEnv): Promise<void> {
  const a = env.coop('coopa')
  const manifestRes = await axios.get(`http://127.0.0.1:${a.apiPort}/intercoop/manifest`)
  expect(manifestRes.status).toBe(200)
  expect(manifestRes.data.manifest_hash).toBe(env.state.manifest_hash)

  // NFR9: неверная подпись, просроченный timestamp и replay-атака отклоняются 401
  const badSig = await env.signedIntercoopRequest({
    fromCoop: 'coopa',
    toCoop: 'coopc',
    method: 'GET',
    pathWithQuery: '/intercoop/changes?since=0&limit=1',
    signatureOverride: 'SIG_K1_K5invalidSignatureValue000000000000000000000000000000000000000',
  })
  expect(badSig.status).toBe(401)

  const staleTs = await env.signedIntercoopRequest({
    fromCoop: 'coopa',
    toCoop: 'coopc',
    method: 'GET',
    pathWithQuery: '/intercoop/changes?since=0&limit=1',
    timestampOverride: new Date(Date.now() - 600_000).toISOString(),
  })
  expect(staleTs.status).toBe(401)

  const replayTs = new Date().toISOString()
  const firstReq = await env.signedIntercoopRequest({
    fromCoop: 'coopa',
    toCoop: 'coopc',
    method: 'GET',
    pathWithQuery: '/intercoop/changes?since=0&limit=1',
    timestampOverride: replayTs,
  })
  expect(firstReq.status).toBe(200)
  const replayReq = await env.signedIntercoopRequest({
    fromCoop: 'coopa',
    toCoop: 'coopc',
    method: 'GET',
    pathWithQuery: '/intercoop/changes?since=0&limit=1',
    timestampOverride: replayTs,
  })
  expect(replayReq.status).toBe(401)

  // NFR20: проверка наличия 7 Prometheus-метрик intercoop_* на /metrics
  const metricsRes = await axios.get(`http://127.0.0.1:${a.apiPort}/metrics`)
  expect(metricsRes.status).toBe(200)
  const metricsText = String(metricsRes.data)
  for (const metricName of [
    'intercoop_lag_seconds',
    'intercoop_log_size',
    'intercoop_link_state',
    'intercoop_holds_total',
    'intercoop_verify_failed_total',
    'intercoop_edge_balance',
    'intercoop_clearing_weight',
  ]) {
    expect(metricsText).toContain(metricName)
  }
}

async function verifyAutoDegradedAndRecovery(env: ThreeCoopEnv, edgeAtoC: string): Promise<void> {
  const tamperedHashes = {
    ...env.state.core_contract_hashes,
    intercoop: ['deadbeef'.repeat(8)],
  }
  await env.putManifest(buildSignedManifest(tamperedHashes, env.state.ano_wif, 2))
  await env.gql('coopa', 'mutation($d:FederationEdgeKeyInput!){ federationRecheckAttestation(data:$d){ edgeKey status message } }', {
    d: { edgeKey: edgeAtoC },
  })
  await waitUntil('coopa→coopc degraded after hash tamper', async () => {
    const r = await env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ status degradedReason } }', {
      d: { edgeKey: edgeAtoC },
    })
    return r.federationLink?.status === 'DEGRADED' ? r.federationLink : null
  }, 20_000)

  // Восстанавливаем корректный манифест v3 → автовозврат в active
  await env.putManifest(buildSignedManifest(env.state.core_contract_hashes, env.state.ano_wif, 3))
  await env.gql('coopa', 'mutation($d:FederationEdgeKeyInput!){ federationRecheckAttestation(data:$d){ edgeKey status message } }', {
    d: { edgeKey: edgeAtoC },
  })
  await waitUntil('coopa→coopc auto-recovered to ACTIVE', async () => {
    const r = await env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ status } }', {
      d: { edgeKey: edgeAtoC },
    })
    return r.federationLink?.status === 'ACTIVE' ? r.federationLink : null
  }, 20_000)
}

/** Сценарий 1: членство в одной и разных подсетях, ANO_SIGNED & PINNED_CUSTOM, auto-degraded/active, auth, metrics. */
export async function runScenario1MembershipAndAttestation(env: ThreeCoopEnv): Promise<ThreeCoopRunContext> {
  const a = env.coop('coopa')
  const c = env.coop('coopc')
  const b = env.coop('coopb')

  expect(a.chainId).toBe(c.chainId)
  expect(a.chainId).not.toBe(b.chainId)

  // Взаимное членство в ОДНОЙ подсети (coopa ↔ coopc) через повторный registrator::reguser
  const acEnroll = await env.enrollOrgInCoop('coopa', 'coopc')
  const caEnroll = await env.enrollOrgInCoop('coopc', 'coopa')
  expect(acEnroll.usedReguserRejoin).toBe(true)
  expect(caEnroll.usedReguserRejoin).toBe(true)
  expect(acEnroll.storages).toContain('coopa')
  expect(caEnroll.storages).toContain('coopc')

  // Взаимное членство в РАЗНЫХ подсетях (coopc ↔ coopb, coopa ↔ coopb)
  await env.enrollOrgInCoop('coopc', 'coopb')
  await env.enrollOrgInCoop('coopb', 'coopc')
  await env.enrollOrgInCoop('coopa', 'coopb')
  await env.enrollOrgInCoop('coopb', 'coopa')

  const wellKnownB = await axios.get(`http://127.0.0.1:${b.apiPort}/.well-known/coopenomics-intercoop.json`)
  expect(wellKnownB.status).toBe(200)
  expect(wellKnownB.data.chain_id).toBe(b.chainId)

  const discC = await env.gql('coopa', `
    query($d: FederationDiscoverPeerInput!) {
      federationDiscoverPeer(data: $d) {
        chainId account level1Attested attestationReasonCode mutualMembership sameChain
        apps { app dtoVersions }
      }
    }
  `, { d: { domainOrUrl: c.tapUrl } })
  expect(discC.federationDiscoverPeer.level1Attested, `reason=${discC.federationDiscoverPeer.attestationReasonCode}`).toBe(true)
  expect(discC.federationDiscoverPeer.mutualMembership).toBe(true)
  expect(discC.federationDiscoverPeer.sameChain).toBe(true)
  expect(discC.federationDiscoverPeer.apps.some((x: any) => x.app === 'interprobe')).toBe(true)

  const discB = await env.gql('coopc', `
    query($d: FederationDiscoverPeerInput!) {
      federationDiscoverPeer(data: $d) { chainId account level1Attested attestationReasonCode mutualMembership sameChain }
    }
  `, { d: { domainOrUrl: b.tapUrl } })
  expect(discB.federationDiscoverPeer.level1Attested, `reason=${discB.federationDiscoverPeer.attestationReasonCode}`).toBe(true)
  expect(discB.federationDiscoverPeer.mutualMembership).toBe(true)
  expect(discB.federationDiscoverPeer.sameChain).toBe(false)

  const linkAC = await env.establishBilateralLink({
    a: 'coopa',
    b: 'coopc',
    limitAmount: '50000',
    manifestMode: 'ANO_SIGNED',
    manifestHash: env.state.manifest_hash,
    enableProbeApp: true,
  })
  const linkCB = await env.establishBilateralLink({
    a: 'coopc',
    b: 'coopb',
    limitAmount: '50000',
    manifestMode: 'ANO_SIGNED',
    manifestHash: env.state.manifest_hash,
    enableProbeApp: true,
  })

  const pinnedBase = buildSignedManifest(env.state.core_contract_hashes, env.state.ano_wif, 1).manifest
  const pinnedHash = sha256Hex(canonicalJcs(pinnedBase))
  await seedPinnedManifestInPg(env, 'coopa', pinnedBase, pinnedHash)
  await seedPinnedManifestInPg(env, 'coopb', pinnedBase, pinnedHash)
  const linkAB = await env.establishBilateralLink({
    a: 'coopa',
    b: 'coopb',
    limitAmount: '50000',
    manifestMode: 'PINNED_CUSTOM',
    manifestHash: pinnedHash,
    enableProbeApp: false,
  })

  await verifyAuthGuardsAndMetrics(env)
  await verifyAutoDegradedAndRecovery(env, linkAC.edgeAtoB)

  return {
    edgeAtoC: linkAC.edgeAtoB,
    edgeCtoA: linkAC.edgeBtoA,
    edgeCtoB: linkCB.edgeAtoB,
    edgeBtoC: linkCB.edgeBtoA,
    edgeAtoB: linkAB.edgeAtoB,
    edgeBtoA: linkAB.edgeBtoA,
    offerAtoB: linkAB.offerHashA,
    offerBtoA: linkAB.offerHashB,
    pinnedManifestHash: pinnedHash,
    statement1110Hash: '',
  }
}

/** Сценарий 2: равная репликация в графе с циклом (0 петель), замер латентности (NFR1) и фильтр FR18. */
export async function runScenario2ReplicationAndFilter(env: ThreeCoopEnv, ctx: ThreeCoopRunContext): Promise<void> {
  const a = env.coop('coopa')
  const b = env.coop('coopb')
  const itemKey = `probe-item-nfr1-${Date.now()}`
  const pubRes = await env.probe('coopb', 'POST', 'items', {
    item_key: itemKey,
    origin_chain_id: b.chainId,
    title: 'Мёд алтайский (NFR1)',
    category: 'honey',
    price_amount: '500.0000',
    price_unit: 'RUB',
    available_qty: 10,
  })
  expect(pubRes.status).toBe(200)

  await waitUntil('item replicated to coopc and coopa', async () => {
    const [rc, ra] = await Promise.all([env.probe('coopc', 'GET', 'items'), env.probe('coopa', 'GET', 'items')])
    return (rc.data.items as any[]).some(x => x.item_key === itemKey)
      && (ra.data.items as any[]).some(x => x.item_key === itemKey)
  }, 15_000, 150)

  // Прогретый замер NFR1 по маршруту A → C → B: < 1 с/переход и < 3 с на два перехода
  const warmItemKey = `probe-item-nfr1-warm-${Date.now()}`
  const warmPubAt = Date.now()
  expect((await env.probe('coopa', 'POST', 'items', {
    item_key: warmItemKey,
    origin_chain_id: a.chainId,
    title: 'Масло кедровое (NFR1 warm)',
    category: 'restricted',
    price_amount: '750.0000',
    price_unit: 'RUB',
    available_qty: 5,
  })).status).toBe(200)

  await waitUntil('warm item on coopc', async () => {
    const r = await env.probe('coopc', 'GET', 'items')
    return (r.data.items as any[]).find(x => x.item_key === warmItemKey)
  }, 5_000, 80)
  const warmHop1Ms = Date.now() - warmPubAt

  await waitUntil('warm item on coopb', async () => {
    const r = await env.probe('coopb', 'GET', 'items')
    return (r.data.items as any[]).find(x => x.item_key === warmItemKey)
  }, 5_000, 80)
  const warmHop2Ms = Date.now() - warmPubAt

  expect(warmHop1Ms).toBeLessThan(1000)
  expect(warmHop2Ms).toBeLessThan(3000)

  // Замыкаем цикл графа A ↔ B для проверки 0 петель в треугольнике A ↔ C ↔ B ↔ A
  await env.gql('coopa', 'mutation($d:FederationEnableAppInput!){ federationEnableApp(data:$d){ edgeKey status } }', {
    d: { edgeKey: ctx.edgeAtoB, app: 'interprobe', dtoVersion: '1.0', offerDocHash: ctx.offerAtoB },
  })
  await env.gql('coopb', 'mutation($d:FederationEnableAppInput!){ federationEnableApp(data:$d){ edgeKey status } }', {
    d: { edgeKey: ctx.edgeBtoA, app: 'interprobe', dtoVersion: '1.0', offerDocHash: ctx.offerBtoA },
  })
  await waitUntil('triangle A↔B interprobe enabled', async () => {
    const [la, lb] = await Promise.all([
      env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ enabledApps } }', { d: { edgeKey: ctx.edgeAtoB } }),
      env.gql('coopb', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ enabledApps } }', { d: { edgeKey: ctx.edgeBtoA } }),
    ])
    return la.federationLink?.enabledApps?.includes('interprobe') && lb.federationLink?.enabledApps?.includes('interprobe')
  }, 20_000)

  const cycleKey = `probe-item-cycle-${Date.now()}`
  await env.probe('coopb', 'POST', 'items', {
    item_key: cycleKey,
    origin_chain_id: b.chainId,
    title: 'Позиция цикла A-C-B-A',
    category: 'general',
    price_amount: '300.0000',
    price_unit: 'RUB',
    available_qty: 8,
  })
  await waitUntil('cycle item replicated to coopa and coopc', async () => {
    const [ra, rc] = await Promise.all([env.probe('coopa', 'GET', 'items'), env.probe('coopc', 'GET', 'items')])
    return (ra.data.items as any[]).some(x => x.item_key === cycleKey)
      && (rc.data.items as any[]).some(x => x.item_key === cycleKey)
  }, 10_000, 150)

  // timing: backoff — короткая пауза для убеждения, что повторной ретрансляции по циклу не возникает
  await new Promise(resolve => setTimeout(resolve, 1200))
  const cycleEventsA = (await env.probe('coopa', 'GET', 'events?kind=onSync.change')).data.events as any[]
  const cycleEventsC = (await env.probe('coopc', 'GET', 'events?kind=onSync.change')).data.events as any[]
  expect(cycleEventsA.filter(e => e.payload?.entity_key === cycleKey).length).toBe(1)
  expect(cycleEventsC.filter(e => e.payload?.entity_key === cycleKey).length).toBe(1)

  // FR18: локальный фильтр витрины на coopa скрывает категорию 'restricted' только локально
  await env.probe('coopa', 'PUT', 'filter', { blocked_categories: ['restricted'] })
  const showcaseA = await env.probe('coopa', 'GET', 'showcase')
  const rawA = await env.probe('coopa', 'GET', 'items')
  const showcaseC = await env.probe('coopc', 'GET', 'showcase')
  expect((showcaseA.data.items as any[]).some(x => x.item_key === warmItemKey)).toBe(false)
  expect((rawA.data.items as any[]).some(x => x.item_key === warmItemKey)).toBe(true)
  expect((showcaseC.data.items as any[]).some(x => x.item_key === warmItemKey)).toBe(true)
  await env.probe('coopa', 'PUT', 'filter', { blocked_categories: [] })
}

/** Сценарий 3: сквозная операция A → C → B (HoldTicket с 3 подписями, Statement 1110, SOVIET_ROBOT_PORT, sendCommand, NFR2). */
export async function runScenario3EndToEndThreeHop(env: ThreeCoopEnv, ctx: ThreeCoopRunContext): Promise<void> {
  const b = env.coop('coopb')
  const c = env.coop('coopc')

  // Переводим прямое ребро A ↔ B на паузу на время Сценария 3, чтобы маршрут A → B шёл строго через транзит C
  await env.gql('coopa', 'mutation($d:FederationGovernanceProposalInput!){ federationProposePause(data:$d){ edgeKey status } }', {
    d: { edgeKey: ctx.edgeAtoB, reason: 'Force 2-hop route A->C->B for Scenario 3' },
  })
  await env.approveLatestSovietDecision('coopa', ctx.edgeAtoB)
  await waitUntil('edge A→B paused for 2-hop test', async () => {
    const r = await env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ status } }', {
      d: { edgeKey: ctx.edgeAtoB },
    })
    return r.federationLink?.status === 'PAUSED'
  }, 20_000)

  try {
    const itemKey = `probe-item-e2e-${Date.now()}`
    await env.probe('coopb', 'POST', 'items', {
      item_key: itemKey,
      origin_chain_id: b.chainId,
      title: 'Позиция каталога для транзита A→C→B',
      category: 'general',
      price_amount: '1200.0000',
      price_unit: 'RUB',
      available_qty: 10,
    })
    await waitUntil('coopa graph knows route to coopb via coopc', async () => {
      const g = await env.gql('coopa', '{ federationGraph { nodes { account } edges { sourceNodeId targetNodeId status } } }')
      return (g.federationGraph.nodes as any[]).some(n => n.account === 'coopb')
    }, 30_000, 500)

    // Замеряем Фазу 1 (Reserve) на серии из 3 попыток → p95 < 3 с (NFR2)
    const phase1Durations: number[] = []
    let winningHoldId = ''
    for (let i = 0; i < 3; i += 1) {
      const holdId = `hold-3hop-${Date.now()}-${i}`
      const t0 = performance.now()
      const res = await env.probe('coopa', 'POST', 'reserve', {
        hold_id: holdId,
        target: { chain_id: b.chainId, account: 'coopb' },
        resource_key: itemKey,
        qty: '1',
        amount: { amount: '1200.0000', unit: 'RUB' },
      })
      phase1Durations.push(performance.now() - t0)
      expect(res.status).toBe(200)
      expect(res.data.route_length).toBe(2)
      expect(res.data.route_nodes.map((n: any) => n.account)).toEqual(['coopa', 'coopc', 'coopb'])
      expect(res.data.signatures.length).toBe(3)
      if (i < 2) {
        expect((await env.probe('coopa', 'POST', 'release', { hold_id: holdId, reason: 'benchmark_cleanup' })).status).toBe(200)
      }
      else {
        winningHoldId = holdId
      }
    }
    expect(percentile(phase1Durations, 95)).toBeLessThan(3000)

    const stmt1110Hash = await env.storeStatement1110Draft('coopa', winningHoldId, itemKey)
    ctx.statement1110Hash = stmt1110Hash
    const commitRes = await env.probe('coopa', 'POST', 'commit', {
      hold_id: winningHoldId,
      document_hash: stmt1110Hash,
      proof: { participant_username: env.coop('coopa').member, order_ref: winningHoldId },
    })
    expect(commitRes.status).toBe(200)
    expect(commitRes.data.committed).toBe(true)
    expect(commitRes.data.route_length).toBe(2)

    const transitEvents = (await env.probe('coopc', 'GET', 'events?kind=onRoute.transitCommit')).data.events as any[]
    const myTransit = transitEvents.find(e => e.payload?.hold_id === winningHoldId)
    expect(myTransit).toBeDefined()
    expect(myTransit.payload.soviet_robot_outcome).toBe('authorized')
    expect(myTransit.payload.fetched_doc_hash).toBe(stmt1110Hash)

    const targetEvents = (await env.probe('coopb', 'GET', 'events?kind=onRoute.commit')).data.events as any[]
    const targetCommitEvent = targetEvents.find(e => e.payload?.hold_id === winningHoldId)
    expect(targetCommitEvent).toBeDefined()
    const statement1110 = targetCommitEvent.payload?.statement_1110
    expect(statement1110?.doc_hash).toBe(stmt1110Hash)
    expect(statement1110?.signer).toBe('coopa')
    expect(typeof statement1110?.public_key).toBe('string')
    expect(typeof statement1110?.signed_hash).toBe('string')

    const cmdRes = await env.probe('coopa', 'POST', 'command', {
      command_id: `cmd-3hop-${Date.now()}`,
      target: { chain_id: b.chainId, account: 'coopb' },
      command_type: 'confirm_delivery',
      payload: { order_ref: winningHoldId, status: 'shipped' },
    })
    expect(cmdRes.status).toBe(200)
    expect(cmdRes.data.accepted).toBe(true)
    expect(cmdRes.data.route_length).toBe(2)

    const rateRes = await env.probe('coopa', 'POST', 'clearing/rate', { from_unit: 'RUB', to_unit: 'RUB' })
    expect(rateRes.status).toBe(200)
    expect(rateRes.data.rate).toBe('1')
    expect(rateRes.data.oracle_source).toBe('identity')
  }
  finally {
    // Возобновляем прямое ребро A ↔ B для Сценария 6 (обходной маршрут)
    await env.gql('coopa', 'mutation($d:FederationGovernanceProposalInput!){ federationProposeResume(data:$d){ edgeKey status } }', {
      d: { edgeKey: ctx.edgeAtoB, reason: 'Restore direct edge A->B after Scenario 3' },
    })
    await env.approveLatestSovietDecision('coopa', ctx.edgeAtoB)
    await waitUntil('edge A→B resumed to ACTIVE', async () => {
      const r = await env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ status } }', {
        d: { edgeKey: ctx.edgeAtoB },
      })
      return r.federationLink?.status === 'ACTIVE'
    }, 20_000)
  }

  const peersA = await env.probe('coopa', 'POST', 'peers', { app: 'interprobe' })
  expect(peersA.status).toBe(200)
  expect((peersA.data.peers as any[]).some(p => p.peer?.account === c.coopname)).toBe(true)
}

/** Сценарий 4: конкурентная гонка ≥ 20 параллельных заявок на остаток 1 (0 двойных заказов, < 200 мс, NFR2, NFR6). */
export async function runScenario4ConcurrentRace(env: ThreeCoopEnv): Promise<void> {
  const b = env.coop('coopb')
  const raceItem = `probe-race-qty1-${Date.now()}`
  await env.probe('coopb', 'POST', 'items', {
    item_key: raceItem,
    origin_chain_id: b.chainId,
    title: 'Последний экземпляр (гонка 20 заявок)',
    category: 'limited',
    price_amount: '500.0000',
    price_unit: 'RUB',
    available_qty: 1,
  })

  const concurrency = 20
  const results = await Promise.all(
    Array.from({ length: concurrency }, (_, idx) =>
      env.probe('coopa', 'POST', 'reserve', {
        hold_id: `hold-race-${Date.now()}-${idx}`,
        target: { chain_id: b.chainId, account: 'coopb' },
        resource_key: raceItem,
        qty: '1',
        amount: { amount: '500.0000', unit: 'RUB' },
      })),
  )

  const winners = results.filter(r => r.status === 200)
  const losers = results.filter(r => r.status !== 200)
  expect(winners.length).toBe(1)
  expect(losers.length).toBe(concurrency - 1)
  for (const l of losers) {
    expect(String(l.data?.code ?? l.data?.message ?? '')).toMatch(/INTERCOOP_RESOURCE_UNAVAILABLE|INTERCOOP_NO_ACTIVE_ROUTE/)
  }

  const reserveEvents = (await env.probe('coopb', 'GET', 'events?kind=onRoute.reserve')).data.events as any[]
  const raceDurations = reserveEvents
    .filter(e => e.payload?.resource_key === raceItem && typeof e.payload?.duration_ms === 'number')
    .map(e => Number(e.payload.duration_ms))
  expect(raceDurations.length).toBeGreaterThanOrEqual(1)
  expect(percentile(raceDurations, 95)).toBeLessThan(200)

  const winHoldId = winners[0].data.hold_id as string
  expect((await env.probe('coopa', 'POST', 'release', { hold_id: winHoldId, reason: 'race_test_cleanup' })).status).toBe(200)
  const itemsAfter = (await env.probe('coopb', 'GET', 'items')).data.items as any[]
  expect(itemsAfter.find(x => x.item_key === raceItem)?.available_qty).toBe(1)
}

/** Сценарий 5: аварийный INTERCOOP_HOLD_EXPIRED после локальной фиксации → компенсация вперёд (NFR6). */
export async function runScenario5HoldExpiredCompensation(env: ThreeCoopEnv): Promise<void> {
  const b = env.coop('coopb')
  const itemKey = `probe-expire-${Date.now()}`
  await env.probe('coopb', 'POST', 'items', {
    item_key: itemKey,
    origin_chain_id: b.chainId,
    title: 'Позиция для аварийной компенсации',
    category: 'general',
    price_amount: '400.0000',
    price_unit: 'RUB',
    available_qty: 3,
  })

  const holdId = `hold-expired-${Date.now()}`
  const res = await env.probe('coopa', 'POST', 'reserve', {
    hold_id: holdId,
    target: { chain_id: b.chainId, account: 'coopb' },
    resource_key: itemKey,
    qty: '1',
    amount: { amount: '400.0000', unit: 'RUB' },
  })
  expect(res.status).toBe(200)

  await env.queryPg(
    'coopb',
    `UPDATE intercoop_holds SET expires_at = NOW() - INTERVAL '2 minutes' WHERE hold_id = $1`,
    [holdId],
  )

  const commitRes = await env.probe('coopa', 'POST', 'commit', {
    hold_id: holdId,
    proof: { participant_username: env.coop('coopa').member },
  })
  expect(commitRes.status).toBeGreaterThanOrEqual(400)
  expect(String(commitRes.data?.code ?? commitRes.data?.message ?? '')).toContain('INTERCOOP_HOLD_EXPIRED')

  const compEvent = await waitUntil('compensate hook executed on coopa', async () => {
    const evs = (await env.probe('coopa', 'GET', 'events?kind=onRoute.compensate')).data.events as any[]
    return evs.find(e => e.payload?.hold_id === holdId)
  }, 15_000)
  expect(compEvent.payload.reason_code).toBe('INTERCOOP_HOLD_EXPIRED')
  expect(compEvent.payload.share_contribution_refunded).toBe(true)

  // Компенсация вперёд доходит до цели и освобождает временный резерв цели (NFR6)
  const targetComp = await waitUntil('compensate hook executed on coopb', async () => {
    const evs = (await env.probe('coopb', 'GET', 'events?kind=onRoute.compensate')).data.events as any[]
    return evs.find(e => e.payload?.hold_id === holdId)
  }, 15_000)
  expect(targetComp.payload.reason_code).toBe('INTERCOOP_HOLD_EXPIRED')
  const itemsAfter = (await env.probe('coopb', 'GET', 'items')).data.items as any[]
  expect(itemsAfter.find(x => x.item_key === itemKey)?.available_qty).toBe(3)
}
