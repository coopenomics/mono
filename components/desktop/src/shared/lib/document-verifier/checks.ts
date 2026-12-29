import { Checksum256, PublicKey, Signature } from '@wharfkit/antelope';
import { canonicalizeMeta } from './canonicalize';
import type { LocalCheckCode, LocalCheckDetailCode, LocalCheckResult, SigFile } from './types';

export type Sha256Hex = (data: Uint8Array) => Promise<string>;

export interface CheckDeps {
  sha256: Sha256Hex;
}

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

/** SHA-256 через Web Crypto API (браузер и Node >= 20). */
export const webCryptoSha256: Sha256Hex = async (data: Uint8Array): Promise<string> => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data as BufferSource);
  return toHex(new Uint8Array(digest));
};

function hashText(sha256: Sha256Hex, text: string): Promise<string> {
  return sha256(encoder.encode(text));
}

function eqHash(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function pass(
  check: LocalCheckCode,
  detailCode: LocalCheckDetailCode,
  detailParams?: Record<string, string | number>
): LocalCheckResult {
  return { check, status: 'pass', detailCode, detailParams };
}

function fail(
  check: LocalCheckCode,
  detailCode: LocalCheckDetailCode,
  detailParams?: Record<string, string | number>
): LocalCheckResult {
  return { check, status: 'fail', detailCode, detailParams };
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Канонический регистр звеньев хэш-цепочки при подписи в SDK:
 * `meta_hash` и `hash` — строчные, `doc_hash` из фабрики — прописные.
 */
const metaHashCanon = (h: string): string => h.toLowerCase();
const docHashCanon = (h: string): string => h.toUpperCase();
const compositeHashCanon = (h: string): string => h.toLowerCase();

/** Формат `signed_at`, входящий в `signed_hash`: без миллисекунд и суффикса `Z`. */
export const signedAtForHash = (s: string): string => (s.split('.')[0] ?? s).replace(/Z$/i, '');

/** Приводит время подписи без таймзоны (`2026-05-31T18:06:29.000`) к UTC ISO-8601. */
export const toUtcIso = (s: string): string => (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);

/** C1 — целостность PDF: SHA-256(pdf) === sig.canonical.doc_hash. */
export async function checkIntegrity(
  pdf: Uint8Array,
  sig: SigFile,
  deps: CheckDeps = { sha256: webCryptoSha256 }
): Promise<LocalCheckResult> {
  try {
    if (!sig?.canonical?.doc_hash) {
      return fail('C1', 'c1Missing');
    }
    const actual = await deps.sha256(pdf);
    return eqHash(actual, sig.canonical.doc_hash)
      ? pass('C1', 'c1Pass')
      : fail('C1', 'c1Mismatch', { expected: sig.canonical.doc_hash, actual });
  } catch (e) {
    return fail('C1', 'c1Error', { error: errText(e) });
  }
}

/** C2 — meta_hash: SHA-256(canonicalize(meta, mode)) === sig.canonical.meta_hash. */
export async function checkMetaHash(
  sig: SigFile,
  deps: CheckDeps = { sha256: webCryptoSha256 }
): Promise<LocalCheckResult> {
  try {
    if (!sig?.canonical?.meta_hash) {
      return fail('C2', 'c2Missing');
    }
    const mode = sig.canonicalization ?? 'legacy-node-stringify';
    const text = canonicalizeMeta(sig.meta, sig.canonicalization);
    const actual = await hashText(deps.sha256, text);
    return eqHash(actual, sig.canonical.meta_hash)
      ? pass('C2', 'c2Pass', { mode })
      : fail('C2', 'c2Mismatch', { expected: sig.canonical.meta_hash, actual });
  } catch (e) {
    return fail('C2', 'c2Error', { error: errText(e) });
  }
}

/** C3 — композитный хэш: SHA-256(meta_hash.lower + doc_hash.upper) === sig.canonical.hash. */
export async function checkCompositeHash(
  sig: SigFile,
  deps: CheckDeps = { sha256: webCryptoSha256 }
): Promise<LocalCheckResult> {
  try {
    if (!sig?.canonical?.hash || !sig.canonical.meta_hash || !sig.canonical.doc_hash) {
      return fail('C3', 'c3Missing');
    }
    const actual = await hashText(
      deps.sha256,
      metaHashCanon(sig.canonical.meta_hash) + docHashCanon(sig.canonical.doc_hash)
    );
    return eqHash(actual, sig.canonical.hash)
      ? pass('C3', 'c3Pass')
      : fail('C3', 'c3Mismatch', { expected: sig.canonical.hash, actual });
  } catch (e) {
    return fail('C3', 'c3Error', { error: errText(e) });
  }
}

/**
 * C4 — криптографическая подпись secp256k1 для каждой подписи документа:
 * `signed_hash === SHA-256(hash.lower + signedAtForHash(signed_at))` и валидная ECDSA-подпись.
 */
export async function checkSignature(
  sig: SigFile,
  deps: CheckDeps = { sha256: webCryptoSha256 }
): Promise<LocalCheckResult> {
  if (!Array.isArray(sig?.signatures) || sig.signatures.length === 0) {
    return fail('C4', 'c4NoSignatures');
  }
  try {
    for (const s of sig.signatures) {
      const expectedSignedHash = await hashText(
        deps.sha256,
        compositeHashCanon(sig.canonical.hash) + signedAtForHash(s.signed_at)
      );
      if (!eqHash(expectedSignedHash, s.signed_hash)) {
        return fail('C4', 'c4SignedHashMismatch', { key: s.public_key });
      }
      const ok = Signature.from(s.signature).verifyDigest(
        Checksum256.from(s.signed_hash),
        PublicKey.from(s.public_key)
      );
      if (!ok) {
        return fail('C4', 'c4InvalidSignature', { key: s.public_key });
      }
    }
    return pass('C4', 'c4Pass', { count: sig.signatures.length });
  } catch (e) {
    return fail('C4', 'c4Error', { error: errText(e) });
  }
}

/** C5 — наличие и читаемость сертификата подписанта (`signer_certificate` и `username`). */
export function checkCertificatePresence(sig: SigFile): LocalCheckResult {
  if (!Array.isArray(sig?.signatures) || sig.signatures.length === 0) {
    return fail('C5', 'c5NoSignatures');
  }
  for (const s of sig.signatures) {
    const cert = s.signer_certificate;
    if (!cert || typeof cert !== 'object') {
      return fail('C5', 'c5MissingCert', { key: s.public_key });
    }
    if (!['individual', 'entrepreneur', 'organization'].includes(cert.type)) {
      return fail('C5', 'c5UnknownType', { type: String((cert as { type?: unknown }).type) });
    }
    if (!cert.username || typeof cert.username !== 'string') {
      return fail('C5', 'c5MissingUsername', { key: s.public_key });
    }
    const nonEmpty = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;
    const complete =
      cert.type === 'organization'
        ? nonEmpty((cert as { short_name?: unknown }).short_name)
        : nonEmpty((cert as { first_name?: unknown }).first_name) &&
          nonEmpty((cert as { last_name?: unknown }).last_name);
    if (!complete) {
      return fail('C5', 'c5Incomplete', { key: s.public_key });
    }
  }
  return pass('C5', 'c5Pass');
}
