import { createHash } from 'node:crypto'
import { Classes } from '@coopenomics/sdk'

/** sha256 hex нижним регистром — как считает подпись документов SDK. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/** Каноническая строка meta, по которой подписан meta_hash документа. */
export function serializeSignedMeta(meta: unknown, version?: string): string {
  return Classes.serializeDocumentMeta(meta, version)
}

/** Хэши подписанного документа от meta и doc_hash (в формуле SDK). */
export function buildDocumentHashes(meta: unknown, docHash: string, version = '1.0.0') {
  const metaJson = serializeSignedMeta(meta, version)
  const meta_hash = sha256Hex(metaJson)
  const hash = sha256Hex(meta_hash + docHash)
  return { meta_json: metaJson, meta_hash, hash }
}
