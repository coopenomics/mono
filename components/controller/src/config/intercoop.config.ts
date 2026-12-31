import { z } from 'zod';

const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);

const csvUrlsSchema = z
  .string()
  .optional()
  .transform((value) =>
    value
      ? [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean))]
      : [],
  )
  .pipe(z.array(z.string().url()));

/**
 * Zod-схема переменных окружения движка Федерации v4.0 (`INTERCOOP_*`).
 *
 * Вынесена в отдельный модуль, чтобы использовать единую валидацию как при
 * старте контроллера (`src/config/config.ts`), так и в модульных тестах.
 */
export const intercoopEnvSchema = z.object({
  INTERCOOP_ENABLED: z
    .string()
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
  INTERCOOP_PUBLIC_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  INTERCOOP_PUBLIC_RPC_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  INTERCOOP_MANIFEST_URLS: csvUrlsSchema,
  INTERCOOP_ANO_PUBKEY: z.string().default(''),
  INTERCOOP_JURISDICTION: z
    .preprocess(emptyToUndefined, z.string().min(2).max(16).default('RU')),
  INTERCOOP_PROTOCOL_MIN: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).default(1)),
  INTERCOOP_PROTOCOL_MAX: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).default(1)),
  INTERCOOP_MAX_HOPS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(32).default(10)),
  INTERCOOP_HOLD_TTL_SEC: z.preprocess(emptyToUndefined, z.coerce.number().int().min(60).default(600)),
  INTERCOOP_RESERVE_RATE_LIMIT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).default(60)),
  INTERCOOP_MAX_ACTIVE_HOLDS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).default(50)),
  INTERCOOP_CHANGELOG_RETENTION_DAYS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).default(30)),
  INTERCOOP_MANIFEST_CACHE_TTL_SEC: z.preprocess(emptyToUndefined, z.coerce.number().int().min(60).default(21600)),
  INTERCOOP_CLEARING_HALF_LIFE_DAYS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).default(90)),
  INTERCOOP_CLEARING_ALPHA: z.preprocess(emptyToUndefined, z.coerce.number().min(0).default(1)),
  INTERCOOP_AUTH_WINDOW_SEC: z.preprocess(emptyToUndefined, z.coerce.number().int().min(30).default(300)),
  INTERCOOP_REPLAY_TTL_SEC: z.preprocess(emptyToUndefined, z.coerce.number().int().min(300).default(360)),
  INTERCOOP_KEY_CACHE_TTL_SEC: z.preprocess(emptyToUndefined, z.coerce.number().int().min(30).default(300)),
  INTERCOOP_UNREACHABLE_DEGRADE_SEC: z.preprocess(emptyToUndefined, z.coerce.number().int().min(30).default(300)),
  INTERCOOP_ATTESTATION_CRON: z.preprocess(emptyToUndefined, z.string().min(5).default('0 3 * * *')),
  INTERCOOP_RPC_TIMEOUT_MS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(500).default(5000)),
  INTERCOOP_HTTP_TIMEOUT_MS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(500).default(10000)),
});

export type IntercoopEnvInput = z.infer<typeof intercoopEnvSchema>;

export interface IntercoopConfig {
  enabled: boolean;
  public_url: string;
  public_rpc_url: string;
  manifest_urls: string[];
  ano_pubkey: string;
  jurisdiction: string;
  protocol_min: number;
  protocol_max: number;
  max_hops: number;
  hold_ttl_sec: number;
  reserve_rate_limit: number;
  max_active_holds: number;
  changelog_retention_days: number;
  manifest_cache_ttl_sec: number;
  clearing_half_life_days: number;
  clearing_alpha: number;
  auth_window_sec: number;
  replay_ttl_sec: number;
  key_cache_ttl_sec: number;
  unreachable_degrade_sec: number;
  attestation_cron: string;
  rpc_timeout_ms: number;
  http_timeout_ms: number;
}

/** Собирает структурированный блок `config.intercoop` из провалидированного env. */
export function buildIntercoopConfig(
  data: IntercoopEnvInput,
  fallbacks: { backendUrl: string; blockchainRpc: string },
): IntercoopConfig {
  const protocolMin = data.INTERCOOP_PROTOCOL_MIN;
  const protocolMax = Math.max(protocolMin, data.INTERCOOP_PROTOCOL_MAX);
  return {
    enabled: data.INTERCOOP_ENABLED,
    public_url: (data.INTERCOOP_PUBLIC_URL ?? fallbacks.backendUrl).replace(/\/+$/, ''),
    public_rpc_url: (data.INTERCOOP_PUBLIC_RPC_URL ?? fallbacks.blockchainRpc).replace(/\/+$/, ''),
    manifest_urls: data.INTERCOOP_MANIFEST_URLS,
    ano_pubkey: data.INTERCOOP_ANO_PUBKEY.trim(),
    jurisdiction: data.INTERCOOP_JURISDICTION.toUpperCase(),
    protocol_min: protocolMin,
    protocol_max: protocolMax,
    max_hops: data.INTERCOOP_MAX_HOPS,
    hold_ttl_sec: data.INTERCOOP_HOLD_TTL_SEC,
    reserve_rate_limit: data.INTERCOOP_RESERVE_RATE_LIMIT,
    max_active_holds: data.INTERCOOP_MAX_ACTIVE_HOLDS,
    changelog_retention_days: data.INTERCOOP_CHANGELOG_RETENTION_DAYS,
    manifest_cache_ttl_sec: data.INTERCOOP_MANIFEST_CACHE_TTL_SEC,
    clearing_half_life_days: data.INTERCOOP_CLEARING_HALF_LIFE_DAYS,
    clearing_alpha: data.INTERCOOP_CLEARING_ALPHA,
    auth_window_sec: data.INTERCOOP_AUTH_WINDOW_SEC,
    replay_ttl_sec: data.INTERCOOP_REPLAY_TTL_SEC,
    key_cache_ttl_sec: data.INTERCOOP_KEY_CACHE_TTL_SEC,
    unreachable_degrade_sec: data.INTERCOOP_UNREACHABLE_DEGRADE_SEC,
    attestation_cron: data.INTERCOOP_ATTESTATION_CRON,
    rpc_timeout_ms: data.INTERCOOP_RPC_TIMEOUT_MS,
    http_timeout_ms: data.INTERCOOP_HTTP_TIMEOUT_MS,
  };
}
