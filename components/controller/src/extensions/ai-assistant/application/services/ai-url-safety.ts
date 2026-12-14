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

function extractMappedIpv4(lower: string): string | null {
  if (!lower.startsWith('::ffff:')) return null;
  const tail = lower.slice(7);
  if (net.isIPv4(tail)) return tail;
  const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
  if (!hexMatch) return null;
  const hi = parseInt(hexMatch[1], 16);
  const lo = parseInt(hexMatch[2], 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase().split('%')[0];
  if (lower === '::' || lower === '::1') return true;
  const mapped = extractMappedIpv4(lower);
  if (mapped) return isPrivateIpv4(mapped);
  const firstHextet = parseInt(lower.split(':')[0] || '0', 16);
  if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8
  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateIpv4(ip);
  if (ver === 6) return isPrivateIpv6(ip);
  return true;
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
