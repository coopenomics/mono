import { Inject, Injectable, Optional } from '@nestjs/common';
import type Redis from 'ioredis';
import { config } from '~/config';
import { PermissionIndexSyncStatus } from '~/domain/document-verifier/enums/permission-history.enum';
import type { IPermissionIndexStatus } from '~/domain/document-verifier/interfaces/permission-history.interface';
import {
  PERMISSION_HISTORY_REPOSITORY,
  type PermissionHistoryRepository,
} from '~/domain/document-verifier/repositories/permission-history.repository';
import { REDIS_PROVIDER } from '~/infrastructure/redis/redis.provider';
import { BlockchainService } from '../blockchain.service';

export const STREAM_LAG_LAGGING_THRESHOLD = 10;
export const STREAM_LAG_OFFLINE_THRESHOLD = 500;

export interface IPermissionIndexSnapshot extends IPermissionIndexStatus {
  head_block_time: string | null;
}

export interface IPermissionIndexStatusOptions {
  /** Считать ли объём индекса (`count(*)`); для C6 счётчики не нужны. */
  withCounts?: boolean;
}

const CHAIN_HEAD_CACHE_MS = 2000;

/** Преобразует плоский список `[k, v, k, v, ...]` из команд Redis XINFO/XREVRANGE в словарь. */
function parseRedisPairs(flat: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (let i = 0; i + 1 < flat.length; i += 2) {
    out[String(flat[i])] = flat[i + 1];
  }
  return out;
}

/** Приводит время блока цепи (`2026-06-03T16:56:03.500`) к UTC ISO-8601. */
function toUtcIso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'string' || value.length === 0) return null;
  const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

export function classifyStreamLag(streamLag: number | null): PermissionIndexSyncStatus {
  if (streamLag === null || streamLag > STREAM_LAG_OFFLINE_THRESHOLD) {
    return PermissionIndexSyncStatus.OFFLINE;
  }
  if (streamLag > STREAM_LAG_LAGGING_THRESHOLD) {
    return PermissionIndexSyncStatus.LAGGING;
  }
  return PermissionIndexSyncStatus.SYNCED;
}

/**
 * Вычисляет состояние синхронизации локального индекса истории ключей с потоком `parser2`.
 *
 * Метрика актуальности — лаг consumer-group контроллера в Redis Stream `ce:parser2:<chain_id>:events`:
 * в тихие периоды цепи смены ключей редки, поэтому номер последней строки `permission_history`
 * законно отстаёт от головы цепи, а `stream_lag = 0` означает полную синхронизацию.
 */
@Injectable()
export class PermissionIndexStatusService {
  private readonly streamKey = `ce:parser2:${config.blockchain.id}:events`;
  private readonly groupName = `controller-${config.coopname}`;
  private chainHeadCache: { at: number; value: { head_block: number; head_block_time: string | null } } | null = null;

  constructor(
    @Inject(PERMISSION_HISTORY_REPOSITORY) private readonly repository: PermissionHistoryRepository,
    private readonly blockchainService: BlockchainService,
    @Optional()
    @Inject(REDIS_PROVIDER)
    private readonly redisClient: { streamManager?: Redis } | null = null
  ) {}

  async getStatus(options: IPermissionIndexStatusOptions = {}): Promise<IPermissionIndexSnapshot> {
    const [streamLag, parserTip, chainInfo] = await Promise.all([
      this.readStreamLag(),
      this.readParserTip(),
      this.readChainHead(),
    ]);
    const counts =
      options.withCounts === false
        ? { indexed_accounts_count: 0, total_records_count: 0 }
        : await this.repository.getCounts();
    const latestDbBlock =
      parserTip.block_num === null ? await this.repository.getLatestBlock() : null;

    const currentBlock = parserTip.block_num ?? latestDbBlock?.block_num ?? 0;
    const currentBlockTime = parserTip.block_time ?? (latestDbBlock ? latestDbBlock.block_time.toISOString() : null);

    return {
      status: classifyStreamLag(streamLag),
      head_block: chainInfo.head_block,
      head_block_time: chainInfo.head_block_time,
      current_block: currentBlock,
      current_block_time: currentBlockTime,
      stream_lag: streamLag,
      indexed_accounts_count: counts.indexed_accounts_count,
      total_records_count: counts.total_records_count,
    };
  }

  private async readStreamLag(): Promise<number | null> {
    const redis = this.redisClient?.streamManager;
    if (!redis) return null;
    try {
      const raw = (await redis.call('XINFO', 'GROUPS', this.streamKey)) as unknown[];
      if (!Array.isArray(raw)) return null;
      for (const entry of raw) {
        if (!Array.isArray(entry)) continue;
        const info = parseRedisPairs(entry);
        if (info.name === this.groupName) {
          if (info.lag === null || info.lag === undefined) return null;
          const lag = Number(info.lag);
          return Number.isNaN(lag) ? null : lag;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  private async readParserTip(): Promise<{ block_num: number | null; block_time: string | null }> {
    const redis = this.redisClient?.streamManager;
    if (!redis) return { block_num: null, block_time: null };
    try {
      const raw = (await redis.call('XREVRANGE', this.streamKey, '+', '-', 'COUNT', '1')) as unknown[];
      if (!Array.isArray(raw) || raw.length === 0) return { block_num: null, block_time: null };
      const entry = raw[0] as [string, unknown[]] | undefined;
      if (!entry || !Array.isArray(entry[1])) return { block_num: null, block_time: null };
      const fields = parseRedisPairs(entry[1]);
      if (typeof fields.data !== 'string') return { block_num: null, block_time: null };
      const parsed = JSON.parse(fields.data) as { block_num?: unknown; block_time?: unknown };
      const blockNum = typeof parsed.block_num === 'number' ? parsed.block_num : null;
      return {
        block_num: blockNum,
        block_time: toUtcIso(parsed.block_time),
      };
    } catch {
      return { block_num: null, block_time: null };
    }
  }

  private async readChainHead(): Promise<{ head_block: number; head_block_time: string | null }> {
    if (this.chainHeadCache && Date.now() - this.chainHeadCache.at < CHAIN_HEAD_CACHE_MS) {
      return this.chainHeadCache.value;
    }
    try {
      const info = await this.blockchainService.getInfo();
      const value = {
        head_block: Number(info.head_block_num ?? 0),
        head_block_time: toUtcIso(info.head_block_time),
      };
      this.chainHeadCache = { at: Date.now(), value };
      return value;
    } catch {
      return { head_block: 0, head_block_time: null };
    }
  }
}
