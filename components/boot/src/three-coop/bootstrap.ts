/* eslint-disable node/prefer-global/process */
/**
 * Инициализация стенда three-coop (99D-11):
 *  - Развёртывание двух независимых блокчейн-подсетей COOPOS (`node-subnet1`, `node-subnet2`)
 *    с разными `chain_id`.
 *  - Создание трёх независимых кооперативов: `coopa` и `coopc` в Подсети 1, `coopb` в Подсети 2,
 *    каждый со своим Советом, председателем, бухгалтером, пайщиком и ключами.
 *  - Снятие реальных `get_code_hash` контрактов с обеих подсетей и выпуск подписанного ключом АНО
 *    манифеста совместимости `compatibility-manifest.json` на зеркало `traffic-tap:9110`.
 *  - Засев PostgreSQL (статус, пользователи, зашифрованный vault, `federation`, `organization`, `vars`).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import axios from 'axios'
import { Client } from 'pg'
import { PrivateKey } from 'eosjs/dist/eosjs-key-conversions'
import { Generator, PostgresFactoryStorage } from '@coopenomics/docs-factory'
import { IntercoopContract } from 'cooptypes'
import Blockchain from '../blockchain'
import config from '../configs'
import { generateRandomSHA256 } from '../utils/randomHash'
import { sleep } from '../utils'
import { CooperativeClass } from '../init/cooperative'
import { syncDrafts } from '../init/drafts'
import { signProgramAgreement } from '../init/sign-program-agreement'
import { fakeDocument, signedDocument } from '../tests/shared/fakeDocument'
import { walletDraftId, walletProgramId } from '../tests/capital/consts'
import { subscriberIdentity } from '../subscriber-identity'
import type { Account, Contract } from '../types'

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const STATE_DIR = path.join(ROOT_DIR, '.three-coop')
const SERVER_SECRET = process.env.THREE_COOP_SERVER_SECRET || 'SECRET'
const PG_PASSWORD = process.env.THREE_COOP_PG_PASSWORD || 'postgres!23!23'
const DEFAULT_WIF = process.env.EOSIO_PRV_KEY || '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'
const DEFAULT_PUB = process.env.EOSIO_PUB_KEY || 'EOS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV'
const MANIFEST_MIRROR_URL = process.env.THREE_COOP_MANIFEST_PUT_URL || 'http://127.0.0.1:19110/manifest.json'
const CORE_ATTESTED_CONTRACTS = ['intercoop', 'registrator', 'soviet', 'wallet', 'ledger2'] as const

interface CoopSpec {
  coopname: string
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
  pgPort: number
  apiPort: number
  orchPort: number
  tapUrl: string
  rpcUrlInsideDocker: string
  rpcUrlHost: string
}

const COOPS: CoopSpec[] = [
  {
    coopname: 'coopa',
    shortName: 'ПК «Альфа»',
    fullName: 'Потребительский кооператив «Альфа»',
    inn: '7701000001',
    ogrn: '1247700000001',
    chairman: 'chaira',
    chairmanEmail: 'chairman.coopa@example.com',
    accountant: 'acca',
    accountantEmail: 'accountant.coopa@example.com',
    member: 'mema',
    memberEmail: 'member.coopa@example.com',
    subnet: 1,
    pgPort: 15501,
    apiPort: 12991,
    orchPort: 14101,
    tapUrl: 'http://traffic-tap:9101',
    rpcUrlInsideDocker: 'http://node-subnet1:8888',
    rpcUrlHost: 'http://127.0.0.1:18881',
  },
  {
    coopname: 'coopc',
    shortName: 'ПК «Содружество» (Транзит)',
    fullName: 'Системный потребительский кооператив «Содружество»',
    inn: '7701000003',
    ogrn: '1247700000003',
    chairman: 'chairc',
    chairmanEmail: 'chairman.coopc@example.com',
    accountant: 'accc',
    accountantEmail: 'accountant.coopc@example.com',
    member: 'memc',
    memberEmail: 'member.coopc@example.com',
    subnet: 1,
    pgPort: 15502,
    apiPort: 12992,
    orchPort: 14102,
    tapUrl: 'http://traffic-tap:9102',
    rpcUrlInsideDocker: 'http://node-subnet1:8888',
    rpcUrlHost: 'http://127.0.0.1:18881',
  },
  {
    coopname: 'coopb',
    shortName: 'ПК «Бета»',
    fullName: 'Потребительский кооператив «Бета»',
    inn: '7701000002',
    ogrn: '1247700000002',
    chairman: 'chairb',
    chairmanEmail: 'chairman.coopb@example.com',
    accountant: 'accb',
    accountantEmail: 'accountant.coopb@example.com',
    member: 'memb',
    memberEmail: 'member.coopb@example.com',
    subnet: 2,
    pgPort: 15503,
    apiPort: 12993,
    orchPort: 14103,
    tapUrl: 'http://traffic-tap:9103',
    rpcUrlInsideDocker: 'http://node-subnet2:8888',
    rpcUrlHost: 'http://127.0.0.1:18882',
  },
]

/** Каноническая JCS-сериализация (RFC 8785) для JSON-объектов с детерминированной сортировкой ключей. */
function canonicalJcs(value: unknown): string {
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

function encryptVaultWif(wif: string): string {
  const key = crypto.createHash('sha256').update(SERVER_SECRET).digest()
  const iv = crypto.randomBytes(16)
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv)
  let encrypted = cipher.update(wif, 'utf8', 'hex')
  encrypted += cipher.final('hex')
  return `${iv.toString('hex')}:${encrypted}`
}

function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex')
}

function parseNetwork(url: string) {
  const u = new URL(url)
  return {
    name: `subnet-${u.port}`,
    protocol: u.protocol.replace(':', ''),
    host: u.hostname,
    port: u.port ? `:${u.port}` : '',
  }
}

async function bootSubnetChain(rpcUrl: string, label: string): Promise<{ blockchain: Blockchain, chainId: string }> {
  console.log(`\n══ [${label}] Инициализация подсети COOPOS на ${rpcUrl} ══`)
  const blockchain = new Blockchain(parseNetwork(rpcUrl), [DEFAULT_WIF])
  await blockchain.update_pass_instance()

  const info = await blockchain.getInfo()
  const chainId = String(info.chain_id).toLowerCase()
  console.log(`  chain_id = ${chainId}`)

  for (const account of config.accounts) {
    const { name, ownerPublicKey, activePublicKey } = account as Account
    await blockchain.createStandartAccount(
      'eosio',
      name,
      ownerPublicKey || DEFAULT_PUB,
      activePublicKey || DEFAULT_PUB,
    )
  }

  try {
    await axios.post(`${rpcUrl}/v1/producer/schedule_protocol_feature_activations`, {
      protocol_features_to_activate: [
        '0ec7e080177b2c02b278d5088611686b49d739925a92d9bfcacd7fc6b74053bd',
      ],
    })
  }
  catch (err: any) {
    console.log(`  preactivate note: ${err?.message ?? err}`)
  }

  // timing: backoff — nodeos применяет preactivate и setcode по блокам (0.5 с/блок)
  await sleep(1500)

  const bios = config.contracts.find(el => el.name === 'eosio.boot') as Contract
  await blockchain.setContract(bios)
  await sleep(2000)

  for (const feature of config.features) {
    await blockchain.activateFeature(feature)
  }
  await sleep(2000)

  for (const contract of config.contracts.filter(el => el.name !== 'eosio.boot')) {
    await blockchain.setContract(contract)
  }
  await sleep(6000)

  await blockchain.createToken({ issuer: 'eosio', maximum_supply: config.token.max_supply })
  await sleep(1500)
  for (const allocation of config.allocations) {
    await blockchain.issueToken({ to: allocation.to, quantity: allocation.quantity, memo: '' })
  }
  await sleep(1500)

  for (const account of config.accounts.filter(el => !!el.code_permissions_to)) {
    for (const permissionTo of account.code_permissions_to ?? []) {
      await blockchain.updateAccountPermissionsToCode(account.name, permissionTo)
    }
  }
  for (const account of config.accounts.filter(el => !!el.delegate_active_to)) {
    await blockchain.delegateActiveTo(account.name, account.delegate_active_to as string)
  }
  for (const account of config.accounts.filter(el => !!el.cert_public_key)) {
    await blockchain.setCertPermission(account.name, account.cert_public_key as string)
  }
  await sleep(1000)

  await blockchain.initSystem({ version: 0, core: `${config.token.precision},${config.token.symbol}` })
  await sleep(1000)
  await blockchain.initEmission({
    init_supply: config.emission.left_border,
    tact_duration: config.emission.tact_duration,
    emission_factor: config.emission.emission_factor,
  })
  await sleep(1500)
  await blockchain.initPowerup({
    args: {
      powerup_days: config.powerup.days,
      min_powerup_fee: config.powerup.min_powerup,
    },
  })
  await sleep(1500)

  await blockchain.setRamGrant({
    threshold_percent: 70,
    grant_bytes: 512 * 1024,
    check_interval_sec: 3600,
    contracts: config.contracts
      .map((c: { target: string }) => c.target)
      .filter((target: string) => !target.startsWith('eosio')),
  })
  await sleep(1500)

  await syncDrafts(blockchain)

  await blockchain.powerup({
    payer: 'eosio',
    receiver: config.provider,
    days: config.powerup.days,
    payment: `10000.0000 ${config.token.symbol}`,
    transfer: true,
  })
  await blockchain.transfer({
    from: 'eosio',
    to: config.provider,
    quantity: `1000.0000 ${config.token.symbol}`,
    memo: '',
  })

  // Регистрируем председателя и совет ведущего кооператива (voskhod), чтобы создать программы
  await blockchain.addUser({
    coopname: config.provider,
    referer: '',
    username: 'ant',
    type: 'individual',
    created_at: '2026-01-15T10:00:00',
    initial: '100.0000 RUB',
    minimum: '200.0000 RUB',
    spread_initial: true,
    meta: 'Оператор подсети',
    registration_hash: generateRandomSHA256(),
  })
  await blockchain.changeKey({
    coopname: config.provider,
    changer: config.provider,
    username: 'ant',
    public_key: DEFAULT_PUB,
  })
  await blockchain.createBoard({
    coopname: config.provider,
    username: 'ant',
    type: 'soviet',
    members: [{
      username: 'ant',
      is_voting: true,
      position_title: 'Председатель совета',
      position: 'chairman',
    }],
    name: 'Совет оператора',
    description: 'Совет оператора подсети',
  })
  const coopHelper = new CooperativeClass(blockchain)
  await coopHelper.createPrograms(config.provider)

  console.log(`✓ [${label}] Базовая инфраструктура развёрнута`)
  return { blockchain, chainId }
}

async function setupCooperativeOnChain(blockchain: Blockchain, spec: CoopSpec): Promise<void> {
  console.log(`▸ Регистрация кооператива ${spec.coopname} (подсеть ${spec.subnet})...`)
  const regHash = generateRandomSHA256()
  const stmt = signedDocument(regHash)
  stmt.signatures = stmt.signatures.map(sig => ({ ...sig, signer: spec.coopname }))

  // Регистрируем кооператив как пайщика-организацию ведущего узла (voskhod),
  // чтобы он сразу мог подписывать соглашения ЦПП и получать стартовые AXON.
  await blockchain.addUser({
    coopname: config.provider,
    referer: '',
    username: spec.coopname,
    type: 'organization',
    created_at: '2026-01-15T10:00:00',
    initial: '100.0000 RUB',
    minimum: '300.0000 RUB',
    spread_initial: true,
    meta: `Кооператив ${spec.shortName}`,
    registration_hash: regHash,
  })
  await blockchain.changeKey({
    coopname: config.provider,
    changer: config.provider,
    username: spec.coopname,
    public_key: DEFAULT_PUB,
  })

  await blockchain.registerCooperative({
    username: spec.coopname,
    coopname: spec.coopname,
    params: {
      is_cooperative: true,
      coop_type: 'conscoop',
      announce: `${spec.coopname}.three-coop.test`,
      description: spec.fullName,
      initial: '100.0000 RUB',
      minimum: '300.0000 RUB',
      org_initial: '1000.0000 RUB',
      org_minimum: '3000.0000 RUB',
    },
    document: stmt as any,
  })

  await blockchain.preInit({
    coopname: spec.coopname,
    username: config.provider,
    status: 'active',
  })

  await blockchain.updateAccountPermissionsToCode(spec.coopname, 'registrator')
  await signProgramAgreement(blockchain, config.provider, spec.coopname, walletProgramId, walletDraftId, fakeDocument)

  await blockchain.transfer({
    from: 'eosio',
    to: spec.coopname,
    quantity: '500.0000 AXON',
    memo: `стартовые средства ${spec.coopname}`,
  })
  await blockchain.powerup({
    payer: 'eosio',
    receiver: spec.coopname,
    days: 1,
    payment: '100.0000 AXON',
    transfer: true,
  })

  // Регистрируем председателя, бухгалтера и пайщика-физлицо
  for (const username of [spec.chairman, spec.accountant, spec.member]) {
    await blockchain.addUser({
      coopname: spec.coopname,
      referer: '',
      username,
      type: 'individual',
      created_at: '2026-01-15T10:00:00',
      initial: '100.0000 RUB',
      minimum: '300.0000 RUB',
      spread_initial: true,
      meta: `Пайщик ${spec.coopname}`,
      registration_hash: generateRandomSHA256(),
    })
    await blockchain.changeKey({
      coopname: spec.coopname,
      changer: spec.coopname,
      username,
      public_key: DEFAULT_PUB,
    })
  }

  // Совет кооператива (1 член — председатель; контракты собраны в режиме test)
  await blockchain.createBoard({
    coopname: spec.coopname,
    username: spec.chairman,
    type: 'soviet',
    members: [{
      username: spec.chairman,
      is_voting: true,
      position_title: 'Председатель совета',
      position: 'chairman',
    }],
    name: `Совет ${spec.shortName}`,
    description: `Совет ${spec.fullName}`,
  })

  // Программы ЦПП кооператива (создаются после совета)
  const coopHelper = new CooperativeClass(blockchain)
  await coopHelper.createPrograms(spec.coopname)

  // Подписываем соглашение ЦПП Кошелька для участников
  for (const username of [spec.chairman, spec.accountant, spec.member]) {
    await signProgramAgreement(blockchain, spec.coopname, username, walletProgramId, walletDraftId, fakeDocument)
  }

  console.log(`✓ Кооператив ${spec.coopname} настроен в цепи (председатель: ${spec.chairman})`)
}

async function seedCoopPostgres(spec: CoopSpec): Promise<void> {
  const conn = {
    host: '127.0.0.1',
    port: spec.pgPort,
    user: 'postgres',
    password: PG_PASSWORD,
    database: spec.coopname,
  }
  const client = new Client(conn)
  await client.connect()
  try {
    await client.query(
      `INSERT INTO system_status (coopname, status) VALUES ($1, 'active')
       ON CONFLICT (coopname) DO UPDATE SET status = 'active', updated_at = CURRENT_TIMESTAMP`,
      [spec.coopname],
    )

    const users = [
      { username: spec.chairman, email: spec.chairmanEmail, role: 'chairman' },
      { username: spec.accountant, email: spec.accountantEmail, role: 'member' },
      { username: spec.member, email: spec.memberEmail, role: 'member' },
    ]
    for (const u of users) {
      const sub = subscriberIdentity(spec.coopname)
      await client.query(
        `INSERT INTO "users" (
           username, email, type, role, status, is_registered,
           has_account, is_email_verified, subscriber_id, subscriber_hash, created_at, updated_at
         ) VALUES ($1, $2, 'individual', $3, 'active', true, true, true, $4, $5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
         ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, status = 'active'`,
        [u.username, u.email, u.role, sub.subscriber_id, sub.subscriber_hash],
      )
    }

    await client.query(
      `INSERT INTO role_assignments (username, role_key, assigned_by, created_at)
       VALUES ($1, 'accountant', $2, CURRENT_TIMESTAMP)
       ON CONFLICT DO NOTHING`,
      [spec.accountant, spec.chairman],
    ).catch(() => undefined)

    await client.query(
      `INSERT INTO "vaults" (username, permission, wif, created_at, updated_at)
       VALUES ($1, 'active', $2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT (username, permission) DO UPDATE SET wif = EXCLUDED.wif, updated_at = CURRENT_TIMESTAMP`,
      [spec.coopname, encryptVaultWif(DEFAULT_WIF)],
    )

    await client.query(
      `INSERT INTO "extensions" (name, enabled, config, schema_version, created_at, updated_at)
       VALUES ('federation', true, '{}', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT (name) DO UPDATE SET enabled = true, updated_at = CURRENT_TIMESTAMP`,
    )
  }
  finally {
    await client.end()
  }

  // Сохраняем реквизиты организации и vars в хранилище фабрики документов (для /.well-known)
  process.env.BLOCKCHAIN_RPC = spec.rpcUrlHost
  const storage = new PostgresFactoryStorage({
    host: '127.0.0.1',
    port: spec.pgPort,
    user: 'postgres',
    password: PG_PASSWORD,
    database: spec.coopname,
  })
  const generator = new Generator()
  await generator.connect(storage)
  await generator.save('organization', {
    username: spec.coopname,
    type: 'coop',
    short_name: spec.shortName,
    full_name: spec.fullName,
    represented_by: {
      first_name: 'Иван',
      last_name: 'Иванов',
      middle_name: 'Иванович',
      position: 'Председатель',
      based_on: 'Решение собрания',
    },
    country: 'RU',
    city: 'Москва',
    fact_address: 'г. Москва, ул. Тестовая, д. 1',
    full_address: 'г. Москва, ул. Тестовая, д. 1',
    email: `contact@${spec.coopname}.example.com`,
    phone: '+79000000000',
    details: { inn: spec.inn, ogrn: spec.ogrn, kpp: '770101001' },
  } as any)
  await generator.save('vars', {
    coopname: spec.coopname,
    full_abbr: 'Потребительский кооператив',
    full_abbr_genitive: 'Потребительского кооператива',
    full_abbr_dative: 'Потребительскому кооперативу',
    short_abbr: 'ПК',
    website: `${spec.coopname}.example.com`,
    name: spec.shortName,
    confidential_link: `${spec.coopname}.example.com/privacy`,
    confidential_email: `privacy@${spec.coopname}.example.com`,
    contact_email: `contact@${spec.coopname}.example.com`,
    passport_request: 'no',
    wallet_agreement: { protocol_number: '1', protocol_day_month_year: '10 апреля 2026 г.' },
    signature_agreement: { protocol_number: '1', protocol_day_month_year: '10 апреля 2026 г.' },
    privacy_agreement: { protocol_number: '1', protocol_day_month_year: '10 апреля 2026 г.' },
    user_agreement: { protocol_number: '1', protocol_day_month_year: '10 апреля 2026 г.' },
    participant_application: { protocol_number: '1', protocol_day_month_year: '10 апреля 2026 г.' },
    deleted: false,
    block_num: 1,
  } as any)
  // Сохраняем карточку председателя (требуется некоторым запросам профиля)
  await generator.save('individual', {
    username: spec.chairman,
    first_name: 'Иван',
    last_name: 'Иванов',
    middle_name: 'Иванович',
    birthdate: '1990/04/01',
    phone: '+79000000001',
    email: spec.chairmanEmail,
    full_address: 'г. Москва, ул. Тестовая, д. 1',
    passport: {
      series: 7122,
      number: 112233,
      issued_by: 'отделом УФМС по г. Москва',
      issued_at: '2010/05/10',
      code: '111-232',
    },
  } as any)
  console.log(`✓ PostgreSQL ${spec.coopname} (порт ${spec.pgPort}) засеян`)
}

async function fetchCodeHash(rpcUrl: string, accountName: string): Promise<string> {
  const res = await axios.post(`${rpcUrl}/v1/chain/get_code_hash`, { account_name: accountName })
  const hash = String(res.data?.code_hash ?? '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(hash) || /^0+$/.test(hash)) {
    throw new Error(`Invalid code_hash for ${accountName} on ${rpcUrl}: ${hash}`)
  }
  return hash
}

function buildSignedAnoManifest(
  codeHashesByContract: Record<string, string[]>,
  anoWif: string,
  version = 1,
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
      interprobe: {
        allowed_dto_versions: ['1.0'],
        contracts: {},
      },
      marketplace: {
        allowed_dto_versions: ['1.0'],
        contracts: {},
      },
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
  const signature = key.sign(Buffer.from(manifestHash, 'hex'), false).toString()
  const signerPublicKey = key.getPublicKey().toString()

  return {
    manifest,
    manifest_hash: manifestHash,
    signature,
    signer_public_key: signerPublicKey,
  }
}

async function main() {
  const anoWif = process.env.THREE_COOP_ANO_WIF || DEFAULT_WIF
  const anoPubKey = PrivateKey.fromString(anoWif).getPublicKey().toString()

  const [sub1, sub2] = await Promise.all([
    bootSubnetChain('http://127.0.0.1:18881', 'Subnet 1 (coopa + coopc)'),
    bootSubnetChain('http://127.0.0.1:18882', 'Subnet 2 (coopb)'),
  ])

  if (sub1.chainId === sub2.chainId) {
    throw new Error(`Subnet 1 and Subnet 2 have identical chain_id (${sub1.chainId}) — genesis files must differ!`)
  }

  await setupCooperativeOnChain(sub1.blockchain, COOPS[0])
  await setupCooperativeOnChain(sub1.blockchain, COOPS[1])
  await setupCooperativeOnChain(sub2.blockchain, COOPS[2])

  const hashesMap: Record<string, string[]> = {}
  for (const contractName of CORE_ATTESTED_CONTRACTS) {
    const [h1, h2] = await Promise.all([
      fetchCodeHash('http://127.0.0.1:18881', contractName),
      fetchCodeHash('http://127.0.0.1:18882', contractName),
    ])
    hashesMap[contractName] = [h1, h2]
  }
  const signedManifest = buildSignedAnoManifest(hashesMap, anoWif, 1)

  await axios.put(MANIFEST_MIRROR_URL, signedManifest, {
    headers: { 'content-type': 'application/json' },
  })
  console.log(`✓ Подписанный манифест АНО v1 загружен на зеркало (hash=${signedManifest.manifest_hash})`)

  for (const coop of COOPS) {
    await seedCoopPostgres(coop)
  }

  const state = {
    subnet1_chain_id: sub1.chainId,
    subnet2_chain_id: sub2.chainId,
    ano_wif: anoWif,
    ano_pubkey: anoPubKey,
    default_wif: DEFAULT_WIF,
    default_pub: DEFAULT_PUB,
    server_secret: SERVER_SECRET,
    pg_password: PG_PASSWORD,
    manifest_hash: signedManifest.manifest_hash,
    manifest_url_docker: 'http://traffic-tap:9110/manifest.json',
    manifest_url_host: MANIFEST_MIRROR_URL,
    traffic_tap_control_url: 'http://127.0.0.1:19199',
    core_contract_hashes: hashesMap,
    intercoop_contract_name: IntercoopContract.contractName.production,
    coops: Object.fromEntries(
      COOPS.map(c => [
        c.coopname,
        {
          ...c,
          chainId: c.subnet === 1 ? sub1.chainId : sub2.chainId,
        },
      ]),
    ),
  }

  fs.mkdirSync(STATE_DIR, { recursive: true })
  fs.writeFileSync(path.join(STATE_DIR, 'bootstrap-state.json'), `${JSON.stringify(state, null, 2)}\n`)
  console.log('✓ bootstrap-state.json сохранён')
  process.exit(0)
}

main().catch((err) => {
  console.error('✗ three-coop bootstrap failed:', err)
  process.exit(1)
})
