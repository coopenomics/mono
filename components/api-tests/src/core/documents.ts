/**
 * Подпись документов ключом пайщика — тем же классом SDK, что у рабочего
 * стола. Первая подпись — id=1; вторая подпись поверх чужой (двухподписные
 * акты) — id=2 с агрегатом документа.
 */
import { createHash } from 'node:crypto'
import ecc from 'eosjs-ecc'
import { serializeDocumentMeta } from '@coopenomics/signing'
import type { Who } from './auth'
import { randomHash } from './chain'

export interface Signable { full_title?: string, html?: string, hash: string, meta: unknown, binary?: string }

export async function signDocument(wif: string, doc: unknown, account: string, id = 1, aggregates?: unknown[]): Promise<any> {
  const { Classes } = await import('@coopenomics/sdk')
  const signer: any = new Classes.Document(wif)
  return aggregates
    ? signer.signDocument(doc, account, id, aggregates)
    : signer.signDocument(doc, account, id)
}

/**
 * Мета документа. GraphQL отдаёт её скаляром JSON — объектом; прежде это была
 * строка, и наборы разбирали её JSON.parse.
 */
export function docMeta(meta: unknown): Record<string, any> {
  return typeof meta === 'string' ? JSON.parse(meta) : (meta as Record<string, any>)
}

// ── Документы в формате цепи ───────────────────────────────────────────────

/** Дайджест подписи документа по канону контрактов: sha256(hash_lower || signed_at). */
export function computeSignedHash(hash: string, signedAt: string): string {
  return createHash('sha256').update(hash.toLowerCase() + signedAt).digest('hex')
}

function signatures(hash: string, signers: Who[]) {
  const signedAt = new Date().toISOString().slice(0, 19)
  const signedHash = computeSignedHash(hash, signedAt)
  return signers.map((s, i) => ({
    id: i + 1,
    signed_hash: signedHash,
    signer: s.account,
    public_key: ecc.privateToPublic(s.wif),
    signature: ecc.signHash(signedHash, s.wif),
    signed_at: signedAt,
    meta: '{}',
  }))
}

/**
 * Документ в формате цепи, подписанный ключами участников. Контракт сверяет
 * подпись с ключом аккаунта подписанта — чужим ключом его не подписать.
 */
function documentHashes(metaJson: string, docHash: string) {
  const meta_hash = createHash('sha256').update(metaJson).digest('hex')
  const hash = createHash('sha256').update(meta_hash + docHash).digest('hex')
  return { meta_hash, hash }
}

function chainDocument(signers: Who[], hash: string, meta: string, metaValue: unknown) {
  const { meta_hash, hash: documentHash } = documentHashes(meta, hash)
  return {
    version: '1.0.0',
    hash: documentHash,
    doc_hash: hash,
    meta_hash,
    meta: metaValue,
    signatures: signatures(documentHash, signers),
  }
}

export function chainDoc(signers: Who[], hash = randomHash()) {
  return chainDocument(signers, hash, '{}', '{}')
}

/** Тот же документ в формате входа GraphQL (мета — объект). */
export function apiDoc(signers: Who[], hash = randomHash()) {
  return chainDocument(signers, hash, '{}', {})
}

/** Подписанный SDK документ — в цепь (мета строкой, по которой подписан meta_hash). */
export function toChainDoc(signed: any) {
  return { ...signed, meta: serializeDocumentMeta(signed.meta, signed.version) }
}
