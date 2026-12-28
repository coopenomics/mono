import canonicalizeJcs from 'canonicalize';
import type { CanonicalizationMode } from './types';

export type Canonicalizer = (meta: unknown) => string;

/** Канонизация по RFC 8785 (JSON Canonicalization Scheme). */
export function jcs(meta: unknown): string {
  const result = canonicalizeJcs(meta);
  if (result === undefined) {
    throw new Error('jcs canonicalization returned undefined');
  }
  return result;
}

/** Устаревшая сериализация Node JSON.stringify для документов прежнего формата. */
export function legacyStringify(meta: unknown): string {
  const result = JSON.stringify(meta);
  if (result === undefined) {
    throw new Error('legacy JSON.stringify returned undefined');
  }
  return result;
}

/** Выбирает канонизатор по полю `canonicalization` файла `.coopsig`. */
export function canonicalizeMeta(meta: unknown, mode: CanonicalizationMode | undefined): string {
  switch (mode) {
    case 'jcs-1.0':
      return jcs(meta);
    case 'legacy-node-stringify':
    case undefined:
      return legacyStringify(meta);
    default:
      throw new Error(`unknown canonicalization mode: ${String(mode)}`);
  }
}
