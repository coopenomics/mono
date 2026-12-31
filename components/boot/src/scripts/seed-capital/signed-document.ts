/**
 * Подписанный документ2 для фаз seed-capital.
 *
 * Контракты сверяют подпись с ключом аккаунта подписанта
 * (`verify_signer_keys_or_fail`), поэтому фиксированный ключ из старых
 * тестовых фикстур больше не подходит: `ant` подписывает ключом стенда
 * (`EOSIO_PRV_KEY`), остальные фикстуры — своим WIF из
 * `components/docs-harness/state/participants/<username>.json`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ecc from 'eosjs-ecc'
import { computeSignedHash } from '../../utils/signedHash'
import { buildDocumentHashes } from '../../utils/documentMeta'

const here = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(here, '../../../../..')
const STATE_DIR = path.join(REPO_ROOT, 'components/docs-harness/state/participants')

export const FAKE_DOCUMENT_HASH = '157192b276da23cc84ab078fc8755c051c5f0430bf4802e55718221e6b76c777'
const SIGNED_AT = '2025-05-14T12:22:26'

function keyOf(signer: string): string {
  if (signer === 'ant') {
    const wif = process.env.EOSIO_PRV_KEY
    if (!wif) throw new Error('EOSIO_PRV_KEY не задан — нечем подписать документ за ant')
    return wif
  }
  const file = path.join(STATE_DIR, `${signer}.json`)
  if (!fs.existsSync(file)) {
    throw new Error(`Нет фикстуры ${file} — нечем подписать документ за ${signer}`)
  }
  const fixture = JSON.parse(fs.readFileSync(file, 'utf8')) as { wif?: string }
  if (!fixture.wif) throw new Error(`В фикстуре ${file} нет wif — нечем подписать документ за ${signer}`)
  return fixture.wif
}

export function signedDocumentBy(signer: string, hash = FAKE_DOCUMENT_HASH) {
  const wif = keyOf(signer)
  const meta = '{}'
  const { hash: documentHash, meta_hash } = buildDocumentHashes(meta, hash, '1.0.0')
  const signed_hash = computeSignedHash(documentHash, SIGNED_AT)
  return {
    version: '1.0.0',
    hash: documentHash,
    doc_hash: hash,
    meta_hash,
    meta,
    signatures: [{
      id: 1,
      signed_hash,
      signer,
      public_key: ecc.privateToPublic(wif),
      signature: ecc.signHash(signed_hash, wif),
      signed_at: SIGNED_AT,
      meta: '{}',
    }],
  }
}

/** Несколько подписей одним документом2: каждая — ключом своего аккаунта. */
export function signedDocumentByMany(signers: string[], hash = FAKE_DOCUMENT_HASH) {
  const signatures = signers.map((signer, index) => ({
    ...signedDocumentBy(signer, hash).signatures[0],
    id: index + 1,
  }))
  const { hash: documentHash, meta_hash } = buildDocumentHashes('{}', hash, '1.0.0')
  return {
    version: '1.0.0',
    hash: documentHash,
    doc_hash: hash,
    meta_hash,
    meta: '{}',
    signatures,
  }
}

/** Публичный ключ аккаунта-фикстуры: для сверки активного ключа в цепи. */
export function publicKeyOf(signer: string): string {
  return ecc.privateToPublic(keyOf(signer))
}

export interface RestorableKey { username: string; publicKey: string }

/** Временно возвращает пользователям ключи фикстур (после входа по паролю цепь держит новый ключ). */
export async function activateFixtureKeys(blockchain: any, usernames: string[]): Promise<RestorableKey[]> {
  const restores: RestorableKey[] = []
  for (const username of usernames) {
    const expected = publicKeyOf(username)
    const account = await blockchain.api.read.getAccount(username) as {
      permissions?: Array<{ perm_name?: string, required_auth?: { keys?: Array<{ key?: string }> } }>
    }
    const active = account.permissions?.find((p) => p.perm_name === 'active')
    const keys = (active?.required_auth?.keys ?? []).map((k) => k.key).filter(Boolean) as string[]
    if (keys.includes(expected)) continue
    const previous = keys.find((k) => k !== expected) ?? keys[0]
    if (!previous) continue
    // console.error нужен, чтобы печать ключей шла в лог фазы, а не в stdout
    console.error(`[seed-capital] ${username}: ключ сменён входом по паролю — временно возвращаю ключ фикстуры`)
    await blockchain.changeKey({ coopname: 'voskhod', changer: 'voskhod', username, public_key: expected })
    restores.push({ username, publicKey: previous })
  }
  return restores
}

export async function restoreFixtureKeys(blockchain: any, restores: RestorableKey[]): Promise<void> {
  for (const { username, publicKey } of restores) {
    console.error(`[seed-capital] ${username}: возвращаю ключ пайщика после подписания`)
    await blockchain.changeKey({ coopname: 'voskhod', changer: 'voskhod', username, public_key: publicKey })
  }
}

export async function withFixtureKeys<T>(blockchain: any, usernames: string[], fn: () => Promise<T>): Promise<T> {
  const restores = await activateFixtureKeys(blockchain, usernames)
  try {
    return await fn()
  } finally {
    await restoreFixtureKeys(blockchain, restores)
  }
}
