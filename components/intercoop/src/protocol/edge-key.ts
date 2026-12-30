/**
 * Единые детерминированные примитивы адресации рёбер Федерации v4.0:
 * `edgeKeyOf(chainId, account)` и `edgeIdOf(edgeKeyHex)`.
 *
 * Реализованы на чистом JS без зависимостей от `node:*` и сторонних библиотек,
 * поэтому безопасно исполняются и в Node.js, и в браузере (включая реэкспорт
 * из `cooptypes`). Алгоритм байт-в-байт совпадает с C++ хелперами
 * `Intercoop::compute_edge_key` и `Intercoop::edge_id_of` в
 * `components/contracts/cpp/lib/core/intercoop/ledger_hash.hpp`.
 */

const CHAIN_ID_RE = /^[0-9a-f]{64}$/;
const COOP_ACCOUNT_RE = /^[a-z1-5.]{1,12}$/;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const HEX_CHARS = '0123456789abcdef';

/** Кодирует массив байтов в hex-строку в нижнем регистре. */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    out += HEX_CHARS[b >> 4] + HEX_CHARS[b & 0x0f];
  }
  return out;
}

/** Декодирует 64-символьную hex-строку (32 байта) в `Uint8Array`. */
export function hex32ToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (!CHAIN_ID_RE.test(clean)) {
    throw new Error(`Invalid 32-byte hex string: expected 64 hex chars, got "${hex}"`);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Кодирует UTF-8 строку в `Uint8Array` (стандартный `TextEncoder`). */
export function utf8ToBytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/**
 * Детерминированный SHA-256 (FIPS 180-4) на чистом TypeScript.
 * Возвращает 32 байта дайджеста.
 */
export function sha256Bytes(input: string | Uint8Array): Uint8Array {
  const data = typeof input === 'string' ? utf8ToBytes(input) : input;
  const bitLenHi = Math.floor((data.length * 8) / 0x100000000);
  const bitLenLo = (data.length * 8) >>> 0;

  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;

  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = SHA256_INIT[0];
  let h1 = SHA256_INIT[1];
  let h2 = SHA256_INIT[2];
  let h3 = SHA256_INIT[3];
  let h4 = SHA256_INIT[4];
  let h5 = SHA256_INIT[5];
  let h6 = SHA256_INIT[6];
  let h7 = SHA256_INIT[7];

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const w15 = w[i - 15];
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const w2 = w[i - 2];
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

/** Вычисляет SHA-256 и возвращает 64-символьную hex-строку в нижнем регистре. */
export function sha256Hex(input: string | Uint8Array): string {
  return bytesToHex(sha256Bytes(input));
}

/** Нормализует и проверяет `chain_id` подсети COOPOS (64 hex-символа). */
export function normalizeChainId(chainId: string): string {
  const clean = chainId.trim().toLowerCase();
  if (!CHAIN_ID_RE.test(clean)) {
    throw new Error(`Invalid chain_id: expected 64 hex chars, got "${chainId}"`);
  }
  return clean;
}

/** Нормализует и проверяет имя аккаунта кооператива (`eosio::name`). */
export function normalizeCoopAccount(account: string): string {
  const clean = account.trim().toLowerCase();
  if (!COOP_ACCOUNT_RE.test(clean)) {
    throw new Error(`Invalid cooperative account name: "${account}"`);
  }
  return clean;
}

/** Форматирует канонический идентификатор узла `<chain_id_lower>:<account_lower>`. */
export function formatNodeId(chainId: string, account: string): string {
  return `${normalizeChainId(chainId)}:${normalizeCoopAccount(account)}`;
}

/**
 * Вычисляет композитный ключ ребра `edge_key = sha256("<chain_id_lower>:<account_lower>")`.
 * Совпадает байт-в-байт с `Intercoop::compute_edge_key` в C++ контракте `intercoop`.
 */
export function edgeKeyOf(chainId: string, account: string): string {
  return sha256Hex(formatNodeId(chainId, account));
}

/**
 * Извлекает 64-битный первичный ключ строки `intercoop::links` из первых 8 байт
 * `edge_key` (little-endian) — совпадает с `Intercoop::edge_id_of` в C++ контракте.
 * Используется для O(1)-чтения строки через `get_table_rows` по первичному индексу.
 */
export function edgeIdOf(edgeKeyHex: string): string {
  const clean = edgeKeyHex.trim().toLowerCase();
  if (!CHAIN_ID_RE.test(clean)) {
    throw new Error(`Invalid edge_key hex: expected 64 hex chars, got "${edgeKeyHex}"`);
  }
  let id = 0n;
  for (let i = 0; i < 8; i += 1) {
    const byte = BigInt(Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16));
    id |= byte << BigInt(8 * i);
  }
  return id.toString();
}
