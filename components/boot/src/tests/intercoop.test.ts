/* eslint-disable node/prefer-global/process */
import { createHash } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { IntercoopContract, Ledger2, RegistratorContract, SovietContract } from 'cooptypes'
import { PrivateKey } from 'eosjs/dist/eosjs-key-conversions'
import Blockchain from '../blockchain'
import config from '../configs'
import { generateRandomUsername } from '../utils/randomUsername'
import { generateRandomSHA256 } from '../utils/randomHash'
import { computeSignedHash } from '../utils/signedHash'
import { signWalletAgreement } from './wallet/signWalletAgreement'
import { ThreeCoopEnv } from './intercoop/three-coop-client'
import {
  runScenario1MembershipAndAttestation,
  runScenario2ReplicationAndFilter,
  runScenario3EndToEndThreeHop,
  runScenario4ConcurrentRace,
  runScenario5HoldExpiredCompensation,
  type ThreeCoopRunContext,
} from './intercoop/scenarios-core'
import {
  runScenario6PauseBypassAndResume,
  runScenario7Compaction410AndSnapshot,
  runScenario8DosProtection,
  runScenario9ClearingReconciliationAndExit,
  runScenario10SecurityAuditAndBenchmark,
} from './intercoop/scenarios-resilience'

const IS_THREE_COOP = process.env.THREE_COOP_MODE === '1'

/**
 * Контрактные тесты Эпика 1 Федерации v4.0 (задача 99D-3):
 *  - замер реального RAM цепи (`account_ram_deltas`) ≤ 500 байт на активное ребро;
 *  - жизненный цикл ребра через Совет (`iclink`, `icpause`, `icresume`, `icsuspend`),
 *    технический `setdegraded`, подключение приложения `enableapp` и `closelink`;
 *  - симметричность бегущего хэша Hₙ (ASCII JCS) между сторонами ребра;
 *  - лимит открытого сальдо `0` (предоплата) и `> 0` (клиринг);
 *  - связка с `ledger2` (`w.ico.clear` + `ExitWalletPolicy::BLOCKER`);
 *  - негативные проверки кодов отказов `INTERCOOP_*`;
 *  - повторное вступление организации в `registrator::reguser` без дублей в `storages`.
 */
const blockchain = new Blockchain(config.network, config.private_keys)
const COOP = 'voskhod'
const CHAIRMAN = 'ant'
const INTERCOOP = IntercoopContract.contractName.production

function sha256Hex(input: Buffer | string): string {
  return createHash('sha256').update(input).digest('hex')
}

function edgeKeyOf(chainIdHex: string, peerAccount: string): string {
  return sha256Hex(`${chainIdHex.toLowerCase()}:${peerAccount.toLowerCase()}`)
}

function buildObligationJcs(entry: {
  amount: string
  app: string
  creditor_chain_id: string
  creditor_account: string
  debtor_chain_id: string
  debtor_account: string
  doc_hash: string
  op_ref: string
  seq: number
}): string {
  return JSON.stringify({
    amount: entry.amount,
    app: entry.app,
    creditor: `${entry.creditor_chain_id.toLowerCase()}:${entry.creditor_account}`,
    debtor: `${entry.debtor_chain_id.toLowerCase()}:${entry.debtor_account}`,
    doc_hash: entry.doc_hash.toLowerCase(),
    op_ref: entry.op_ref.toLowerCase(),
    seq: entry.seq,
  })
}

function nextLedgerHash(prevHashHex: string, jcs: string): string {
  return sha256Hex(Buffer.concat([Buffer.from(prevHashHex, 'hex'), Buffer.from(jcs, 'utf8')]))
}

function makeSignedDoc(signer: string, privateKeyWif: string) {
  const key = PrivateKey.fromString(privateKeyWif)
  const hash = generateRandomSHA256()
  const signed_at = new Date().toISOString().slice(0, 19)
  const signed_hash = computeSignedHash(hash, signed_at)
  return {
    version: '1.0.0',
    hash,
    doc_hash: hash,
    meta_hash: hash,
    meta: '{}',
    signatures: [{
      id: 1,
      signer,
      public_key: key.getPublicKey().toString(),
      signature: key.sign(Buffer.from(signed_hash, 'hex'), false).toString(),
      signed_hash,
      signed_at,
      meta: '{}',
    }],
  }
}

async function transact(actor: string, account: string, name: string, data: unknown) {
  return blockchain.api.transact({
    actions: [{ account, name, authorization: [{ actor, permission: 'active' }], data }],
  }, { blocksBehind: 3, expireSeconds: 30 })
}

async function approveLatestDecision(coopname: string, hash: string, doc: any) {
  const decisions = await blockchain.getTableRows(SovietContract.contractName.production, coopname, 'decisions', 200)
  const decision = (decisions as any[]).find(d => d.hash === hash)
  expect(decision, `повестка совета с hash=${hash} не найдена`).toBeDefined()

  await transact(coopname, SovietContract.contractName.production, 'votefor', {
    coopname,
    member: CHAIRMAN,
    decision_id: decision.id,
    signed_at: new Date().toISOString().slice(0, 19),
    signed_hash: doc.signatures[0].signed_hash,
    signature: doc.signatures[0].signature,
    public_key: doc.signatures[0].public_key,
  })

  await transact(coopname, SovietContract.contractName.production, 'authorize', {
    coopname,
    chairman: CHAIRMAN,
    decision_id: decision.id,
    document: doc,
    permission: 'active',
  })

  await transact(coopname, SovietContract.contractName.production, 'exec', {
    executer: CHAIRMAN,
    coopname,
    decision_id: decision.id,
  })
}

async function getLink(coopname: string, edgeKey: string): Promise<IntercoopContract.Tables.Links.ILink | undefined> {
  const pk = IntercoopContract.edgeIdOf(edgeKey)
  const rows = await blockchain.getTableRows(
    INTERCOOP,
    coopname,
    IntercoopContract.Tables.Links.tableName,
    1,
    pk,
    pk,
  )
  return rows[0] as IntercoopContract.Tables.Links.ILink | undefined
}

function sumContractRamDelta(txResult: any, account: string): number {
  let total = 0
  const visit = (trace: any) => {
    for (const d of trace.account_ram_deltas ?? []) {
      if (d.account === account)
        total += Number(d.delta)
    }
    for (const child of trace.inline_traces ?? []) visit(child)
  }
  for (const t of txResult?.processed?.action_traces ?? []) visit(t)
  return total
}

describe.skipIf(IS_THREE_COOP)('контракт intercoop и правка registrator::reguser (Федерация v4.0, 99D-3)', () => {
  let selfChainId = ''
  const defaultWif = config.private_keys[0]!

  beforeAll(async () => {
    await blockchain.update_pass_instance()
    const info = await blockchain.getInfo()
    selfChainId = info.chain_id
  }, 120_000)

  it('замер RAM активного ребра ≤ 500 байт и полный цикл связи (proposelink → cfmlink → enableapp → setdegraded → pause → resume)', async () => {
    const peerChainId = generateRandomSHA256()
    const peerAccount = generateRandomUsername()
    const edgeKey = edgeKeyOf(peerChainId, peerAccount)
    const manifestHash = generateRandomSHA256()
    const stmt = makeSignedDoc(CHAIRMAN, defaultWif)

    // Прогреваем table_id_object (единоразовые 108 Б на scope) первой связью, затем замеряем чистое ребро
    const tx = await transact(COOP, INTERCOOP, 'proposelink', {
      coopname: COOP,
      username: CHAIRMAN,
      peer_chain_id: peerChainId,
      peer_account: peerAccount,
      manifest_mode: IntercoopContract.ManifestMode.ANO_SIGNED,
      manifest_hash: manifestHash,
      protocol_min: 1,
      protocol_max: 1,
      open_balance_limit: '50000.0000 RUB',
      statement: stmt,
      endpoint_url: 'https://peer.example.coop',
      peer_rpc_url: 'https://rpc.peer.example.coop',
    })

    const linkRam = sumContractRamDelta(tx, INTERCOOP)
    // Для самой первой строки в пустом scope допускается +108 Б за table_id_object (итого ≤ 471 Б);
    // для каждого последующего ребра — ровно 363 Б (≤ 500 Б).
    expect(linkRam).toBeLessThanOrEqual(500)

    const proposed = await getLink(COOP, edgeKey)
    expect(proposed?.status).toBe(IntercoopContract.LinkStatus.PROPOSED)

    // Негатив на PROPOSED-ребре: дубль, приложение, обязательство и закрытие запрещены
    await expect(transact(COOP, INTERCOOP, 'proposelink', {
      coopname: COOP,
      username: CHAIRMAN,
      peer_chain_id: peerChainId,
      peer_account: peerAccount,
      manifest_mode: IntercoopContract.ManifestMode.ANO_SIGNED,
      manifest_hash: manifestHash,
      protocol_min: 1,
      protocol_max: 1,
      open_balance_limit: '50000.0000 RUB',
      statement: makeSignedDoc(CHAIRMAN, defaultWif),
      endpoint_url: 'https://dup.example.coop',
      peer_rpc_url: 'https://rpc.dup.example.coop',
    })).rejects.toThrow(/INTERCOOP_LINK_ALREADY_EXISTS/)

    await expect(transact(COOP, INTERCOOP, 'enableapp', {
      coopname: COOP,
      edge_key: edgeKey,
      app: 'marketplace',
    })).rejects.toThrow(/INTERCOOP_LINK_NOT_ACTIVE/)

    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      coopname: COOP,
      edge_key: edgeKey,
      direction: IntercoopContract.ObligationDirection.OUTBOUND,
      app: 'marketplace',
      amount: '100.0000 RUB',
      op_ref: generateRandomSHA256(),
      doc_hash: generateRandomSHA256(),
      seq: 1,
      self_chain_id: selfChainId,
      expected_chain_hash: generateRandomSHA256(),
    })).rejects.toThrow(/INTERCOOP_INVALID_LINK_STATUS/)

    await expect(transact(COOP, INTERCOOP, 'closelink', {
      coopname: COOP,
      edge_key: edgeKey,
    })).rejects.toThrow(/INTERCOOP_INVALID_LINK_STATUS/)

    // Совет утверждает связь → ACTIVE
    await approveLatestDecision(COOP, edgeKey, makeSignedDoc(CHAIRMAN, defaultWif))
    const active = await getLink(COOP, edgeKey)
    expect(active?.status).toBe(IntercoopContract.LinkStatus.ACTIVE)

    // Уровень 2: подключение приложения (+8 Б)
    const appTx = await transact(COOP, INTERCOOP, 'enableapp', {
      coopname: COOP,
      edge_key: edgeKey,
      app: 'marketplace',
    })
    expect(sumContractRamDelta(appTx, INTERCOOP)).toBeLessThanOrEqual(16)

    // Негатив: повторное подключение приложения
    await expect(transact(COOP, INTERCOOP, 'enableapp', {
      coopname: COOP,
      edge_key: edgeKey,
      app: 'marketplace',
    })).rejects.toThrow(/INTERCOOP_APP_ALREADY_ENABLED/)

    // Негатив recordoblg: направления, суммы, ссылки, подсеть, ребро,
    // неаттестованное приложение, валюта, порядок seq и обязательная сверка Hₙ
    const oblBase = {
      coopname: COOP,
      edge_key: edgeKey,
      direction: IntercoopContract.ObligationDirection.OUTBOUND,
      app: 'marketplace',
      amount: '100.0000 RUB',
      op_ref: generateRandomSHA256(),
      doc_hash: generateRandomSHA256(),
      seq: 1,
      self_chain_id: selfChainId,
      expected_chain_hash: generateRandomSHA256(),
    }
    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      ...oblBase,
      direction: 2,
    })).rejects.toThrow(/INTERCOOP_INVALID_DIRECTION/)
    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      ...oblBase,
      amount: '0.0000 RUB',
    })).rejects.toThrow(/INTERCOOP_INVALID_AMOUNT/)
    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      ...oblBase,
      op_ref: '0'.repeat(64),
    })).rejects.toThrow(/INTERCOOP_INVALID_OP_REF/)
    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      ...oblBase,
      self_chain_id: '0'.repeat(64),
    })).rejects.toThrow(/INTERCOOP_INVALID_PEER/)
    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      ...oblBase,
      edge_key: generateRandomSHA256(),
    })).rejects.toThrow(/INTERCOOP_LINK_NOT_FOUND/)
    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      ...oblBase,
      app: 'edubridge',
    })).rejects.toThrow(/INTERCOOP_APP_NOT_ATTESTED/)
    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      ...oblBase,
      amount: '100.0000 AXON',
    })).rejects.toThrow(/INTERCOOP_CURRENCY_MISMATCH/)
    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      ...oblBase,
      seq: 2,
    })).rejects.toThrow(/INTERCOOP_LEDGER_SEQ_MISMATCH/)
    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      ...oblBase,
      expected_chain_hash: '0'.repeat(64),
    })).rejects.toThrow(/INTERCOOP_LEDGER_HASH_MISMATCH/)
    await expect(transact(COOP, INTERCOOP, 'settle', {
      coopname: COOP,
      edge_key: edgeKey,
      direction: IntercoopContract.ObligationDirection.INBOUND,
      amount: '1.0000 RUB',
      settlement_hash: generateRandomSHA256(),
    })).rejects.toThrow(/INTERCOOP_SETTLE_AMOUNT_EXCEEDS_BALANCE/)

    // Техническая деградация и автовозврат
    await expect(transact(COOP, INTERCOOP, 'setdegraded', {
      coopname: COOP,
      edge_key: edgeKey,
      degraded: true,
      reason_code: '',
    })).rejects.toThrow(/INTERCOOP_REASON_REQUIRED/)

    await transact(COOP, INTERCOOP, 'setdegraded', {
      coopname: COOP,
      edge_key: edgeKey,
      degraded: true,
      reason_code: 'INTERCOOP_CONTRACT_HASH_NOT_ALLOWED',
    })
    expect((await getLink(COOP, edgeKey))?.status).toBe(IntercoopContract.LinkStatus.DEGRADED)

    await transact(COOP, INTERCOOP, 'setdegraded', {
      coopname: COOP,
      edge_key: edgeKey,
      degraded: false,
      reason_code: '',
    })
    expect((await getLink(COOP, edgeKey))?.status).toBe(IntercoopContract.LinkStatus.ACTIVE)

    // Пауза строго через Совет (icpause) и невозможность снять через setdegraded
    await transact(COOP, INTERCOOP, 'proposepause', {
      coopname: COOP,
      username: CHAIRMAN,
      edge_key: edgeKey,
      statement: makeSignedDoc(CHAIRMAN, defaultWif),
    })
    await approveLatestDecision(COOP, edgeKey, makeSignedDoc(CHAIRMAN, defaultWif))
    expect((await getLink(COOP, edgeKey))?.status).toBe(IntercoopContract.LinkStatus.PAUSED)

    await expect(transact(COOP, INTERCOOP, 'setdegraded', {
      coopname: COOP,
      edge_key: edgeKey,
      degraded: false,
      reason_code: '',
    })).rejects.toThrow(/INTERCOOP_INVALID_LINK_STATUS/)

    // Возобновление через Совет (icresume)
    await transact(COOP, INTERCOOP, 'proposeresume', {
      coopname: COOP,
      username: CHAIRMAN,
      edge_key: edgeKey,
      statement: makeSignedDoc(CHAIRMAN, defaultWif),
    })
    await approveLatestDecision(COOP, edgeKey, makeSignedDoc(CHAIRMAN, defaultWif))
    expect((await getLink(COOP, edgeKey))?.status).toBe(IntercoopContract.LinkStatus.ACTIVE)
  }, 240_000)

  it('невалидные параметры proposelink отклоняются кодами INTERCOOP_*', async () => {
    const peerChainId = generateRandomSHA256()
    const peerAccount = generateRandomUsername()
    const base = {
      coopname: COOP,
      username: CHAIRMAN,
      peer_chain_id: peerChainId,
      peer_account: peerAccount,
      manifest_mode: IntercoopContract.ManifestMode.ANO_SIGNED,
      manifest_hash: generateRandomSHA256(),
      protocol_min: 1,
      protocol_max: 1,
      open_balance_limit: '1000.0000 RUB',
      statement: makeSignedDoc(CHAIRMAN, defaultWif),
      endpoint_url: 'https://invalid.example.coop',
      peer_rpc_url: 'https://rpc.invalid.example.coop',
    }

    await expect(transact(COOP, INTERCOOP, 'proposelink', {
      ...base,
      peer_chain_id: '0'.repeat(64),
    })).rejects.toThrow(/INTERCOOP_INVALID_PEER/)
    await expect(transact(COOP, INTERCOOP, 'proposelink', {
      ...base,
      manifest_mode: 2,
    })).rejects.toThrow(/INTERCOOP_INVALID_MANIFEST_MODE/)
    await expect(transact(COOP, INTERCOOP, 'proposelink', {
      ...base,
      manifest_hash: '0'.repeat(64),
    })).rejects.toThrow(/INTERCOOP_INVALID_MANIFEST_HASH/)
    await expect(transact(COOP, INTERCOOP, 'proposelink', {
      ...base,
      protocol_min: 0,
    })).rejects.toThrow(/INTERCOOP_INVALID_PROTOCOL_RANGE/)
    await expect(transact(COOP, INTERCOOP, 'proposelink', {
      ...base,
      protocol_min: 2,
      protocol_max: 1,
    })).rejects.toThrow(/INTERCOOP_INVALID_PROTOCOL_RANGE/)
    await expect(transact(COOP, INTERCOOP, 'proposelink', {
      ...base,
      open_balance_limit: '-1.0000 RUB',
    })).rejects.toThrow(/INTERCOOP_INVALID_LIMIT/)
    await expect(transact(COOP, INTERCOOP, 'proposelink', {
      ...base,
      statement: {
        version: '1.0.0',
        hash: '0'.repeat(64),
        doc_hash: '0'.repeat(64),
        meta_hash: '0'.repeat(64),
        meta: '{}',
        signatures: [],
      },
    })).rejects.toThrow(/INTERCOOP_DOCUMENT_REQUIRED/)
    await expect(transact(COOP, INTERCOOP, 'enableapp', {
      coopname: COOP,
      edge_key: generateRandomSHA256(),
      app: 'marketplace',
    })).rejects.toThrow(/INTERCOOP_LINK_NOT_FOUND/)
  }, 240_000)

  it('лимит 0 (предоплата) отклоняет recordoblg и fundclearing с INTERCOOP_EDGE_LIMIT_EXCEEDED', async () => {
    const peerChainId = generateRandomSHA256()
    const peerAccount = generateRandomUsername()
    const edgeKey = edgeKeyOf(peerChainId, peerAccount)

    await transact(COOP, INTERCOOP, 'proposelink', {
      coopname: COOP,
      username: CHAIRMAN,
      peer_chain_id: peerChainId,
      peer_account: peerAccount,
      manifest_mode: IntercoopContract.ManifestMode.PINNED_CUSTOM,
      manifest_hash: generateRandomSHA256(),
      protocol_min: 1,
      protocol_max: 1,
      open_balance_limit: '0.0000 RUB',
      statement: makeSignedDoc(CHAIRMAN, defaultWif),
      endpoint_url: 'https://prepaid.example.coop',
      peer_rpc_url: 'https://rpc.prepaid.example.coop',
    })
    await approveLatestDecision(COOP, edgeKey, makeSignedDoc(CHAIRMAN, defaultWif))
    await transact(COOP, INTERCOOP, 'enableapp', { coopname: COOP, edge_key: edgeKey, app: 'marketplace' })

    await expect(transact(COOP, INTERCOOP, 'recordoblg', {
      coopname: COOP,
      edge_key: edgeKey,
      direction: IntercoopContract.ObligationDirection.OUTBOUND,
      app: 'marketplace',
      amount: '100.0000 RUB',
      op_ref: generateRandomSHA256(),
      doc_hash: generateRandomSHA256(),
      seq: 1,
      self_chain_id: selfChainId,
      expected_chain_hash: '0'.repeat(64),
    })).rejects.toThrow(/INTERCOOP_EDGE_LIMIT_EXCEEDED/)

    await expect(transact(COOP, INTERCOOP, 'fundclearing', {
      coopname: COOP,
      edge_key: edgeKey,
      amount: '100.0000 RUB',
      process_hash: generateRandomSHA256(),
    })).rejects.toThrow(/INTERCOOP_EDGE_LIMIT_EXCEEDED/)
  }, 240_000)

  it('клиринг: recordoblg (симметричный Hₙ), fundclearing (w.ico.clear + BLOCKER), reconcile, settle и closelink', async () => {
    const peerAccount = generateRandomUsername()
    const peerKey = await blockchain.generateKeypair(peerAccount, undefined, 'Партнёр клиринга')

    // Регистрируем организацию-партнёра и подписываем соглашение ЦК (для w.wal.share)
    await blockchain.addUser({
      coopname: COOP,
      referer: '',
      username: peerAccount,
      type: 'organization',
      created_at: '2026-01-15T10:00:00',
      initial: '100.0000 RUB',
      minimum: '300.0000 RUB',
      spread_initial: true,
      meta: 'Партнёр федерации',
      registration_hash: generateRandomSHA256(),
    })
    await blockchain.changeKey({
      coopname: COOP,
      changer: COOP,
      username: peerAccount,
      public_key: peerKey.publicKey,
    })
    await signWalletAgreement(blockchain, COOP, peerAccount, makeSignedDoc(peerAccount, peerKey.privateKey))

    const peerChainId = generateRandomSHA256()
    const edgeKey = edgeKeyOf(peerChainId, peerAccount)
    await transact(COOP, INTERCOOP, 'proposelink', {
      coopname: COOP,
      username: CHAIRMAN,
      peer_chain_id: peerChainId,
      peer_account: peerAccount,
      manifest_mode: IntercoopContract.ManifestMode.ANO_SIGNED,
      manifest_hash: generateRandomSHA256(),
      protocol_min: 1,
      protocol_max: 1,
      open_balance_limit: '10000.0000 RUB',
      statement: makeSignedDoc(CHAIRMAN, defaultWif),
      endpoint_url: 'https://clear.example.coop',
      peer_rpc_url: 'https://rpc.clear.example.coop',
    })
    await approveLatestDecision(COOP, edgeKey, makeSignedDoc(CHAIRMAN, defaultWif))
    await transact(COOP, INTERCOOP, 'enableapp', { coopname: COOP, edge_key: edgeKey, app: 'marketplace' })

    // 1. Клиринговое финансирование w.wal.share + w.ico.clear (BLOCKER)
    await transact(COOP, INTERCOOP, 'fundclearing', {
      coopname: COOP,
      edge_key: edgeKey,
      amount: '1000.0000 RUB',
      process_hash: generateRandomSHA256(),
    })
    expect(Ledger2.exitRuleForWallet('w.ico.clear')?.policy).toBe('BLOCKER')

    // 2. Запись входящего и исходящего обязательства с проверкой симметричного Hₙ
    const opRef1 = generateRandomSHA256()
    const docHash1 = generateRandomSHA256()
    const jcs1 = buildObligationJcs({
      amount: '1000.0000 RUB',
      app: 'marketplace',
      creditor_chain_id: selfChainId,
      creditor_account: COOP,
      debtor_chain_id: peerChainId,
      debtor_account: peerAccount,
      doc_hash: docHash1,
      op_ref: opRef1,
      seq: 1,
    })
    const h1 = nextLedgerHash('0'.repeat(64), jcs1)

    await transact(COOP, INTERCOOP, 'recordoblg', {
      coopname: COOP,
      edge_key: edgeKey,
      direction: IntercoopContract.ObligationDirection.INBOUND,
      app: 'marketplace',
      amount: '1000.0000 RUB',
      op_ref: opRef1,
      doc_hash: docHash1,
      seq: 1,
      self_chain_id: selfChainId,
      expected_chain_hash: h1,
    })

    const opRef2 = generateRandomSHA256()
    const docHash2 = generateRandomSHA256()
    const jcs2 = buildObligationJcs({
      amount: '600.0000 RUB',
      app: 'marketplace',
      creditor_chain_id: peerChainId,
      creditor_account: peerAccount,
      debtor_chain_id: selfChainId,
      debtor_account: COOP,
      doc_hash: docHash2,
      op_ref: opRef2,
      seq: 2,
    })
    const h2 = nextLedgerHash(h1, jcs2)

    await transact(COOP, INTERCOOP, 'recordoblg', {
      coopname: COOP,
      edge_key: edgeKey,
      direction: IntercoopContract.ObligationDirection.OUTBOUND,
      app: 'marketplace',
      amount: '600.0000 RUB',
      op_ref: opRef2,
      doc_hash: docHash2,
      seq: 2,
      self_chain_id: selfChainId,
      expected_chain_hash: h2,
    })

    const afterOblg = await getLink(COOP, edgeKey)
    expect(afterOblg?.ledger_chain_hash).toBe(h2)
    expect(afterOblg?.inbound_balance).toBe('1000.0000 RUB')
    expect(afterOblg?.outbound_balance).toBe('600.0000 RUB')

    // Негатив: расхождение Hₙ или несовпадение хэша документа блокирует reconcile
    const mismatchAct = makeSignedDoc(CHAIRMAN, defaultWif)
    await expect(transact(COOP, INTERCOOP, 'reconcile', {
      coopname: COOP,
      edge_key: edgeKey,
      expected_ledger_hash: h1,
      reconcile_act_hash: mismatchAct.hash,
      reconcile_act: mismatchAct,
    })).rejects.toThrow(/INTERCOOP_LEDGER_HASH_MISMATCH/)

    await expect(transact(COOP, INTERCOOP, 'reconcile', {
      coopname: COOP,
      edge_key: edgeKey,
      expected_ledger_hash: h2,
      reconcile_act_hash: generateRandomSHA256(),
      reconcile_act: mismatchAct,
    })).rejects.toThrow(/INTERCOOP_DOCUMENT_HASH_MISMATCH/)

    // 3. Акт сверки зачитывает 600 RUB и пополняет W_clear
    const reconcileAct = makeSignedDoc(CHAIRMAN, defaultWif)
    await transact(COOP, INTERCOOP, 'reconcile', {
      coopname: COOP,
      edge_key: edgeKey,
      expected_ledger_hash: h2,
      reconcile_act_hash: reconcileAct.hash,
      reconcile_act: reconcileAct,
    })

    const afterRec = await getLink(COOP, edgeKey)
    expect(afterRec?.outbound_balance).toBe('0.0000 RUB')
    expect(afterRec?.inbound_balance).toBe('400.0000 RUB')
    expect(Number(afterRec?.decayed_clearing_vol)).toBe(6000000)

    // Негатив: пустой хэш Акта сверки и досрочное закрытие активного ребра
    await expect(transact(COOP, INTERCOOP, 'reconcile', {
      coopname: COOP,
      edge_key: edgeKey,
      expected_ledger_hash: h2,
      reconcile_act_hash: '0'.repeat(64),
      reconcile_act: makeSignedDoc(CHAIRMAN, defaultWif),
    })).rejects.toThrow(/INTERCOOP_RECONCILE_HASH_REQUIRED/)

    await expect(transact(COOP, INTERCOOP, 'closelink', {
      coopname: COOP,
      edge_key: edgeKey,
    })).rejects.toThrow(/INTERCOOP_INVALID_LINK_STATUS/)

    // 4. Выход через Совет (icsuspend) — closelink заблокирован до погашения 400 RUB
    await transact(COOP, INTERCOOP, 'proposesusp', {
      coopname: COOP,
      username: CHAIRMAN,
      edge_key: edgeKey,
      statement: makeSignedDoc(CHAIRMAN, defaultWif),
    })
    await approveLatestDecision(COOP, edgeKey, makeSignedDoc(CHAIRMAN, defaultWif))

    await expect(transact(COOP, INTERCOOP, 'closelink', {
      coopname: COOP,
      edge_key: edgeKey,
    })).rejects.toThrow(/INTERCOOP_OPEN_BALANCE_NONZERO/)

    // 5. Погашение оставшихся 400 RUB и закрытие связи (удаление строки из RAM)
    await expect(transact(COOP, INTERCOOP, 'settle', {
      coopname: COOP,
      edge_key: edgeKey,
      direction: IntercoopContract.ObligationDirection.INBOUND,
      amount: '500.0000 RUB',
      settlement_hash: generateRandomSHA256(),
    })).rejects.toThrow(/INTERCOOP_SETTLE_AMOUNT_EXCEEDS_BALANCE/)

    await transact(COOP, INTERCOOP, 'settle', {
      coopname: COOP,
      edge_key: edgeKey,
      direction: IntercoopContract.ObligationDirection.INBOUND,
      amount: '400.0000 RUB',
      settlement_hash: generateRandomSHA256(),
    })

    await transact(COOP, INTERCOOP, 'closelink', {
      coopname: COOP,
      edge_key: edgeKey,
    })

    expect(await getLink(COOP, edgeKey)).toBeUndefined()
  }, 240_000)
})

describe.runIf(IS_THREE_COOP)('Федерация v4.0 — сквозной стенд three-coop, @coopenomics/intercoop-probe и 20 NFR (99D-11)', () => {
  let env: ThreeCoopEnv
  let ctx: ThreeCoopRunContext

  beforeAll(async () => {
    env = new ThreeCoopEnv()
    await env.init()
  }, 120_000)

  it('Сценарий 1: взаимное членство (1 и 2 подсети COOPOS), ANO_SIGNED/PINNED_CUSTOM, Уровень 2, авто-degraded/active, auth 401 и /metrics (FR1–FR14, NFR9, NFR12, NFR14, NFR17–NFR20)', async () => {
    ctx = await runScenario1MembershipAndAttestation(env)
  }, 300_000)

  it('Сценарий 2: равная репликация в замкнутом цикле графа A-C-B-A (0 петель), замер NFR1 (< 1 с/переход, < 3 с на A→C→B) и локальный фильтр витрины FR18', async () => {
    await runScenario2ReplicationAndFilter(env, ctx)
  }, 240_000)

  it('Сценарий 3: сквозная операция A → C → B (HoldTicket 3 подписи, Заявление 1110, SOVIET_ROBOT_PORT, sendCommand, котировка 1:1, NFR2 < 3 с)', async () => {
    await runScenario3EndToEndThreeHop(env, ctx)
  }, 240_000)

  it('Сценарий 4: конкурентная гонка 20 параллельных заявок Reserve на остаток 1 (0 двойных заказов, атомарный UPDATE < 200 мс, NFR2, NFR6)', async () => {
    await runScenario4ConcurrentRace(env)
  }, 240_000)

  it('Сценарий 5: аварийный INTERCOOP_HOLD_EXPIRED после локальной фиксации → компенсация вперёд с возвратом паевого взноса (FR24, NFR6)', async () => {
    await runScenario5HoldExpiredCompensation(env)
  }, 240_000)

  it('Сценарий 6: пауза coopc решением Совета → 0 % отказов (NFR5), мгновенный обход A → B и возврат после возобновления (FR7, FR19, FR20)', async () => {
    await runScenario6PauseBypassAndResume(env, ctx)
  }, 240_000)

  it('Сценарий 7: разрыв связи старше горизонта компактизации (410 Gone) → автоматическое восстановление через /intercoop/snapshot с 0 потерь (FR17, NFR4, NFR15)', async () => {
    await runScenario7Compaction410AndSnapshot(env, ctx)
  }, 240_000)

  it('Сценарий 8: DoS-нагрузка Reserve (50 активных HoldTicket, 60/мин, 5/10 мин → авто-degraded intercoop::setdegraded, NFR13)', async () => {
    await runScenario8DosProtection(env, ctx)
  }, 300_000)

  it('Сценарий 9: встречный клиринг, сверка Hₙ, искусственный INTERCOOP_LEDGER_HASH_MISMATCH (блокировка периода NFR7), единый Акт сверки, погашение и выход suspended (NFR8)', async () => {
    await runScenario9ClearingReconciliationAndExit(env, ctx)
  }, 300_000)

  it('Сценарий 10: аудит перехваченного межузлового трафика (0 ПДн, NFR10), изоляция контейнеров (NFR11) и микробенчмарк < 50 мс (NFR3)', async () => {
    await runScenario10SecurityAuditAndBenchmark(env)
  }, 180_000)
})
