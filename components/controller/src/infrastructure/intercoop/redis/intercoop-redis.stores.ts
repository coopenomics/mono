import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import config from '~/config/config';
import { REDIS_PROVIDER } from '~/infrastructure/redis/redis.provider';

interface RedisBundle {
  publisher: Redis;
}

/**
 * Redis-кэш защиты от повторов (replay-атак) межузловых запросов (NFR9).
 *
 * Ключ: `intercoop:replay:${chain}:${coop}:${timestamp}:${requestHash}`
 * Операция: атомарный `SET key 1 EX ttl NX` (по умолчанию `ttl = 360 с`,
 * для меток с опережением часов — перекрывает полное окно `futureSkew + window + 60`).
 */
@Injectable()
export class IntercoopReplayStore {
  constructor(@Inject(REDIS_PROVIDER) private readonly redis: RedisBundle) {}

  async claim(
    chainId: string,
    coop: string,
    timestamp: string,
    requestHash: string,
    ttlSec = config.intercoop.replay_ttl_sec,
  ): Promise<boolean> {
    // Ключ обязан пережить всё окно допустимых меток, иначе тот же подписанный
    // запрос можно повторить после истечения ключа, но ещё внутри ±window.
    const effectiveTtl = Math.max(ttlSec, config.intercoop.auth_window_sec + 60);
    const key = `intercoop:replay:${chainId.toLowerCase()}:${coop.toLowerCase()}:${timestamp}:${requestHash.toLowerCase()}`;
    const result = await this.redis.publisher.set(key, '1', 'EX', effectiveTtl, 'NX');
    return result === 'OK';
  }
}

/**
 * Redis-кэш публичных ключей разрешений аккаунтов партнёров (`intercoop` → fallback `active`).
 * TTL по умолчанию `300 с` (5 минут); поддерживает принудительное обновление при
 * промахе подписи для прозрачной ротации ключей без простоя.
 */
@Injectable()
export class PermissionKeyCache {
  constructor(@Inject(REDIS_PROVIDER) private readonly redis: RedisBundle) {}

  private cacheKey(chainId: string, coop: string): string {
    return `intercoop:permkeys:${chainId.toLowerCase()}:${coop.toLowerCase()}`;
  }

  async get(chainId: string, coop: string): Promise<string[] | null> {
    const raw = await this.redis.publisher.get(this.cacheKey(chainId, coop));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : null;
    } catch {
      return null;
    }
  }

  async set(
    chainId: string,
    coop: string,
    keys: readonly string[],
    ttlSec = config.intercoop.key_cache_ttl_sec,
  ): Promise<void> {
    await this.redis.publisher.set(this.cacheKey(chainId, coop), JSON.stringify(keys), 'EX', ttlSec);
  }

  async invalidate(chainId: string, coop: string): Promise<void> {
    await this.redis.publisher.del(this.cacheKey(chainId, coop));
  }
}

/** Окно учёта систематических нарушений DoS-лимита `Reserve` (10 мин, NFR13). */
export const INTERCOOP_DOS_ABUSE_WINDOW_MS = 10 * 60 * 1000;

/** Порог превышений DoS-лимита за 10 мин для автоперевода ребра в `degraded` (NFR13). */
export const INTERCOOP_DOS_ABUSE_THRESHOLD = 5;

/** Окно подсчёта частоты входящих запросов `Reserve` на ребро (1 мин, NFR13). */
export const INTERCOOP_RESERVE_WINDOW_MS = 60 * 1000;

const RESERVE_ATTEMPT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowStart = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
local ttl = tonumber(ARGV[5])
redis.call('ZREMRANGEBYSCORE', key, '-inf', windowStart)
local count = redis.call('ZCARD', key)
if count >= limit then
  return {0, count + 1}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, ttl)
return {1, count + 1}
`;

const ABUSE_VIOLATION_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowStart = tonumber(ARGV[2])
local member = ARGV[3]
local ttl = tonumber(ARGV[4])
redis.call('ZREMRANGEBYSCORE', key, '-inf', windowStart)
redis.call('ZADD', key, now, member)
local count = redis.call('ZCARD', key)
redis.call('PEXPIRE', key, ttl)
return count
`;

/**
 * Redis sliding-window хранилище DoS-лимитов для `Reserve` и счётчика
 * систематических нарушений (NFR13: 60/мин, 5 превышений за 10 мин → degraded).
 *
 * Проверка лимита и добавление отметки выполняются атомарным Lua-сценарием
 * (Redis Sorted Sets), чтобы параллельные Reserve не обходили порог гонкой
 * между `ZCARD` и `ZADD`.
 */
@Injectable()
export class IntercoopRateLimitStore {
  private memberSeq = 0;
  private readonly instanceId = Math.random().toString(36).slice(2, 8);

  constructor(@Inject(REDIS_PROVIDER) private readonly redis: RedisBundle) {}

  private nextMember(nowMs: number): string {
    this.memberSeq = (this.memberSeq + 1) % 1_000_000;
    return `${nowMs}:${this.instanceId}:${this.memberSeq}`;
  }

  /**
   * Проверяет и регистрирует входящую попытку `Reserve` по ребру в скользящем
   * минутном окне (`INTERCOOP_RESERVE_RATE_LIMIT`, по умолчанию 60/мин).
   */
  async recordReserveAttempt(
    edgeKey: string,
    limitPerMin = config.intercoop.reserve_rate_limit,
    nowMs = Date.now(),
  ): Promise<{
    allowed: boolean;
    count: number;
  }> {
    const key = `intercoop:rl:reserve:${edgeKey.toLowerCase()}`;
    const windowStart = nowMs - INTERCOOP_RESERVE_WINDOW_MS;
    const result = (await this.redis.publisher.eval(
      RESERVE_ATTEMPT_LUA,
      1,
      key,
      String(nowMs),
      String(windowStart),
      String(limitPerMin),
      this.nextMember(nowMs),
      String(INTERCOOP_RESERVE_WINDOW_MS + 5_000),
    )) as [number, number];
    return { allowed: Number(result[0]) === 1, count: Number(result[1]) };
  }

  /**
   * Регистрирует превышение DoS-лимита (частоты `Reserve` или числа активных `HoldTicket`)
   * в скользящем 10-минутном окне (`5` нарушений за `10 мин` → автоперевод ребра в `degraded`).
   */
  async recordAbuseViolation(
    edgeKey: string,
    nowMs = Date.now(),
    windowMs = INTERCOOP_DOS_ABUSE_WINDOW_MS,
  ): Promise<number> {
    const key = `intercoop:rl:abuse:${edgeKey.toLowerCase()}`;
    const windowStart = nowMs - windowMs;
    const count = await this.redis.publisher.eval(
      ABUSE_VIOLATION_LUA,
      1,
      key,
      String(nowMs),
      String(windowStart),
      this.nextMember(nowMs),
      String(windowMs + 5_000),
    );
    return Number(count);
  }

  /** Возвращает текущее число нарушений DoS-лимита по ребру в скользящем 10-минутном окне. */
  async getAbuseViolationCount(
    edgeKey: string,
    nowMs = Date.now(),
    windowMs = INTERCOOP_DOS_ABUSE_WINDOW_MS,
  ): Promise<number> {
    const key = `intercoop:rl:abuse:${edgeKey.toLowerCase()}`;
    await this.redis.publisher.zremrangebyscore(key, '-inf', nowMs - windowMs);
    return this.redis.publisher.zcard(key);
  }
}

/**
 * Redis-хранилище монотонного порога компактизации `intercoop_changelog`
 * (`compacted_floor_seq`, `NFR4`). Сохраняет наибольший удалённый при
 * компактизации `seq`, чтобы узлы после перезапуска точно отдавали `410 Gone`
 * при запросах с устаревшим курсором.
 */
@Injectable()
export class IntercoopChangelogWatermarkStore {
  private static readonly KEY = 'intercoop:changelog:compacted_floor_seq';

  constructor(@Inject(REDIS_PROVIDER) private readonly redis: RedisBundle) {}

  async getCompactedFloorSeq(): Promise<bigint> {
    const raw = await this.redis.publisher.get(IntercoopChangelogWatermarkStore.KEY);
    if (!raw || !/^\d+$/.test(raw.trim())) return 0n;
    return BigInt(raw.trim());
  }

  async advanceCompactedFloorSeq(seq: bigint): Promise<bigint> {
    const current = await this.getCompactedFloorSeq();
    const next = seq > current ? seq : current;
    if (next > current) {
      await this.redis.publisher.set(IntercoopChangelogWatermarkStore.KEY, next.toString());
    }
    return next;
  }
}
