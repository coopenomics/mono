import dns from 'node:dns/promises';
import net from 'node:net';
import { DomainError } from '@coopenomics/extension-kit';

export const MAX_EXTERNAL_RESPONSE_BYTES = 5 * 1024 * 1024;

const FORBIDDEN_HOSTNAMES = new Set(['localhost', 'localhost.', '0.0.0.0', '::1', '::']);
const FORBIDDEN_SUFFIXES = ['.localhost', '.local', '.internal'];

const RESERVED_IPV4_FIRST_OCTETS = new Set([0, 10, 127]);

function isPrivateIpv4Octets(a: number, b: number): boolean {
  if (RESERVED_IPV4_FIRST_OCTETS.has(a) || a >= 224) return true;
  if (a === 100) return b >= 64 && b <= 127;
  if (a === 169) return b === 254;
  if (a === 172) return b >= 16 && b <= 31;
  return a === 192 && b === 168;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  const valid = parts.length === 4 && parts.every((p) => !Number.isNaN(p) && p >= 0 && p <= 255);
  return !valid || isPrivateIpv4Octets(parts[0], parts[1]);
}

function expandEmbeddedIpv4(ip: string): string | null {
  const lastColon = ip.lastIndexOf(':');
  if (lastColon === -1) return null;
  const ipv4Part = ip.slice(lastColon + 1);
  if (!net.isIPv4(ipv4Part)) return null;
  const octets = ipv4Part.split('.').map(Number);
  const hi = (octets[0] << 8) | octets[1];
  const lo = (octets[2] << 8) | octets[3];
  return `${ip.slice(0, lastColon)}:${hi.toString(16)}:${lo.toString(16)}`;
}

function expandIpv6Segments(normalized: string): string[] | null {
  const halves = normalized.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || missing < 0) return null;
  const full = [...left, ...Array<string>(Math.max(0, missing)).fill('0'), ...right];
  return full.length === 8 ? full : null;
}

function parseIpv6Groups(rawIp: string): number[] | null {
  const withoutZone = rawIp.toLowerCase().split('%')[0];
  const normalized = withoutZone.includes('.') ? expandEmbeddedIpv4(withoutZone) : withoutZone;
  if (!normalized) return null;

  const full = expandIpv6Segments(normalized);
  if (!full || full.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  return full.map((part) => parseInt(part, 16));
}

function isIpv4MappedPrefix(groups: number[]): boolean {
  return groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
}

function isPrivateIpv6(ip: string): boolean {
  const groups = parseIpv6Groups(ip);
  if (!groups) return true;

  // ::, ::1 и ::/96 (IPv4-compatible IPv6)
  if (groups.slice(0, 6).every((g) => g === 0)) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (isIpv4MappedPrefix(groups)) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    return isPrivateIpv4Octets(a, b);
  }

  if ((groups[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((groups[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((groups[0] & 0xff00) === 0xff00) return true; // ff00::/8
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.split('%')[0];
  const ver = net.isIP(clean);
  if (ver === 4) return isPrivateIpv4(clean);
  if (ver === 6) return isPrivateIpv6(clean);
  return true;
}

/**
 * Синхронная проверка синтаксиса внешнего HTTPS URL (для Zod-схемы конфигурации).
 */
export function isSafeExternalUrlSyntax(rawUrl: string): boolean {
  try {
    const { hostname } = validateUrlSyntax(rawUrl);
    return net.isIP(hostname) === 0 || !isPrivateOrReservedIp(hostname);
  } catch {
    return false;
  }
}

function validateUrlSyntax(rawUrl: string): { url: URL; hostname: string } {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw DomainError.badRequest('AI_ASSISTANT_INVALID_URL');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw DomainError.badRequest('AI_ASSISTANT_INVALID_URL');
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || FORBIDDEN_HOSTNAMES.has(hostname) || !hostname.includes('.')) {
    throw DomainError.badRequest('AI_ASSISTANT_INVALID_URL');
  }
  if (FORBIDDEN_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    throw DomainError.badRequest('AI_ASSISTANT_INVALID_URL');
  }
  return { url, hostname };
}

/**
 * Проверяет, что внешний URL использует HTTPS и не указывает на локальные или приватные адреса (защита от SSRF).
 */
export async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  const { url, hostname } = validateUrlSyntax(rawUrl);

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw DomainError.badRequest('AI_ASSISTANT_INVALID_URL');
    }
    return url;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw DomainError.badRequest('AI_ASSISTANT_INVALID_URL');
  }

  if (addresses.length === 0 || addresses.some((entry) => isPrivateOrReservedIp(entry.address))) {
    throw DomainError.badRequest('AI_ASSISTANT_INVALID_URL');
  }

  return url;
}

/**
 * Читает тело HTTP-ответа как текст с жёстким ограничением по объёму в байтах.
 */
export async function readResponseTextWithLimit(
  response: Response,
  maxBytes = MAX_EXTERNAL_RESPONSE_BYTES
): Promise<string> {
  const contentLength = Number(response.headers.get('content-length') ?? 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Response exceeds limit of ${maxBytes} bytes`);
  }

  if (!response.body) {
    return response.text();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  for (let i = 0; i < 100_000; i++) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`Response exceeds limit of ${maxBytes} bytes`);
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(combined);
}
