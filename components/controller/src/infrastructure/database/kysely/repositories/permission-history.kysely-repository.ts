import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { affectedCount } from '@coopenomics/extension-kit';
import { PermissionHistorySource } from '~/domain/document-verifier/enums/permission-history.enum';
import type {
  IPermissionHistoryRecord,
  IPermissionKeyWeight,
} from '~/domain/document-verifier/interfaces/permission-history.interface';
import type {
  IPermissionHistoryCounts,
  IPermissionHistoryLatestBlock,
  PermissionHistoryRepository,
} from '~/domain/document-verifier/repositories/permission-history.repository';
import { KYSELY, type Database } from '../kysely.tokens';

const CHUNK_SIZE = 500;

function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function toRecord(row: {
  username: string;
  permission_name: string;
  parent: string;
  threshold: number;
  keys: unknown;
  accounts: unknown;
  waits: unknown;
  block_num: string | number | bigint;
  block_time: Date | string;
  is_deleted: boolean;
  source: string;
  event_id: string | null;
}): IPermissionHistoryRecord {
  return {
    username: row.username,
    permission_name: row.permission_name,
    parent: row.parent,
    threshold: Number(row.threshold),
    keys: parseJsonArray<IPermissionKeyWeight>(row.keys),
    accounts: parseJsonArray<unknown>(row.accounts),
    waits: parseJsonArray<unknown>(row.waits),
    block_num: Number(row.block_num),
    block_time: row.block_time instanceof Date ? row.block_time : new Date(row.block_time),
    is_deleted: Boolean(row.is_deleted),
    source: (row.source as PermissionHistorySource) || PermissionHistorySource.LIVE,
    event_id: row.event_id ?? null,
  };
}

function toDbValues(record: IPermissionHistoryRecord) {
  return {
    username: record.username,
    permission_name: record.permission_name,
    parent: record.parent,
    threshold: record.threshold,
    keys: JSON.stringify(record.keys),
    accounts: JSON.stringify(record.accounts),
    waits: JSON.stringify(record.waits),
    block_num: String(record.block_num),
    block_time: record.block_time,
    is_deleted: record.is_deleted,
    source: record.source,
    event_id: record.event_id,
  };
}

@Injectable()
export class PermissionHistoryKyselyRepository implements PermissionHistoryRepository {
  constructor(@Inject(KYSELY) private readonly db: Database) {}

  async upsert(record: IPermissionHistoryRecord): Promise<boolean> {
    const result = await this.db
      .insertInto('permission_history')
      .values(toDbValues(record))
      .onConflict((oc) => oc.columns(['block_num', 'username', 'permission_name']).doNothing())
      .returning('id')
      .execute();
    return result.length > 0;
  }

  async upsertBatch(records: IPermissionHistoryRecord[]): Promise<number> {
    if (records.length === 0) return 0;
    let inserted = 0;
    for (let i = 0; i < records.length; i += CHUNK_SIZE) {
      const chunk = records.slice(i, i + CHUNK_SIZE);
      const result = await this.db
        .insertInto('permission_history')
        .values(chunk.map(toDbValues))
        .onConflict((oc) => oc.columns(['block_num', 'username', 'permission_name']).doNothing())
        .returning('id')
        .execute();
      inserted += result.length;
    }
    return inserted;
  }

  async findAtTime(username: string, permissionName: string, at: Date): Promise<IPermissionHistoryRecord | null> {
    const row = await this.db
      .selectFrom('permission_history')
      .selectAll()
      .where('username', '=', username)
      .where('permission_name', '=', permissionName)
      .where('block_time', '<=', at)
      .orderBy('block_time', 'desc')
      .orderBy('block_num', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row ? toRecord(row) : null;
  }

  async hasAnyForUsername(username: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('permission_history')
      .select('id')
      .where('username', '=', username)
      .limit(1)
      .executeTakeFirst();
    return Boolean(row);
  }

  async findUsernamesWithoutHistory(usernames: string[]): Promise<string[]> {
    const unique = [...new Set(usernames.filter(Boolean))];
    if (unique.length === 0) return [];
    const existing = new Set<string>();
    for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
      const chunk = unique.slice(i, i + CHUNK_SIZE);
      const rows = await this.db
        .selectFrom('permission_history')
        .select('username')
        .distinct()
        .where('username', 'in', chunk)
        .execute();
      for (const row of rows) existing.add(row.username);
    }
    return unique.filter((u) => !existing.has(u));
  }

  async deleteAfterBlock(blockNum: number): Promise<number> {
    const result = await this.db
      .deleteFrom('permission_history')
      .where('block_num', '>', String(Math.max(0, blockNum)))
      .where('source', '!=', PermissionHistorySource.RPC_SEED)
      .execute();
    return affectedCount(result);
  }

  async deleteRpcSeedForUsernames(usernames: string[]): Promise<number> {
    const unique = [...new Set(usernames.filter(Boolean))];
    if (unique.length === 0) return 0;
    let deleted = 0;
    for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
      const chunk = unique.slice(i, i + CHUNK_SIZE);
      const result = await this.db
        .deleteFrom('permission_history')
        .where('username', 'in', chunk)
        .where('source', '=', PermissionHistorySource.RPC_SEED)
        .where('block_num', '=', '0')
        .execute();
      deleted += affectedCount(result);
    }
    return deleted;
  }

  async getLatestBlock(): Promise<IPermissionHistoryLatestBlock | null> {
    const row = await this.db
      .selectFrom('permission_history')
      .select(['block_num', 'block_time'])
      .where('block_num', '>', '0')
      .orderBy('block_num', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (!row) return null;
    return {
      block_num: Number(row.block_num),
      block_time: row.block_time instanceof Date ? row.block_time : new Date(row.block_time),
    };
  }

  async getCounts(): Promise<IPermissionHistoryCounts> {
    const row = await this.db
      .selectFrom('permission_history')
      .select([
        sql<string>`count(distinct username)`.as('indexed_accounts_count'),
        sql<string>`count(*)`.as('total_records_count'),
      ])
      .executeTakeFirstOrThrow();
    return {
      indexed_accounts_count: Number(row.indexed_accounts_count),
      total_records_count: Number(row.total_records_count),
    };
  }
}
