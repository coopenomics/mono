/**
 * Сценарии 6–10 сквозной верификации Федерации v4.0 на стенде `three-coop` (99D-11):
 *  6. Пауза coopc (paused решением Совета) → мгновенный обход по A ↔ B, 0 % отказов (NFR5), возврат.
 *  7. Разрыв связи старше горизонта компактизации (410 Gone) → восстановление по снимку (0 потерь, NFR4).
 *  8. DoS-нагрузка Reserve (50 активных, 60/мин, 5/10 мин → авто-degraded, NFR13).
 *  9. Встречный клиринг, сверка Hₙ, искусственный INTERCOOP_LEDGER_HASH_MISMATCH (блокировка периода, NFR7),
 *     единый Акт сверки, банковское погашение, выход suspended с бессрочным доступом к документам (NFR8).
 * 10. Аудит межузлового трафика traffic-tap (0 ПДн, NFR10), изоляция контейнеров (NFR11), бенчмарк < 50 мс (NFR3).
 */
import { createHash, generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto'
import { expect } from 'vitest'
import { IntercoopContract } from 'cooptypes'
import { generateRandomSHA256 } from '../../utils/randomHash'
import {
  canonicalJcs,
  percentile,
  sha256Hex,
  waitUntil,
  type ThreeCoopEnv,
} from './three-coop-client'
import type { ThreeCoopRunContext } from './scenarios-core'

const FORBIDDEN_PII_KEYS = new Set([
  'passport',
  'passport_data',
  'passport_series',
  'passport_number',
  'passport_issued_by',
  'passport_issued_at',
  'passport_code',
  'birthdate',
  'birth_date',
  'birth_place',
  'phone',
  'phone_number',
  'mobile_phone',
  'email',
  'e_mail',
  'snils',
  'card_number',
  'bank_card',
  'first_name',
  'last_name',
  'middle_name',
  'patronymic',
  'full_address',
  'fact_address',
  'home_address',
  'individual_data',
  'personal_data',
])

function findForbiddenPiiPaths(value: unknown, prefix = '', acc: string[] = []): string[] {
  if (value === null || value === undefined) return acc
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return acc
    try {
      findForbiddenPiiPaths(JSON.parse(trimmed), prefix, acc)
      return acc
    }
    catch {
      // SSE-ответ traffic-tap: сканируем каждую строку data: как отдельный JSON-конверт
    }
    let parsedSseFrame = false
    for (const line of trimmed.split(/\r?\n/)) {
      const match = /^data:\s*(.*)$/.exec(line)
      if (!match?.[1]) continue
      try {
        findForbiddenPiiPaths(JSON.parse(match[1]), `${prefix}.sse`, acc)
        parsedSseFrame = true
      }
      catch {
        // Не-JSON data-строка ниже проверяется текстовым шаблоном ключей
      }
    }
    if (!parsedSseFrame) {
      for (const key of FORBIDDEN_PII_KEYS) {
        if (new RegExp(`"${key}"\\s*:`, 'i').test(trimmed)) acc.push(`${prefix}.${key}`)
      }
    }
    return acc
  }
  if (typeof value !== 'object') return acc
  if (Array.isArray(value)) {
    value.forEach((item, idx) => findForbiddenPiiPaths(item, `${prefix}[${idx}]`, acc))
    return acc
  }
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = prefix ? `${prefix}.${key}` : key
    if (FORBIDDEN_PII_KEYS.has(key.toLowerCase())) {
      acc.push(nextPath)
    }
    findForbiddenPiiPaths(val, nextPath, acc)
  }
  return acc
}

/** Сценарий 6: пауза coopc решением Совета → 0 % отказов, обход по A → B, затем возобновление. */
export async function runScenario6PauseBypassAndResume(env: ThreeCoopEnv, ctx: ThreeCoopRunContext): Promise<void> {
  const c = env.coop('coopc')
  const b = env.coop('coopb')
  const itemKey = `probe-bypass-${Date.now()}`
  await env.probe('coopb', 'POST', 'items', {
    item_key: itemKey,
    origin_chain_id: b.chainId,
    title: 'Позиция для проверки обхода паузы C',
    category: 'general',
    price_amount: '350.0000',
    price_unit: 'RUB',
    available_qty: 5,
  })

  // Совет coopa переводит ребро к coopc в статус paused
  await env.gql('coopa', 'mutation($d:FederationGovernanceProposalInput!){ federationProposePause(data:$d){ edgeKey status } }', {
    d: { edgeKey: ctx.edgeAtoC, reason: 'Scenario 6 planned pause of coopc' },
  })
  await env.approveLatestSovietDecision('coopa', ctx.edgeAtoC)
  await waitUntil('edge A→C PAUSED', async () => {
    const r = await env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ status } }', {
      d: { edgeKey: ctx.edgeAtoC },
    })
    return r.federationLink?.status === 'PAUSED'
  }, 20_000)

  // NFR5: внутренние процессы coopa работают с 0 % отказов, а резерв перестраивается на обход A → B
  const localItem = await env.probe('coopa', 'POST', 'items', {
    item_key: `local-during-pause-${Date.now()}`,
    origin_chain_id: env.coop('coopa').chainId,
    title: 'Локальная позиция во время паузы C',
    category: 'local',
    price_amount: '100.0000',
    price_unit: 'RUB',
    available_qty: 2,
  })
  expect(localItem.status).toBe(200)

  const bypassHoldId = `hold-bypass-${Date.now()}`
  const bypassRes = await env.probe('coopa', 'POST', 'reserve', {
    hold_id: bypassHoldId,
    target: { chain_id: b.chainId, account: 'coopb' },
    resource_key: itemKey,
    qty: '1',
    amount: { amount: '350.0000', unit: 'RUB' },
  })
  expect(bypassRes.status).toBe(200)
  expect(bypassRes.data.route_nodes.map((n: any) => n.account)).toEqual(['coopa', 'coopb'])
  await env.probe('coopa', 'POST', 'release', { hold_id: bypassHoldId, reason: 'bypass_cleanup' })

  // Возобновляем ребро A → C решением Совета
  await env.gql('coopa', 'mutation($d:FederationGovernanceProposalInput!){ federationProposeResume(data:$d){ edgeKey status } }', {
    d: { edgeKey: ctx.edgeAtoC, reason: 'Scenario 6 resume coopc' },
  })
  await env.approveLatestSovietDecision('coopa', ctx.edgeAtoC)
  await waitUntil('edge A→C resumed to ACTIVE', async () => {
    const r = await env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ status } }', {
      d: { edgeKey: ctx.edgeAtoC },
    })
    return r.federationLink?.status === 'ACTIVE'
  }, 20_000)

  // После возобновления поток снова идёт через coopc (маршрут A → C)
  const restoredItemKey = `probe-resume-c-${Date.now()}`
  expect((await env.probe('coopc', 'POST', 'items', {
    item_key: restoredItemKey,
    origin_chain_id: c.chainId,
    title: 'Позиция после возобновления coopc',
    category: 'resume',
    price_amount: '200.0000',
    price_unit: 'RUB',
    available_qty: 4,
  })).status).toBe(200)
  const restoredHoldId = `hold-resume-c-${Date.now()}`
  const restoredRes = await env.probe('coopa', 'POST', 'reserve', {
    hold_id: restoredHoldId,
    target: { chain_id: c.chainId, account: 'coopc' },
    resource_key: restoredItemKey,
    qty: '1',
    amount: { amount: '200.0000', unit: 'RUB' },
  })
  expect(restoredRes.status).toBe(200)
  expect(restoredRes.data.route_length).toBe(1)
  expect(restoredRes.data.route_nodes.map((n: any) => n.account)).toEqual(['coopa', 'coopc'])
  expect((await env.probe('coopa', 'POST', 'release', {
    hold_id: restoredHoldId,
    reason: 'resume_cleanup',
  })).status).toBe(200)
}

/** Сценарий 7: разрыв связи старше горизонта компактизации (410 Gone) → восстановление по снимку (0 потерь, NFR4). */
export async function runScenario7Compaction410AndSnapshot(env: ThreeCoopEnv, ctx: ThreeCoopRunContext): Promise<void> {
  const b = env.coop('coopb')
  const cursorRows = await env.queryPg<{ last_seq: string }>(
    'coopc',
    `SELECT last_seq FROM intercoop_peer_cursors WHERE edge_key = $1 AND app = 'interprobe'`,
    [ctx.edgeCtoB],
  )
  const savedSeq = BigInt(cursorRows[0]?.last_seq ?? '1')

  await env.tapSetFault('coopb', 'block')
  const lostCandidateKey = `probe-snapshot-recovery-${Date.now()}`
  const gapKeys = Array.from({ length: 3 }, (_, i) =>
    i === 2 ? lostCandidateKey : `probe-gap-${Date.now()}-${i}`)
  try {
    for (let i = 0; i < gapKeys.length; i += 1) {
      const r = await env.probe('coopb', 'POST', 'items', {
        item_key: gapKeys[i],
        origin_chain_id: b.chainId,
        title: `Позиция после разрыва #${i + 1}`,
        category: 'recovery',
        price_amount: '250.0000',
        price_unit: 'RUB',
        available_qty: 4,
      })
      expect(r.status).toBe(200)
    }

    // Горизонт компактизации перешёл за курсор coopc: водяной знак > sinceSeq даёт 410 Gone,
    // при этом актуальные живые сущности остаются в журнале для снимка (0 потерь).
    await env.setCompactionFloor('coopb', savedSeq + 1n)

    const goneRes = await env.signedIntercoopRequest({
      fromCoop: 'coopc',
      toCoop: 'coopb',
      method: 'GET',
      pathWithQuery: `/intercoop/changes?since=${savedSeq.toString()}&apps=interprobe`,
    })
    expect(goneRes.status).toBe(410)
    expect(String(goneRes.data?.code ?? '')).toBe('INTERCOOP_CURSOR_EXPIRED')
  }
  finally {
    await env.tapSetFault('coopb', 'none')
  }

  const recovered = await waitUntil('coopc recovered all items and ran onSync.snapshot (NFR4)', async () => {
    const [itemsRes, snapRes] = await Promise.all([
      env.probe('coopc', 'GET', 'items'),
      env.probe('coopc', 'GET', 'events?kind=onSync.snapshot'),
    ])
    const items = itemsRes.data.items as any[]
    const recoveredItems = gapKeys
      .map(key => items.find(x => x.item_key === key))
    const snapEvents = snapRes.data.events as any[]
    const fullSnapshot = snapEvents
      .find(e => Number(e.payload?.applied_count ?? 0) >= gapKeys.length)
    return recoveredItems.every(Boolean) && fullSnapshot
      ? { recoveredItems, snapEvents, fullSnapshot }
      : null
  }, 45_000, 500)
  expect(recovered.recoveredItems[2]?.title).toBe('Позиция после разрыва #3')
  expect(recovered.snapEvents.length).toBeGreaterThanOrEqual(1)
  expect(Number(recovered.fullSnapshot.payload?.applied_count ?? 0)).toBeGreaterThanOrEqual(gapKeys.length)
}

/** Сценарий 8: DoS-нагрузка Reserve (50 активных HoldTicket, 60/мин, 5/10 мин → авто-degraded, NFR13). */
export async function runScenario8DosProtection(env: ThreeCoopEnv, ctx: ThreeCoopRunContext): Promise<void> {
  const c = env.coop('coopc')
  const b = env.coop('coopb')
  const dosItem = `probe-dos-${Date.now()}`
  await env.probe('coopc', 'POST', 'items', {
    item_key: dosItem,
    origin_chain_id: c.chainId,
    title: 'Позиция для проверки DoS-лимитов',
    category: 'dos',
    price_amount: '1.0000',
    price_unit: 'RUB',
    available_qty: 100,
  })

  // Нагружаем чистое межподсетевое ребро coopb → coopc (0 прошлых Reserve в минутном окне):
  // сначала 50 активных HoldTicket, затем переполнение (>50 активных и >60/мин) → 429 → авто-degraded.
  const openedHoldIds: string[] = []
  for (let batch = 0; batch < 5; batch += 1) {
    const chunk = await Promise.all(
      Array.from({ length: 10 }, (_, j) => {
        const holdId = `hold-dos-${Date.now()}-${batch * 10 + j}`
        return env.probe('coopb', 'POST', 'reserve', {
          hold_id: holdId,
          target: { chain_id: c.chainId, account: 'coopc' },
          resource_key: dosItem,
          qty: '1',
          amount: { amount: '1.0000', unit: 'RUB' },
        }).then(r => ({ holdId, r }))
      }),
    )
    for (const { holdId, r } of chunk) {
      expect(r.status).toBe(200)
      openedHoldIds.push(holdId)
    }
  }
  expect(openedHoldIds.length).toBe(50)

  let rateLimit429Count = 0
  for (let i = 0; i < 15; i += 1) {
    const res = await env.signedIntercoopRequest({
      fromCoop: 'coopb',
      toCoop: 'coopc',
      method: 'POST',
      pathWithQuery: '/intercoop/route/reserve',
      body: {
        hold_id: `hold-dos-flood-${Date.now()}-${i}`,
        app: 'interprobe',
        initiator: { chain_id: b.chainId, account: 'coopb' },
        target: { chain_id: c.chainId, account: 'coopc' },
        route_nodes: [
          { chain_id: b.chainId, account: 'coopb' },
          { chain_id: c.chainId, account: 'coopc' },
        ],
        route_length: 1,
        hop_index: 1,
        resource_key: dosItem,
        qty: '1',
        amount: { amount: '1.0000', unit: 'RUB' },
      },
    })
    if (res.status === 429 && String(res.data?.code ?? '') === 'INTERCOOP_RATE_LIMIT_EXCEEDED') {
      rateLimit429Count += 1
    }
    if (String(res.data?.code ?? '') === 'INTERCOOP_LINK_NOT_ACTIVE') break
  }
  expect(rateLimit429Count).toBeGreaterThanOrEqual(5)

  await waitUntil('coopc→coopb auto-degraded after 5 DoS violations', async () => {
    const r = await env.gql('coopc', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ status } }', {
      d: { edgeKey: ctx.edgeCtoB },
    })
    return r.federationLink?.status === 'DEGRADED'
  }, 20_000)

  for (let batch = 0; batch < 5; batch += 1) {
    const slice = openedHoldIds.slice(batch * 10, batch * 10 + 10)
    await Promise.all(slice.map(holdId => env.probe('coopb', 'POST', 'release', { hold_id: holdId, reason: 'dos_cleanup' })))
  }
  await env.transact('coopc', 'coopc', IntercoopContract.contractName.production, 'setdegraded', {
    coopname: 'coopc',
    edge_key: ctx.edgeCtoB,
    degraded: false,
    reason_code: '',
  })
  await waitUntil('coopc→coopb restored to ACTIVE after DoS test', async () => {
    const r = await env.gql('coopc', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ status } }', {
      d: { edgeKey: ctx.edgeCtoB },
    })
    return r.federationLink?.status === 'ACTIVE'
  }, 20_000)
}

async function verifyArtificialMismatchBlocking(env: ThreeCoopEnv, ctx: ThreeCoopRunContext): Promise<void> {
  const a = env.coop('coopa')
  const b = env.coop('coopb')
  const opRef = generateRandomSHA256()
  const docHash = generateRandomSHA256()

  expect((await env.probe('coopa', 'POST', 'clearing/record', {
    peer: { chain_id: b.chainId, account: 'coopb' },
    direction: 'outbound',
    amount: { amount: '200.0000', unit: 'RUB' },
    op_ref: opRef,
    doc_hash: docHash,
  })).status).toBe(200)
  expect((await env.probe('coopb', 'POST', 'clearing/record', {
    peer: { chain_id: a.chainId, account: 'coopa' },
    direction: 'inbound',
    amount: { amount: '200.0000', unit: 'RUB' },
    op_ref: opRef,
    doc_hash: docHash,
  })).status).toBe(200)

  await waitUntil('seq=1 synced on B→A', async () => {
    const lb = await env.gql('coopb', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ ledgerSeq } }', {
      d: { edgeKey: ctx.edgeBtoA },
    })
    return lb.federationLink?.ledgerSeq === '1'
  }, 20_000)

  const mismatchResp = await env.signedIntercoopRequest({
    fromCoop: 'coopa',
    toCoop: 'coopb',
    method: 'POST',
    pathWithQuery: '/intercoop/clearing/confirm',
    body: {
      edge_key: ctx.edgeBtoA,
      seq: '1',
      ledger_chain_hash: 'f'.repeat(64),
      op_ref: opRef,
      doc_hash: docHash,
      amount: { amount: '200.0000', unit: 'RUB' },
      direction: 'outbound',
      app: 'interprobe',
    },
  })
  expect(mismatchResp.status).toBe(200)
  expect(mismatchResp.data?.matched).toBe(false)

  await expect(env.gql('coopb', `
    mutation($d: FederationInitiateReconciliationInput!) {
      federationInitiateReconciliation(data: $d) { periodId status }
    }
  `, { d: { edgeKey: ctx.edgeBtoA, periodId: '2026-MISMATCH', notifyPeer: false } })).rejects.toThrow(/MISMATCH|DEGRADED|ACTIVE/i)
}

async function recordCounterObligationsOnAC(env: ThreeCoopEnv, ctx: ThreeCoopRunContext): Promise<void> {
  const a = env.coop('coopa')
  const c = env.coop('coopc')
  const opRef1 = generateRandomSHA256()
  const docHash1 = ctx.statement1110Hash || generateRandomSHA256()

  const recA1 = await env.probe('coopa', 'POST', 'clearing/record', {
    peer: { chain_id: c.chainId, account: 'coopc' },
    direction: 'outbound',
    amount: { amount: '1000.0000', unit: 'RUB' },
    op_ref: opRef1,
    doc_hash: docHash1,
  })
  const recC1 = await env.probe('coopc', 'POST', 'clearing/record', {
    peer: { chain_id: a.chainId, account: 'coopa' },
    direction: 'inbound',
    amount: { amount: '1000.0000', unit: 'RUB' },
    op_ref: opRef1,
    doc_hash: docHash1,
  })
  expect(recA1.status).toBe(200)
  expect(recC1.status).toBe(200)
  expect(recA1.data.ledger_chain_hash).toBe(recC1.data.ledger_chain_hash)

  await waitUntil('seq=1 synced on A↔C', async () => {
    const [la, lc] = await Promise.all([
      env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ ledgerSeq } }', { d: { edgeKey: ctx.edgeAtoC } }),
      env.gql('coopc', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ ledgerSeq } }', { d: { edgeKey: ctx.edgeCtoA } }),
    ])
    return la.federationLink?.ledgerSeq === '1' && lc.federationLink?.ledgerSeq === '1'
  }, 20_000)

  const opRef2 = generateRandomSHA256()
  const docHash2 = generateRandomSHA256()
  const recA2 = await env.probe('coopa', 'POST', 'clearing/record', {
    peer: { chain_id: c.chainId, account: 'coopc' },
    direction: 'inbound',
    amount: { amount: '600.0000', unit: 'RUB' },
    op_ref: opRef2,
    doc_hash: docHash2,
  })
  const recC2 = await env.probe('coopc', 'POST', 'clearing/record', {
    peer: { chain_id: a.chainId, account: 'coopa' },
    direction: 'outbound',
    amount: { amount: '600.0000', unit: 'RUB' },
    op_ref: opRef2,
    doc_hash: docHash2,
  })
  expect(recA2.status).toBe(200)
  expect(recC2.status).toBe(200)
  expect(recA2.data.ledger_chain_hash).toBe(recC2.data.ledger_chain_hash)

  await waitUntil('seq=2 synced on A↔C', async () => {
    const [la, lc] = await Promise.all([
      env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ ledgerSeq } }', { d: { edgeKey: ctx.edgeAtoC } }),
      env.gql('coopc', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ ledgerSeq } }', { d: { edgeKey: ctx.edgeCtoA } }),
    ])
    return la.federationLink?.ledgerSeq === '2' && lc.federationLink?.ledgerSeq === '2'
  }, 20_000)
}

/** Сценарий 9: встречный клиринг, сверка Hₙ, расхождение (NFR7), Акт сверки, погашение, suspended (NFR8). */
export async function runScenario9ClearingReconciliationAndExit(env: ThreeCoopEnv, ctx: ThreeCoopRunContext): Promise<void> {
  await recordCounterObligationsOnAC(env, ctx)
  await verifyArtificialMismatchBlocking(env, ctx)

  const periodId = '2026-Q4'
  const initRec = await env.gql('coopa', `
    mutation($d: FederationInitiateReconciliationInput!) {
      federationInitiateReconciliation(data: $d) {
        edgeKey periodId status reconcileActHash peerAccepted
      }
    }
  `, { d: { edgeKey: ctx.edgeAtoC, periodId, notifyPeer: true } })
  expect(initRec.federationInitiateReconciliation.peerAccepted).toBe(true)
  const actHash = String(initRec.federationInitiateReconciliation.reconcileActHash)
  expect(actHash).toMatch(/^[0-9a-f]{64}$/)

  const finA = await env.gql('coopa', `
    mutation($d: FederationFinalizeReconciliationInput!) {
      federationFinalizeReconciliation(data: $d) { edgeKey periodId status reconcileActHash }
    }
  `, { d: { edgeKey: ctx.edgeAtoC, periodId } })
  expect(finA.federationFinalizeReconciliation.status).toBe('RECONCILED')

  const finC = await env.gql('coopc', `
    mutation($d: FederationFinalizeReconciliationInput!) {
      federationFinalizeReconciliation(data: $d) { edgeKey periodId status reconcileActHash }
    }
  `, { d: { edgeKey: ctx.edgeCtoA, periodId } })
  expect(finC.federationFinalizeReconciliation.status).toBe('RECONCILED')

  const closedEvents = (await env.probe('coopa', 'GET', 'events?kind=onClearingEvent.periodClosed')).data.events as any[]
  expect(closedEvents.some(e => e.payload?.period_id === periodId)).toBe(true)

  const linkAfterRec = await waitUntil('W_clear updated on A→C', async () => {
    const r = await env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ outboundBalance inboundBalance decayedClearingVol } }', {
      d: { edgeKey: ctx.edgeAtoC },
    })
    return Number(r.federationLink?.decayedClearingVol ?? '0') > 0 ? r.federationLink : null
  }, 20_000)
  expect(linkAfterRec.outboundBalance).toBe('400.0000 RUB')
  expect(linkAfterRec.inboundBalance).toBe('0.0000 RUB')

  const settleMutation = `
    mutation($d: FederationRecordSettlementInput!) {
      federationRecordBankSettlement(data: $d) { edgeKey periodId status }
    }
  `
  expect((await env.gql('coopa', settleMutation, {
    d: {
      edgeKey: ctx.edgeAtoC,
      periodId,
      direction: 'OUTBOUND',
      amount: '400.0000',
      unit: 'RUB',
      settlementReference: 'PP-99D11-001',
    },
  })).federationRecordBankSettlement.status).toBe('SETTLED')

  expect((await env.gql('coopc', settleMutation, {
    d: {
      edgeKey: ctx.edgeCtoA,
      periodId,
      direction: 'INBOUND',
      amount: '400.0000',
      unit: 'RUB',
      settlementReference: 'PP-99D11-001',
    },
  })).federationRecordBankSettlement.status).toBe('SETTLED')

  // Добровольный выход suspended через Совет + бессрочный доступ к подписанному Акту сверки (NFR8)
  await env.gql('coopa', 'mutation($d:FederationGovernanceProposalInput!){ federationProposeSuspend(data:$d){ edgeKey status } }', {
    d: { edgeKey: ctx.edgeAtoC, reason: 'Scenario 9 voluntary exit check' },
  })
  await env.approveLatestSovietDecision('coopa', ctx.edgeAtoC)
  await waitUntil('edge A→C SUSPENDED', async () => {
    const r = await env.gql('coopa', 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ status } }', {
      d: { edgeKey: ctx.edgeAtoC },
    })
    return r.federationLink?.status === 'SUSPENDED'
  }, 20_000)

  const docAfterSuspend = await env.signedIntercoopRequest({
    fromCoop: 'coopc',
    toCoop: 'coopa',
    method: 'GET',
    pathWithQuery: `/intercoop/documents/${actHash}`,
  })
  expect(docAfterSuspend.status).toBe(200)
  expect(docAfterSuspend.data.doc_hash).toBe(actHash)
  expect(docAfterSuspend.data.signatures.length).toBeGreaterThanOrEqual(2)
}

/** Сценарий 10: аудит перехваченного трафика (0 ПДн, NFR10), изоляция контейнеров (NFR11) и микробенчмарк < 50 мс (NFR3). */
export async function runScenario10SecurityAuditAndBenchmark(env: ThreeCoopEnv): Promise<void> {
  const audit = await env.tapGetAudit()
  expect(audit.count).toBeGreaterThan(10)
  expect(audit.entries.some((entry: any) => entry.sse === true)).toBe(true)
  const piiViolations: string[] = []
  for (const entry of audit.entries) {
    if (entry.request_body !== null && entry.request_body !== undefined) {
      findForbiddenPiiPaths(entry.request_body, `${entry.target}:${entry.url}.req`, piiViolations)
    }
    if (entry.response_body !== null && entry.response_body !== undefined) {
      findForbiddenPiiPaths(entry.response_body, `${entry.target}:${entry.url}.res`, piiViolations)
    }
  }
  expect(piiViolations).toEqual([])

  const forbiddenTargets = [
    'http://coopa-coopback:2998/.well-known/coopenomics-intercoop.json',
    'http://coopc-coopback:2998/.well-known/coopenomics-intercoop.json',
    'http://coopb-coopback:2998/.well-known/coopenomics-intercoop.json',
    'http://traffic-tap:9110/manifest.json',
    'http://node-subnet1:8888/v1/chain/get_info',
    'http://node-subnet2:8888/v1/chain/get_info',
  ]
  for (const coop of ['coopa', 'coopc', 'coopb'] as const) {
    const iso = await env.probe(coop, 'POST', 'isolation', { probe_urls: forbiddenTargets })
    expect(iso.status).toBe(200)
    expect(iso.data.forbidden_env_hits).toEqual([])
    expect(iso.data.direct_external_connections_blocked).toBe(true)
  }

  // NFR3: микробенчмарк < 50 мс p95 (криптопроверка подписи + JCS манифеста + BFS по 60-узловому графу с циклами)
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' })
  const sampleManifest = {
    schema_version: '1.0',
    version: 1,
    protocol_min: 1,
    protocol_max: 1,
    jurisdictions: { RU: { core_contracts: { intercoop: { allowed_code_hashes: [sha256Hex('wasm')] } } } },
    apps: { interprobe: { allowed_dto_versions: ['1.0'], contracts: {} } },
  }
  const jcsBytes = Buffer.from(canonicalJcs(sampleManifest), 'utf8')
  const sig = cryptoSign('sha256', jcsBytes, privateKey)

  const graph = new Map<number, Array<{ to: number, wClear: number, deltaNet: number }>>()
  for (let i = 0; i < 60; i += 1) {
    graph.set(i, [
      { to: (i + 1) % 60, wClear: 1000 + i, deltaNet: 200 },
      { to: (i + 7) % 60, wClear: 500 + i, deltaNet: 50 },
      { to: (i + 13) % 60, wClear: 2000 - i, deltaNet: 400 },
    ])
  }

  const samplesMs: number[] = []
  for (let run = 0; run < 40; run += 1) {
    const t0 = performance.now()
    const digest = createHash('sha256').update(canonicalJcs(sampleManifest)).digest('hex')
    expect(digest.length).toBe(64)
    expect(cryptoVerify('sha256', jcsBytes, publicKey, sig)).toBe(true)

    const dist = new Int32Array(60).fill(-1)
    const bestScore = new Float64Array(60).fill(-Infinity)
    dist[0] = 0
    bestScore[0] = 0
    const queue = [0]
    for (let head = 0; head < queue.length; head += 1) {
      const u = queue[head]
      for (const edge of graph.get(u) ?? []) {
        const nextDist = dist[u] + 1
        const nextScore = bestScore[u] + edge.wClear + edge.deltaNet
        if (dist[edge.to] === -1) {
          dist[edge.to] = nextDist
          bestScore[edge.to] = nextScore
          queue.push(edge.to)
        }
        else if (dist[edge.to] === nextDist && nextScore > bestScore[edge.to]) {
          bestScore[edge.to] = nextScore
        }
      }
    }
    expect(dist[47]).toBeGreaterThan(0)
    samplesMs.push(performance.now() - t0)
  }

  expect(percentile(samplesMs, 95)).toBeLessThan(50)
}
