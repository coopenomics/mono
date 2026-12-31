/* eslint-disable node/prefer-global/process */
/**
 * Клиент и помощники сквозного стенда `three-coop` (99D-11):
 * работа с двумя независимыми блокчейн-подсетями COOPOS, GraphQL API трёх контроллеров,
 * контейнерным приложением `@coopenomics/intercoop-probe` (через orchestrator),
 * подписанными HTTP-запросами `intercoop` v1, PostgreSQL и прокси `traffic-tap`.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import axios from 'axios'
import { Client } from 'pg'
import { PrivateKey } from 'eosjs/dist/eosjs-key-conversions'
import { Generator, PostgresFactoryStorage } from '@coopenomics/docs-factory'
import { IntercoopContract, RegistratorContract, SovietContract } from 'cooptypes'
import Blockchain from '../../blockchain'
import { signProgramAgreement } from '../../init/sign-program-agreement'
import { walletDraftId, walletProgramId } from '../capital/consts'
import { generateRandomSHA256 } from '../../utils/randomHash'
import { computeSignedHash } from '../../utils/signedHash'

export type CoopName = 'coopa' | 'coopc' | 'coopb'

export interface CoopNodeInfo {
  coopname: CoopName
  shortName: string
  fullName: string
  inn: string
  ogrn: string
  chairman: string
  chairmanEmail: string
  accountant: string
  accountantEmail: string
  member: string
  memberEmail: string
  subnet: 1 | 2
  chainId: string
  pgPort: number
  apiPort: number
  orchPort: number
  tapUrl: string
  rpcUrlInsideDocker: string
  rpcUrlHost: string
}

export interface ThreeCoopState {
  subnet1_chain_id: string
  subnet2_chain_id: string
  ano_wif: string
  ano_pubkey: string
  default_wif: string
  default_pub: string
  server_secret: string
  pg_password: string
  manifest_hash: string
  manifest_url_docker: string
  manifest_url_host: string
  traffic_tap_control_url: string
  core_contract_hashes: Record<string, string[]>
  intercoop_contract_name: string
  coops: Record<CoopName, CoopNodeInfo>
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex')
}

export function edgeKeyOf(chainId: string, account: string): string {
  return sha256Hex(`${chainId.toLowerCase()}:${account.toLowerCase()}`)
}

/** RFC 8785 JCS-сериализация (сортировка ключей объектов). */
export function canonicalJcs(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalJcs(item)).join(',')}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter(k => obj[k] !== undefined)
    .sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJcs(obj[k])}`).join(',')}}`
}

export function makeSignedChainDoc(signer: string, privateKeyWif: string, fixedHash?: string) {
  const key = PrivateKey.fromString(privateKeyWif)
  const hash = (fixedHash ?? generateRandomSHA256()).toLowerCase()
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

export function buildSignedManifest(
  codeHashesByContract: Record<string, string[]>,
  anoWif: string,
  version: number,
) {
  const coreContracts: Record<string, { allowed_code_hashes: string[] }> = {}
  for (const [name, hashes] of Object.entries(codeHashesByContract)) {
    coreContracts[name] = { allowed_code_hashes: [...new Set(hashes.map(h => h.toLowerCase()))] }
  }
  const manifest = {
    schema_version: '1.0' as const,
    version,
    issued_at: new Date().toISOString(),
    protocol_min: 1,
    protocol_max: 1,
    jurisdictions: {
      RU: { core_contracts: coreContracts },
      GLOBAL: { core_contracts: coreContracts },
    },
    apps: {
      interprobe: { allowed_dto_versions: ['1.0'], contracts: {} },
      marketplace: { allowed_dto_versions: ['1.0'], contracts: {} },
    },
    rules: [
      {
        id: 'core-intercoop-required',
        min_protocol_version: 1,
        requires_contracts: ['intercoop', 'registrator', 'soviet', 'wallet', 'ledger2'],
      },
    ],
  }
  const jcs = canonicalJcs(manifest)
  const manifestHash = sha256Hex(jcs)
  const key = PrivateKey.fromString(anoWif)
  return {
    manifest,
    manifest_hash: manifestHash,
    signature: key.sign(Buffer.from(manifestHash, 'hex'), false).toString(),
    signer_public_key: key.getPublicKey().toString(),
  }
}

export async function waitUntil<T>(
  label: string,
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 30_000,
  intervalMs = 400,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let lastError: unknown
  while (Date.now() < deadline) {
    try {
      const value = await check()
      if (value) return value
    }
    catch (err) {
      lastError = err
    }
    // timing: backoff — ожидание синхронизации цепи/проекции/репликации на стенде three-coop
    await new Promise(resolve => setTimeout(resolve, intervalMs))
  }
  const extra = lastError ? `; last error: ${lastError instanceof Error ? lastError.message : String(lastError)}` : ''
  throw new Error(`waitUntil timed out after ${timeoutMs}ms: ${label}${extra}`)
}

function parseRpcNetwork(rpcUrl: string) {
  const u = new URL(rpcUrl)
  return {
    name: `three-coop-${u.port}`,
    protocol: u.protocol.replace(':', ''),
    host: u.hostname,
    port: u.port ? `:${u.port}` : '',
  }
}

export class ThreeCoopEnv {
  readonly state: ThreeCoopState
  readonly subnet1: Blockchain
  readonly subnet2: Blockchain
  private readonly jwtCache = new Map<CoopName, string>()

  constructor(stateFile?: string) {
    const resolved = stateFile
      || process.env.THREE_COOP_STATE_FILE
      || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../.three-coop/bootstrap-state.json')
    this.state = JSON.parse(fs.readFileSync(resolved, 'utf8')) as ThreeCoopState
    this.subnet1 = new Blockchain(parseRpcNetwork(this.state.coops.coopa.rpcUrlHost), [this.state.default_wif])
    this.subnet2 = new Blockchain(parseRpcNetwork(this.state.coops.coopb.rpcUrlHost), [this.state.default_wif])
  }

  async init(): Promise<void> {
    await Promise.all([
      this.subnet1.update_pass_instance(),
      this.subnet2.update_pass_instance(),
    ])
  }

  coop(name: CoopName): CoopNodeInfo {
    return this.state.coops[name]
  }

  chainFor(name: CoopName): Blockchain {
    return this.coop(name).subnet === 1 ? this.subnet1 : this.subnet2
  }

  async transact(coopName: CoopName, actor: string, account: string, action: string, data: Record<string, unknown>) {
    const bc = this.chainFor(coopName)
    return bc.api.transact(
      {
        actions: [{
          account,
          name: action,
          authorization: [{ actor, permission: 'active' }],
          data,
        }],
      },
      { blocksBehind: 3, expireSeconds: 30 },
    )
  }

  async getChainLink(coopName: CoopName, peerChainId: string, peerAccount: string) {
    const bc = this.chainFor(coopName)
    const rows = await bc.getTableRows(
      IntercoopContract.contractName.production,
      coopName,
      IntercoopContract.Tables.Links.tableName,
      100,
    ) as any[]
    const expectedKey = edgeKeyOf(peerChainId, peerAccount)
    return rows.find(r => String(r.edge_key).toLowerCase() === expectedKey)
  }

  async approveLatestSovietDecision(coopName: CoopName, filterHash?: string): Promise<number> {
    const bc = this.chainFor(coopName)
    const chairman = this.coop(coopName).chairman
    const rows = await bc.getTableRows(
      SovietContract.contractName.production,
      coopName,
      'decisions',
      200,
    ) as any[]
    const matching = filterHash
      ? rows.filter(r => String(r.batch_id).toLowerCase() === filterHash.toLowerCase())
      : rows
    const decision = matching.sort((a, b) => Number(b.id) - Number(a.id))[0]
    if (!decision) {
      throw new Error(`No pending soviet decision found for ${coopName} (filter=${filterHash ?? 'any'})`)
    }
    const decisionId = Number(decision.id)
    const doc = makeSignedChainDoc(chairman, this.state.default_wif)

    await this.transact(coopName, chairman, SovietContract.contractName.production, 'votefor', {
      coopname: coopName,
      username: chairman,
      decision_id: decisionId,
      signed_at: doc.signatures[0].signed_at,
      signed_hash: doc.signatures[0].signed_hash,
      signature: doc.signatures[0].signature,
      public_key: doc.signatures[0].public_key,
    })
    await this.transact(coopName, chairman, SovietContract.contractName.production, 'authorize', {
      coopname: coopName,
      chairman,
      decision_id: decisionId,
      document: doc,
    })
    await this.transact(coopName, chairman, SovietContract.contractName.production, 'exec', {
      executer: chairman,
      coopname: coopName,
      decision_id: decisionId,
    })
    return decisionId
  }

  /**
   * Вступление организации `memberAccount` в кооператив `hostCoop`:
   *  - если аккаунт уже существует в картотеке подсети (`registrator::accounts`) — используется
   *    повторное вступление `registrator::reguser` + `ConfirmPayment` + решение Совета (FR3);
   *  - если аккаунта ещё нет в подсети — используется `addUser` + `changeKey`.
   */
  async enrollOrgInCoop(hostCoop: CoopName, memberAccount: CoopName): Promise<{ usedReguserRejoin: boolean, storages: string[] }> {
    const bc = this.chainFor(hostCoop)
    const participants = await bc.getTableRows(
      SovietContract.contractName.production,
      hostCoop,
      'participants',
      1,
      memberAccount,
      memberAccount,
    ) as any[]
    const alreadyMember = participants.some(p => p.username === memberAccount && p.status === 'accepted')

    const accounts = await bc.getTableRows(
      RegistratorContract.contractName.production,
      RegistratorContract.contractName.production,
      'accounts',
      1,
      memberAccount,
      memberAccount,
    ) as any[]
    const existsInAccounts = accounts.some(a => a.username === memberAccount)

    let usedReguserRejoin = false
    if (!alreadyMember) {
      const regHash = generateRandomSHA256()
      if (existsInAccounts) {
        usedReguserRejoin = true
        const stmt = makeSignedChainDoc(memberAccount, this.state.default_wif, regHash)
        await bc.registerUser({
          coopname: hostCoop,
          braname: '',
          username: memberAccount,
          type: 'organization',
          statement: stmt as any,
          registration_hash: regHash,
        })
        await bc.ConfirmPayment({
          coopname: hostCoop,
          income_hash: regHash,
        })
        await this.approveLatestSovietDecision(hostCoop, regHash)
      }
      else {
        await bc.addUser({
          coopname: hostCoop,
          referer: '',
          username: memberAccount,
          type: 'organization',
          created_at: '2026-01-15T10:00:00',
          initial: '100.0000 RUB',
          minimum: '300.0000 RUB',
          spread_initial: true,
          meta: `Организация-партнёр ${memberAccount}`,
          registration_hash: regHash,
        })
        await bc.changeKey({
          coopname: hostCoop,
          changer: hostCoop,
          username: memberAccount,
          public_key: this.state.default_pub,
        })
      }
    }

    const afterAcc = await bc.getTableRows(
      RegistratorContract.contractName.production,
      RegistratorContract.contractName.production,
      'accounts',
      1,
      memberAccount,
      memberAccount,
    ) as any[]
    const storages: string[] = Array.isArray(afterAcc[0]?.storages) ? afterAcc[0].storages : []
    return { usedReguserRejoin, storages }
  }

  /** Подписывает оферту ЦПП Кошелька (`wallet::signagree`) для организации-партнёра и возвращает `doc_hash`. */
  async signProgramOffer(hostCoop: CoopName, peerAccount: CoopName): Promise<string> {
    const bc = this.chainFor(hostCoop)
    const offerDoc = makeSignedChainDoc(peerAccount, this.state.default_wif)
    await signProgramAgreement(bc, hostCoop, peerAccount, walletProgramId, walletDraftId, offerDoc)
    return offerDoc.hash.toLowerCase()
  }

  async loginChairman(coopName: CoopName): Promise<string> {
    const cached = this.jwtCache.get(coopName)
    if (cached) return cached
    const node = this.coop(coopName)
    const info = await axios.get(`${node.rpcUrlHost}/v1/chain/get_info`)
    const now = String(info.data.head_block_time)
    const digest = sha256Hex(Buffer.from(now, 'utf8'))
    const sig = PrivateKey.fromString(this.state.default_wif)
      .sign(Buffer.from(digest, 'hex'), false)
      .toString()

    const resp = await axios.post(`http://127.0.0.1:${node.apiPort}/v1/graphql`, {
      query: 'mutation($d:LoginInput!){ login(data:$d){ tokens{ access{ token } } account{ username } } }',
      variables: { d: { email: node.chairmanEmail, now, signature: sig } },
    })
    if (resp.data?.errors?.length) {
      throw new Error(`GraphQL login failed for ${coopName}: ${JSON.stringify(resp.data.errors)}`)
    }
    const token = String(resp.data?.data?.login?.tokens?.access?.token ?? '')
    if (!token) throw new Error(`Empty JWT token for ${coopName}`)
    this.jwtCache.set(coopName, token)
    return token
  }

  async gql<T = any>(coopName: CoopName, query: string, variables?: Record<string, unknown>): Promise<T> {
    const node = this.coop(coopName)
    const token = await this.loginChairman(coopName)
    const resp = await axios.post(
      `http://127.0.0.1:${node.apiPort}/v1/graphql`,
      { query, variables },
      { headers: { Authorization: `Bearer ${token}` } },
    )
    if (resp.data?.errors?.length) {
      const msg = resp.data.errors.map((e: any) => e.message).join('; ')
      const err: any = new Error(`GraphQL error on ${coopName}: ${msg}`)
      err.graphQLErrors = resp.data.errors
      throw err
    }
    return resp.data.data as T
  }

  async probe<T = any>(
    coopName: CoopName,
    method: 'GET' | 'POST' | 'PUT',
    subPath: string,
    body?: unknown,
  ): Promise<{ status: number, data: T }> {
    const node = this.coop(coopName)
    const clean = subPath.replace(/^\/+/, '')
    const url = `http://127.0.0.1:${node.orchPort}/v1/internal/app-public/coopenomics/intercoop-probe/probe/${clean}`
    const resp = await axios.request({
      url,
      method,
      data: body,
      headers: { 'server-secret': this.state.server_secret },
      validateStatus: () => true,
      timeout: 30_000,
    })
    return { status: resp.status, data: resp.data as T }
  }

  async signedIntercoopRequest<T = any>(params: {
    fromCoop: CoopName
    toCoop: CoopName
    method: 'GET' | 'POST'
    pathWithQuery: string
    body?: unknown
    timestampOverride?: string
    signatureOverride?: string
    wifOverride?: string
  }): Promise<{ status: number, data: T, headers: Record<string, string> }> {
    const from = this.coop(params.fromCoop)
    const to = this.coop(params.toCoop)
    const rawBody = params.body !== undefined ? JSON.stringify(params.body) : ''
    const timestamp = params.timestampOverride ?? new Date().toISOString()
    const bodyHash = sha256Hex(Buffer.from(rawBody, 'utf8'))
    const canonical = `${params.method.toUpperCase()}\n${params.pathWithQuery}\n${bodyHash}\n${timestamp}`
    const digest = sha256Hex(Buffer.from(canonical, 'utf8'))
    const wif = params.wifOverride ?? this.state.default_wif
    const signature = params.signatureOverride
      ?? PrivateKey.fromString(wif).sign(Buffer.from(digest, 'hex'), false).toString()

    const headers: Record<string, string> = {
      'X-Coop': from.coopname,
      'X-Chain': from.chainId,
      'X-Timestamp': timestamp,
      'X-Signature': signature,
    }
    if (params.body !== undefined) headers['Content-Type'] = 'application/json'

    const resp = await axios.request({
      url: `http://127.0.0.1:${to.apiPort}${params.pathWithQuery}`,
      method: params.method,
      data: params.body !== undefined ? rawBody : undefined,
      headers,
      validateStatus: () => true,
      timeout: 20_000,
    })
    return { status: resp.status, data: resp.data as T, headers }
  }

  async queryPg<T = any>(coopName: CoopName, sqlText: string, params: unknown[] = []): Promise<T[]> {
    const node = this.coop(coopName)
    const client = new Client({
      host: '127.0.0.1',
      port: node.pgPort,
      user: 'postgres',
      password: this.state.pg_password,
      database: coopName,
    })
    await client.connect()
    try {
      const res = await client.query(sqlText, params)
      return res.rows as T[]
    }
    finally {
      await client.end()
    }
  }

  /** Сохраняет черновик Заявления 1110 в `PgFactoryStorage` узла, чтобы `Commit` подписал его `countersignAsCoop`. */
  async storeStatement1110Draft(coopName: CoopName, holdId: string, itemKey: string): Promise<string> {
    const node = this.coop(coopName)
    process.env.BLOCKCHAIN_RPC = node.rpcUrlHost
    const html = `<article><h1>Заявление 1110 на межкооперативный заказ</h1><p>Резерв: ${holdId}</p><p>Позиция: ${itemKey}</p></article>`
    const htmlBuf = Buffer.from(html, 'utf8')
    const docHash = sha256Hex(htmlBuf)
    const storage = new PostgresFactoryStorage({
      host: '127.0.0.1',
      port: node.pgPort,
      user: 'postgres',
      password: this.state.pg_password,
      database: coopName,
    })
    const generator = new Generator()
    await generator.connect(storage)
    await storage.saveDocument({
      hash: docHash.toUpperCase(),
      meta_key: `intercoop:1110:${holdId}`,
      full_title: `Заявление 1110 (${holdId})`,
      html,
      meta: {
        title: `Заявление 1110 (${holdId})`,
        registry_id: 1110,
        coopname: coopName,
        hold_id: holdId,
        item_key: itemKey,
      } as any,
      binary: new Uint8Array(htmlBuf),
    })
    return docHash
  }

  async putManifest(signedManifest: unknown): Promise<void> {
    await axios.put(this.state.manifest_url_host, signedManifest, {
      headers: { 'content-type': 'application/json' },
    })
  }

  async tapGetAudit(): Promise<{ count: number, entries: any[] }> {
    const resp = await axios.get(`${this.state.traffic_tap_control_url}/audit`)
    return resp.data
  }

  async tapSetFault(coop: CoopName, mode: 'none' | 'block'): Promise<void> {
    await axios.post(`${this.state.traffic_tap_control_url}/fault`, { coop, mode })
  }

  /** Устанавливает двустороннюю активную связь между `a` и `b` и ждёт проекции `intercoop_links`. */
  async establishBilateralLink(params: {
    a: CoopName
    b: CoopName
    limitAmount: string
    manifestMode: 'ANO_SIGNED' | 'PINNED_CUSTOM'
    manifestHash: string
    enableProbeApp?: boolean
  }): Promise<{ edgeAtoB: string, edgeBtoA: string, offerHashA: string, offerHashB: string }> {
    const { a, b, limitAmount, manifestMode, manifestHash, enableProbeApp = true } = params
    const nodeA = this.coop(a)
    const nodeB = this.coop(b)
    const edgeAtoB = edgeKeyOf(nodeB.chainId, b)
    const edgeBtoA = edgeKeyOf(nodeA.chainId, a)

    await this.enrollOrgInCoop(a, b)
    await this.enrollOrgInCoop(b, a)
    const offerHashA = await this.signProgramOffer(a, b)
    const offerHashB = await this.signProgramOffer(b, a)

    const proposeMutation = `
      mutation($data: FederationProposeLinkInput!) {
        federationProposeLink(data: $data) { edgeKey status transactionId }
      }
    `
    await this.gql(a, proposeMutation, {
      data: {
        peerChainId: nodeB.chainId,
        peerAccount: b,
        endpointUrl: nodeB.tapUrl,
        peerRpcUrl: nodeB.rpcUrlInsideDocker,
        manifestMode,
        manifestHash,
        protocolMin: 1,
        protocolMax: 1,
        openBalanceLimitAmount: limitAmount,
        accountingUnit: 'RUB',
      },
    })
    await this.gql(b, proposeMutation, {
      data: {
        peerChainId: nodeA.chainId,
        peerAccount: a,
        endpointUrl: nodeA.tapUrl,
        peerRpcUrl: nodeA.rpcUrlInsideDocker,
        manifestMode,
        manifestHash,
        protocolMin: 1,
        protocolMax: 1,
        openBalanceLimitAmount: limitAmount,
        accountingUnit: 'RUB',
      },
    })

    await this.approveLatestSovietDecision(a, edgeAtoB)
    await this.approveLatestSovietDecision(b, edgeBtoA)

    await waitUntil(`link ${a}→${b} ACTIVE in PG`, async () => {
      const res = await this.gql(a, 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ edgeKey status } }', {
        d: { edgeKey: edgeAtoB },
      })
      return res.federationLink?.status === 'ACTIVE' ? res.federationLink : null
    }, 30_000)
    await waitUntil(`link ${b}→${a} ACTIVE in PG`, async () => {
      const res = await this.gql(b, 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ edgeKey status } }', {
        d: { edgeKey: edgeBtoA },
      })
      return res.federationLink?.status === 'ACTIVE' ? res.federationLink : null
    }, 30_000)

    if (enableProbeApp) {
      const enableMut = `
        mutation($data: FederationEnableAppInput!) {
          federationEnableApp(data: $data) { edgeKey status }
        }
      `
      await this.gql(a, enableMut, {
        data: { edgeKey: edgeAtoB, app: 'interprobe', dtoVersion: '1.0', offerDocHash: offerHashA },
      })
      await this.gql(b, enableMut, {
        data: { edgeKey: edgeBtoA, app: 'interprobe', dtoVersion: '1.0', offerDocHash: offerHashB },
      })
      await waitUntil(`app interprobe enabled on ${a}↔${b}`, async () => {
        const [la, lb] = await Promise.all([
          this.gql(a, 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ enabledApps } }', { d: { edgeKey: edgeAtoB } }),
          this.gql(b, 'query($d:FederationEdgeKeyInput!){ federationLink(data:$d){ enabledApps } }', { d: { edgeKey: edgeBtoA } }),
        ])
        return la.federationLink?.enabledApps?.includes('interprobe') && lb.federationLink?.enabledApps?.includes('interprobe')
      }, 25_000)
    }

    return { edgeAtoB, edgeBtoA, offerHashA, offerHashB }
  }
}
