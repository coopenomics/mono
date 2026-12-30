import { Cooperative } from 'cooptypes';

export interface SignedDocumentLike {
  version?: string;
  hash?: string;
  doc_hash?: string;
  meta_hash?: string;
  meta?: Record<string, unknown> | string | null;
  signatures?: Array<{
    signer?: string;
    public_key: string;
    signature: string;
    signed_at?: string | null;
    signed_hash: string;
    signer_certificate?: unknown;
  }>;
}

/**
 * Восстанавливает ровно подписанный формат `signed_at` (ISO UTC без дробных секунд и без `Z`).
 * Идентично `prepareDocumentArchive.ts` в desktop — гарантирует прохождение C4 в верификаторе.
 */
export function canonicalSignedAt(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\.\d+/, '').replace(/[zZ]$/, '');
}

/** Парсит JSON-объект метаданных документа (объект или JSON-строка). */
export function parseMetaObject(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Формирует канонический detached-файл подписи `.coopsig` (формат `SigFile v2.0` из `cooptypes`),
 * полностью совместимый с Локальным верификатором документов (`35E-1`).
 *
 * Регистр `doc_hash`, `meta_hash`, `hash` сохраняется байт-в-байт, как подписано в цепи.
 */
export function buildCoopsigFile(
  doc: SignedDocumentLike,
  pdfFileName: string,
): Cooperative.Document.SigFile {
  const signedMeta = parseMetaObject(doc.meta);
  const signatures = Array.isArray(doc.signatures) ? doc.signatures : [];
  return {
    v: '2.0',
    canonicalization: Cooperative.Document.canonicalizationForVersion(doc.version),
    algorithm: {
      name: 'ecdsa-secp256k1',
      oid: Cooperative.Document.SIG_ALGORITHM_OID_SECP256K1,
    },
    hash: {
      name: 'sha256',
      oid: Cooperative.Document.SIG_HASH_OID_SHA256,
    },
    content: {
      filename: pdfFileName,
      mime: 'application/pdf',
    },
    canonical: {
      doc_hash: doc.doc_hash ?? '',
      meta_hash: doc.meta_hash ?? '',
      hash: doc.hash ?? '',
    },
    meta: signedMeta as Cooperative.Document.SigFile['meta'],
    signatures: signatures.map((sig) => ({
      public_key: sig.public_key,
      signature: sig.signature,
      signed_at: canonicalSignedAt(sig.signed_at),
      signed_hash: sig.signed_hash,
      signer_certificate: sig.signer_certificate ?? null,
      issuer_signature: null,
    })),
  };
}

/** Имя файла подписи рядом с PDF: `<stem>.coopsig`. */
export function coopsigFileNameFor(pdfName: string): string {
  return `${pdfName.replace(/\.pdf$/i, '')}.coopsig`;
}

/**
 * Безопасное имя файла или папки для Windows, macOS и Linux с ограничением длины.
 * Убирает запрещённые символы `<>:"/\|?*`, управляющие коды и хвостовые точки/пробелы.
 */
export function sanitizeArchiveSegment(raw: string, maxLength = 72): string {
  const cleaned = (raw ?? '')
    .replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_')
    .replace(/[^\p{L}\p{N}\s.\-]+/gu, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_.]+|[_.]+$/g, '');
  const trimmed = cleaned.slice(0, maxLength).replace(/[_.]+$/g, '');
  return trimmed || 'item';
}

/** Извлекает краткие фамилии подписантов из сертификатов подписей для имени файла. */
export function extractSignerSurnames(doc: SignedDocumentLike): string {
  const surnames = new Set<string>();
  for (const sig of doc.signatures ?? []) {
    const cert = sig.signer_certificate as Record<string, unknown> | null | undefined;
    if (!cert) continue;
    if (typeof cert.last_name === 'string' && cert.last_name.trim()) {
      surnames.add(cert.last_name.trim());
    } else if (typeof cert.short_name === 'string' && cert.short_name.trim()) {
      const firstWord = cert.short_name.trim().split(/[\s"«»]+/).filter(Boolean)[0];
      if (firstWord) surnames.add(firstWord);
    }
  }
  return Array.from(surnames).slice(0, 3).join('-');
}
