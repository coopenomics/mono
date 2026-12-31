import { createHash, createPublicKey, verify as cryptoVerify, type KeyObject } from 'node:crypto';
import { Checksum256, PrivateKey, PublicKey, Signature } from '@wharfkit/antelope';
import {
  canonicalJcs,
  IntercoopError,
  IntercoopErrorCode,
  type HoldSignature,
  type HoldTicket,
  type IntercoopChangeOp,
  type IntercoopNodeRef,
  type LinkStateAnnouncement,
} from '@coopenomics/intercoop';

/** DER SPKI-префикс для сжатого 33-байтного публичного ключа secp256k1 (OID 1.3.132.0.10). */
const SECP256K1_COMPRESSED_SPKI_PREFIX = Buffer.from(
  '3036301006072a8648ce3d020106052b8104000a032200',
  'hex',
);
const ANTELOPE_K1_TYPES: ReadonlySet<string> = new Set(['K1']);

const publicKeyObjectCache = new Map<string, KeyObject>();

function getSecp256k1KeyObject(pub: PublicKey): KeyObject | null {
  const canonical = pub.toString();
  const cached = publicKeyObjectCache.get(canonical);
  if (cached) return cached;
  if (!ANTELOPE_K1_TYPES.has(String(pub.type)) || pub.data.array.length !== 33) return null;
  const der = Buffer.concat([SECP256K1_COMPRESSED_SPKI_PREFIX, Buffer.from(pub.data.array)]);
  const keyObj = createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (publicKeyObjectCache.size > 1024) publicKeyObjectCache.clear();
  publicKeyObjectCache.set(canonical, keyObj);
  return keyObj;
}

function parseAntelopeSignature(signatureStr: string): Signature {
  try {
    return Signature.from(signatureStr.trim());
  } catch {
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      'Invalid cryptographic signature format',
      { retryable: false },
    );
  }
}

function parsePublicKeySafe(candidate: string): PublicKey | null {
  try {
    return PublicKey.from(candidate.trim());
  } catch {
    return null;
  }
}

function verifySingleKeyOverMessage(
  pub: PublicKey,
  msgBuf: Buffer,
  signature: Signature,
  rawRs: Buffer | null,
): boolean {
  if (rawRs) {
    const keyObj = getSecp256k1KeyObject(pub);
    if (keyObj) {
      try {
        return cryptoVerify('sha256', msgBuf, { key: keyObj, dsaEncoding: 'ieee-p1363' }, rawRs);
      } catch {
        // Некорректная подпись не должна ронять проверку запроса исключением.
      }
    }
  }
  try {
    return signature.verifyDigest(Checksum256.from(fastSha256Hex(msgBuf)), pub);
  } catch {
    return false;
  }
}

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
    threshold?: number;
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
}): { canonical: string; digestHex: string; bodyHashHex: string } {
  const bodyHashHex = fastSha256Hex(params.rawBody);
  const canonical = `${params.method.toUpperCase()}\n${params.pathWithQuery}\n${bodyHashHex}\n${params.timestamp}`;
  const digestHex = fastSha256Hex(canonical);
  return { canonical, digestHex, bodyHashHex };
}

/** Подписывает 32-байтный hex-дайджест приватным WIF-ключом COOPOS (`SIG_K1_…`). */
export function signIntercoopDigest(digestHex: string, wif: string): string {
  const privateKey = PrivateKey.fromString(wif);
  return privateKey.signDigest(Checksum256.from(digestHex.toLowerCase())).toString();
}

/**
 * Подписывает 32-байтный hex-дайджест документа WIF-ключом кооператива и
 * возвращает `{ public_key, signature }` без раскрытия приватного ключа наружу.
 * Используется серверным удостоверением документов (`DOCUMENT_PORT.countersignAsCoop`).
 */
export function signDocumentDigestWithKey(
  digestHex: string,
  wif: string,
): { public_key: string; signature: string } {
  const privateKey = PrivateKey.fromString(wif);
  const digest = Checksum256.from(digestHex.toLowerCase());
  const signed = privateKey.signDigest(digest);
  if (!signed.verifyDigest(digest, privateKey.toPublic())) {
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      'Digital signature self-verification failed',
      { retryable: false },
    );
  }
  return {
    public_key: privateKey.toPublic().toString(),
    signature: signed.toString(),
  };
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
 * Быстрая нативная проверка подписи `SIG_K1_…` над исходным сообщением (чьим
 * SHA-256 дайджестом является подписываемый хэш) через OpenSSL C++ (`node:crypto`).
 *
 * Эквивалентна `signDigest(sha256(message))`, но работает за ~0.3–1 мс вместо
 * ~20–100 мс у чисто-JS `elliptic` (`@wharfkit/antelope`), гарантируя `NFR3 < 50 мс`.
 * Для не-K1 ключей автоматически падает на `Signature.verifyDigest`.
 */
export function verifyIntercoopMessageSignature(
  message: string | Buffer | Uint8Array,
  signatureStr: string,
  allowedPublicKeys: readonly string[],
): string | null {
  if (allowedPublicKeys.length === 0) return null;
  const signature = parseAntelopeSignature(signatureStr);
  const msgBuf = typeof message === 'string' ? Buffer.from(message, 'utf-8') : Buffer.from(message);
  const isK1Sig = ANTELOPE_K1_TYPES.has(String(signature.type)) && signature.data.array.length === 65;
  const rawRs = isK1Sig ? Buffer.from(signature.data.array.subarray(1, 65)) : null;

  for (const candidate of allowedPublicKeys) {
    const pub = parsePublicKeySafe(candidate);
    if (pub && verifySingleKeyOverMessage(pub, msgBuf, signature, rawRs)) {
      return pub.toString();
    }
  }
  return null;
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
  const signature = parseAntelopeSignature(signatureStr);
  const digest = Checksum256.from(digestHex.toLowerCase());
  for (const candidate of allowedPublicKeys) {
    const pub = parsePublicKeySafe(candidate);
    if (pub && signature.verifyDigest(digest, pub)) {
      return pub.toString();
    }
  }
  return null;
}

function eligiblePermissionKey(
  item: { key?: string; weight?: number } | undefined,
  threshold: number,
): string | null {
  if (!item || typeof item.key !== 'string' || item.key.length === 0) return null;
  const weight = Number(item.weight ?? 1);
  // Протокол несёт одну подпись: ключ должен самостоятельно покрывать порог разрешения.
  if (!Number.isFinite(weight) || weight < threshold) return null;
  try {
    return normalizeAntelopePublicKey(item.key);
  } catch {
    return null;
  }
}

function eligiblePermissionKeys(entry: AntelopePermissionEntry | undefined): string[] {
  if (!entry?.required_auth) return [];
  const threshold = Number(entry.required_auth.threshold ?? 1);
  if (!Number.isFinite(threshold) || threshold <= 0) return [];
  const normalized: string[] = [];
  for (const item of entry.required_auth.keys ?? []) {
    const key = eligiblePermissionKey(item, threshold);
    if (key) normalized.push(key);
  }
  return [...new Set(normalized)];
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

  const preferredEntry = permissions.find((p) => p?.perm_name === preferredPermission);
  const preferred = eligiblePermissionKeys(preferredEntry);
  if (preferred.length > 0) return preferred;

  // Если разрешение intercoop настроено, но ни один ключ не покрывает порог,
  // не откатываемся на active: это расширило бы права и обошло мультиподпись.
  if (preferredEntry && (preferredEntry.required_auth?.keys ?? []).length > 0) return [];

  return eligiblePermissionKeys(permissions.find((p) => p?.perm_name === fallbackPermission));
}

/**
 * Извлекает объединение одиночных ключей, покрывающих порог разрешений
 * `intercoop` и `active` аккаунта COOPOS (для проверки серверной подписи
 * документов партнёра `countersignAsCoop`, которая допускает оба разрешения).
 */
export function extractAccountSigningKeys(
  account: AntelopeAccountLike | null | undefined,
  permissionNames: readonly string[] = ['intercoop', 'active'],
): string[] {
  const permissions = account?.permissions;
  if (!Array.isArray(permissions) || permissions.length === 0) return [];
  const keys: string[] = [];
  for (const permName of permissionNames) {
    keys.push(...eligiblePermissionKeys(permissions.find((p) => p?.perm_name === permName)));
  }
  return [...new Set(keys)];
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

/** Проверяет синтаксическую валидность подписи Antelope (`SIG_K1_…` / `SIG_R1_…`). */
export function isValidAntelopeSignatureFormat(signatureStr: string): boolean {
  try {
    Signature.from(signatureStr.trim());
    return true;
  } catch {
    return false;
  }
}

export interface ChangelogOriginSignableFields {
  origin_chain_id: string;
  origin_coop: string;
  origin_seq: string;
  max_hops: number;
  app: string;
  entity_type: string;
  entity_key: string;
  op: IntercoopChangeOp;
  dto_version: string;
  payload_hash: string;
  proof: Record<string, unknown> | null;
  created_at: string;
}

/**
 * Формирует каноническую JCS-строку неизменяемых полей конверта `ChangelogEnvelope`
 * для вычисления и проверки `origin_sig` (без локального `seq` и переменного `hop_count`).
 */
export function buildChangelogOriginJcs(fields: ChangelogOriginSignableFields): string {
  return canonicalJcs({
    app: fields.app,
    created_at: fields.created_at,
    dto_version: fields.dto_version,
    entity_key: fields.entity_key,
    entity_type: fields.entity_type,
    max_hops: fields.max_hops,
    op: fields.op,
    origin_chain_id: fields.origin_chain_id.toLowerCase(),
    origin_coop: fields.origin_coop.toLowerCase(),
    origin_seq: String(fields.origin_seq),
    payload_hash: fields.payload_hash.toLowerCase(),
    proof: fields.proof,
  });
}

/** Подписывает неизменяемые поля локального конверта `intercoop_changelog` (`origin_sig`). */
export function signChangelogOrigin(fields: ChangelogOriginSignableFields, wif: string): string {
  const jcs = buildChangelogOriginJcs(fields);
  return signIntercoopDigest(fastSha256Hex(jcs), wif);
}

/**
 * Формирует каноническую JCS-строку объявления топологии `LinkStateAnnouncement`
 * (без поля `sig`) для подписи и верификации (FR15).
 */
export function buildLinkStateJcs(announcement: Omit<LinkStateAnnouncement, 'sig'>): string {
  return canonicalJcs({
    chain_id: announcement.chain_id.toLowerCase(),
    coop: announcement.coop.toLowerCase(),
    neighbors: announcement.neighbors.map((neighbor) => ({
      apps: [...neighbor.apps],
      peer: neighbor.peer.toLowerCase(),
      peer_chain_id: neighbor.peer_chain_id.toLowerCase(),
      status: neighbor.status,
    })),
    seq: String(announcement.seq),
    timestamp: announcement.timestamp,
  });
}

/** Подписывает объявление топологии `LinkStateAnnouncement` ключом кооператива. */
export function signLinkStateAnnouncement(
  announcement: Omit<LinkStateAnnouncement, 'sig'>,
  wif: string,
): LinkStateAnnouncement {
  const jcs = buildLinkStateJcs(announcement);
  const sig = signIntercoopDigest(fastSha256Hex(jcs), wif);
  return {
    ...announcement,
    sig,
  };
}

/**
 * Формирует каноническую JCS-строку неизменяемых условий `HoldTicket` (без массива
 * подписей `signatures`) для формирования и проверки цепочки подписей узлов маршрута (FR21).
 */
export function buildHoldTicketJcs(ticket: Omit<HoldTicket, 'signatures'>): string {
  return canonicalJcs({
    amounts_by_edge: ticket.amounts_by_edge.map((item) => ({
      amount: item.amount,
      edge: item.edge.toLowerCase(),
      unit: item.unit.toUpperCase(),
    })),
    app: ticket.app.toLowerCase(),
    expires_at: ticket.expires_at,
    fx_quotes: ticket.fx_quotes.map((quote) => ({
      from_unit: quote.from_unit.toUpperCase(),
      oracle_source: quote.oracle_source,
      quoted_at: quote.quoted_at,
      rate: quote.rate,
      ...(quote.signature ? { signature: quote.signature } : {}),
      to_unit: quote.to_unit.toUpperCase(),
      valid_until: quote.valid_until,
    })),
    hold_id: ticket.hold_id,
    qty: ticket.qty,
    resource_key: ticket.resource_key,
    route_length: ticket.route_length,
    route_nodes: ticket.route_nodes.map((node) => ({
      account: node.account.toLowerCase(),
      chain_id: node.chain_id.toLowerCase(),
    })),
  });
}

/**
 * Формирует каноническое подписываемое сообщение узла `(chainId, account)` для `HoldTicket`:
 * криптографически связывает `ticket_hash`, личность узла и отметку времени `signed_at`.
 */
export function buildHoldTicketSignatureMessage(
  ticket: Omit<HoldTicket, 'signatures'>,
  chainId: string,
  account: string,
  signedAt: string,
): string {
  return canonicalJcs({
    account: account.toLowerCase(),
    chain_id: chainId.toLowerCase(),
    signed_at: signedAt,
    ticket_hash: fastSha256Hex(buildHoldTicketJcs(ticket)),
  });
}

/** Подписывает `HoldTicket` ключом текущего узла и возвращает запись `HoldSignature`. */
export function signHoldTicket(
  ticket: Omit<HoldTicket, 'signatures'>,
  params: { chainId: string; account: string; wif: string; signedAt?: string },
): HoldSignature {
  const signedAt = params.signedAt ?? new Date().toISOString();
  const chainId = params.chainId.toLowerCase();
  const account = params.account.toLowerCase();
  const message = buildHoldTicketSignatureMessage(ticket, chainId, account, signedAt);
  return {
    chain_id: chainId,
    account,
    signature: signIntercoopDigest(fastSha256Hex(message), params.wif),
    signed_at: signedAt,
  };
}

/**
 * Формирует каноническое подписываемое сообщение ответа адресной команды
 * `POST /intercoop/route/command` (`FR25`).
 */
export function buildCommandResponseSignatureMessage(params: {
  command_id: string;
  app: string;
  accepted: boolean;
  target: IntercoopNodeRef;
  data: Record<string, unknown>;
  signed_at: string;
}): string {
  return canonicalJcs({
    accepted: params.accepted,
    app: params.app.toLowerCase(),
    command_id: params.command_id,
    data: params.data,
    signed_at: params.signed_at,
    target: {
      account: params.target.account.toLowerCase(),
      chain_id: params.target.chain_id.toLowerCase(),
    },
  });
}

/** Подписывает ответ адресной предметной команды ключом целевого кооператива (`FR25`). */
export function signCommandResponse(params: {
  command_id: string;
  app: string;
  accepted: boolean;
  target: IntercoopNodeRef;
  data: Record<string, unknown>;
  wif: string;
  signedAt?: string;
}): HoldSignature {
  const signedAt = params.signedAt ?? new Date().toISOString();
  const chainId = params.target.chain_id.toLowerCase();
  const account = params.target.account.toLowerCase();
  const message = buildCommandResponseSignatureMessage({
    command_id: params.command_id,
    app: params.app,
    accepted: params.accepted,
    target: { chain_id: chainId, account },
    data: params.data,
    signed_at: signedAt,
  });
  return {
    chain_id: chainId,
    account,
    signature: signIntercoopDigest(fastSha256Hex(message), params.wif),
    signed_at: signedAt,
  };
}
