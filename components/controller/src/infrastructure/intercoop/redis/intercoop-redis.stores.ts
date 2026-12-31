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

/**
 * Redis sliding-window хранилище DoS-лимитов для `Reserve` и счётчика
 * систематических нарушений (NFR13: 60/мин, 5 превышений за 10 мин → degraded).
 */
@Injectable()
export class IntercoopRateLimitStore {
  constructor(@Inject(REDIS_PROVIDER) private readonly redis: RedisBundle) {}

  async incrementWindow(key: string, windowSec: number): Promise<number> {
    const count = await this.redis.publisher.incr(key);
    if (count === 1) {
      await this.redis.publisher.expire(key, windowSec);
    }
    return count;
  }

  async recordReserveAttempt(edgeKey: string, limitPerMin = config.intercoop.reserve_rate_limit): Promise<{
    allowed: boolean;
    count: number;
  }> {
    const bucket = Math.floor(Date.now() / 60_000);
    const key = `intercoop:rl:reserve:${edgeKey.toLowerCase()}:${bucket}`;
    const count = await this.incrementWindow(key, 65);
    return { allowed: count <= limitPerMin, count };
  }

  /** Регистрирует превышение лимита в скользящем 10-минутном окне (5 нарушений → degraded). */
  async recordAbuseViolation(edgeKey: string): Promise<number> {
    const key = `intercoop:rl:abuse:${edgeKey.toLowerCase()}`;
    return this.incrementWindow(key, 600);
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
