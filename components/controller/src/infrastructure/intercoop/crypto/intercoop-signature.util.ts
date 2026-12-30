import { createHash } from 'node:crypto';
import { Checksum256, PrivateKey, PublicKey, Signature } from '@wharfkit/antelope';
import { IntercoopError, IntercoopErrorCode } from '@coopenomics/intercoop';

/** Четыре обязательных заголовка аутентификации протокола `intercoop` v1 (FR9, NFR9). */
export const INTERCOOP_HEADER_COOP = 'x-coop';
export const INTERCOOP_HEADER_CHAIN = 'x-chain';
export const INTERCOOP_HEADER_TIMESTAMP = 'x-timestamp';
export const INTERCOOP_HEADER_SIGNATURE = 'x-signature';

export interface IntercoopAuthHeaders {
  'X-Coop': string;
  'X-Chain': string;
  'X-Timestamp': string;
  'X-Signature': string;
}

export interface AntelopePermissionEntry {
  perm_name?: string;
  required_auth?: {
    keys?: Array<{ key?: string; weight?: number }>;
  };
}

export interface AntelopeAccountLike {
  permissions?: AntelopePermissionEntry[];
}

/** Быстрый нативный SHA-256 (64 hex-символа в нижнем регистре) поверх OpenSSL (`node:crypto`). */
export function fastSha256Hex(input: string | Buffer | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Вычисляет канонический дайджест HTTP-запроса протокола `intercoop` v1:
 * `sha256("${METHOD}\n${PATH_WITH_QUERY}\n${sha256(rawBody)}\n${timestamp}")`.
 *
 * Возвращает одновременно `digestHex` и `bodyHashHex` (используется для ключа replay-кэша).
 */
export function buildIntercoopRequestDigest(params: {
  method: string;
  pathWithQuery: string;
  rawBody: Buffer | Uint8Array | string;
  timestamp: string;
}): { digestHex: string; bodyHashHex: string } {
  const bodyHashHex = fastSha256Hex(params.rawBody);
  const canonical = `${params.method.toUpperCase()}\n${params.pathWithQuery}\n${bodyHashHex}\n${params.timestamp}`;
  const digestHex = fastSha256Hex(canonical);
  return { digestHex, bodyHashHex };
}

/** Подписывает 32-байтный hex-дайджест приватным WIF-ключом COOPOS (`SIG_K1_…`). */
export function signIntercoopDigest(digestHex: string, wif: string): string {
  const privateKey = PrivateKey.fromString(wif);
  return privateKey.signDigest(Checksum256.from(digestHex.toLowerCase())).toString();
}

/** Нормализует публичный ключ EOSIO/Antelope (`EOS…` или `PUB_K1_…`) в канонический `PUB_K1_…`. */
export function normalizeAntelopePublicKey(publicKey: string): string {
  return PublicKey.from(publicKey.trim()).toString();
}

/**
 * Восстанавливает публичный ключ (`PUB_K1_…`) из подписи `SIG_K1_…` по 32-байтному hex-дайджесту.
 * Бросает `IntercoopError(INTERCOOP_INVALID_SIGNATURE)` при повреждённом формате подписи.
 */
export function recoverPublicKeyFromDigest(digestHex: string, signatureStr: string): string {
  try {
    const signature = Signature.from(signatureStr.trim());
    return signature.recoverDigest(Checksum256.from(digestHex.toLowerCase())).toString();
  } catch {
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      'Invalid cryptographic signature format',
      { retryable: false },
    );
  }
}

/**
 * Проверяет подпись `signatureStr` по 32-байтному hex-дайджесту против списка
 * разрешённых публичных ключей (поддерживает как `PUB_K1_…`, так и legacy `EOS…`).
 * Возвращает совпавший нормализованный ключ либо `null`.
 */
export function verifyIntercoopDigestSignature(
  digestHex: string,
  signatureStr: string,
  allowedPublicKeys: readonly string[],
): string | null {
  if (allowedPublicKeys.length === 0) return null;
  const recovered = recoverPublicKeyFromDigest(digestHex, signatureStr);
  for (const candidate of allowedPublicKeys) {
    try {
      if (normalizeAntelopePublicKey(candidate) === recovered) {
        return recovered;
      }
    } catch {
      // Некорректный ключ в списке пропускаем, продолжая проверку остальных.
    }
  }
  return null;
}

/**
 * Извлекает публичные ключи разрешения аккаунта COOPOS: приоритет — `intercoop`,
 * при отсутствии или пустом наборе ключей — fallback на `active` (FR9, ARCH §1).
 */
export function extractIntercoopPermissionKeys(
  account: AntelopeAccountLike | null | undefined,
  preferredPermission = 'intercoop',
  fallbackPermission = 'active',
): string[] {
  const permissions = account?.permissions;
  if (!Array.isArray(permissions) || permissions.length === 0) return [];

  const readKeys = (permName: string): string[] => {
    const entry = permissions.find((p) => p?.perm_name === permName);
    const rawKeys = entry?.required_auth?.keys ?? [];
    const normalized: string[] = [];
    for (const item of rawKeys) {
      if (typeof item?.key !== 'string' || item.key.length === 0) continue;
      try {
        normalized.push(normalizeAntelopePublicKey(item.key));
      } catch {
        // Пропускаем неразбираемые записи.
      }
    }
    return [...new Set(normalized)];
  };

  const preferred = readKeys(preferredPermission);
  if (preferred.length > 0) return preferred;
  return readKeys(fallbackPermission);
}

/** Собирает 4 подписанных заголовка `X-Coop`, `X-Chain`, `X-Timestamp`, `X-Signature`. */
export function signIntercoopRequestHeaders(params: {
  coop: string;
  chainId: string;
  method: string;
  pathWithQuery: string;
  rawBody: Buffer | Uint8Array | string;
  wif: string;
  timestamp?: string;
}): IntercoopAuthHeaders {
  const timestamp = params.timestamp ?? new Date().toISOString();
  const { digestHex } = buildIntercoopRequestDigest({
    method: params.method,
    pathWithQuery: params.pathWithQuery,
    rawBody: params.rawBody,
    timestamp,
  });
  const signature = signIntercoopDigest(digestHex, params.wif);
  return {
    'X-Coop': params.coop,
    'X-Chain': params.chainId.toLowerCase(),
    'X-Timestamp': timestamp,
    'X-Signature': signature,
  };
}
