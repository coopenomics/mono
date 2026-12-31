import { createHash } from 'crypto';
import { serializeDocumentMeta } from '@coopenomics/signing';
import { DomainError } from '../errors/domain-error';

/** Поля подписанного документа, по которым проверяется целостность подписи. */
export interface SignedDocumentIntegrityFields {
  version?: string;
  hash: string;
  doc_hash: string;
  meta_hash: string;
  meta: unknown;
}

/**
 * Канонический JSON метаданных для отправки в цепь: ровно та строка, из
 * которой SDK посчитал `meta_hash` (JCS для версии 1.1.0, legacy JSON.stringify
 * для прежних). Строка из GraphQL разбирается в объект и сериализуется заново.
 */
export function serializeSignedDocumentMeta(meta: unknown, version?: string): string {
  return serializeDocumentMeta(meta, version);
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Сверяет цепочку хэшей подписанного документа до проверки подписи ключом:
 *   meta_hash = sha256(канонический JSON meta);
 *   hash      = sha256(hex(meta_hash) || hex(doc_hash)).
 *
 * Возвращает строку meta, которую нужно отдать в цепь. Если метаданные
 * подменены (например, сумма в заявлении), документ отклоняется до транзакции.
 */
export function assertSignedDocumentIntegrity(document: SignedDocumentIntegrityFields): string {
  if (
    !document ||
    typeof document !== 'object' ||
    !document.hash ||
    !document.doc_hash ||
    !document.meta_hash
  ) {
    throw DomainError.badRequest('KIT_DOCUMENT_HASH_CHAIN_MISMATCH');
  }

  let metaJson: string;
  try {
    metaJson = serializeSignedDocumentMeta(document.meta, document.version);
  } catch {
    throw DomainError.badRequest('KIT_DOCUMENT_META_HASH_MISMATCH');
  }

  const metaHash = sha256Hex(metaJson);
  if (metaHash.toLowerCase() !== String(document.meta_hash).toLowerCase()) {
    throw DomainError.badRequest('KIT_DOCUMENT_META_HASH_MISMATCH');
  }

  const metaHashLower = String(document.meta_hash).toLowerCase();
  const metaHashUpper = metaHashLower.toUpperCase();
  const docHashLower = String(document.doc_hash).toLowerCase();
  const docHashUpper = docHashLower.toUpperCase();
  const expectedHash = String(document.hash).toLowerCase();
  const hashMatches = [
    metaHashLower + docHashLower,
    metaHashLower + docHashUpper,
    metaHashUpper + docHashLower,
    metaHashUpper + docHashUpper,
  ].some((payload) => sha256Hex(payload) === expectedHash);
  if (!hashMatches) {
    throw DomainError.badRequest('KIT_DOCUMENT_HASH_CHAIN_MISMATCH');
  }

  return metaJson;
}
