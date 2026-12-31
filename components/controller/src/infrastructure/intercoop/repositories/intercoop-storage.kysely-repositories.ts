import { Inject, Injectable } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import { affectedCount, inTransaction, type PaginationInputDTO, type PaginationResult } from '@coopenomics/extension-kit';
import {
  IntercoopChangeOp,
  type FxQuote,
  type HoldEdgeAmount,
  type HoldTicket,
  type IntercoopNodeRef,
  type IntercoopObligationDirection,
  type LinkStateNeighbor,
} from '@coopenomics/intercoop';
import {
  IntercoopHoldRole,
  IntercoopHoldStatus,
  IntercoopReconciliationStatus,
} from '~/domain/intercoop/enums/intercoop.enums';
import type {
  IntercoopChangelogCompactionResult,
  IntercoopChangelogInsert,
  IntercoopChangelogItem,
  IntercoopChangelogLocalDraft,
  IntercoopChangelogRepository,
  IntercoopChangelogSnapshotResult,
  IntercoopGraphStateItem,
  IntercoopGraphStateRepository,
  IntercoopHoldItem,
  IntercoopHoldRepository,
  IntercoopLedgerEntryItem,
  IntercoopLedgerEntryRepository,
  IntercoopPeerCursorItem,
  IntercoopPeerCursorRepository,
  IntercoopReconciliationItem,
  IntercoopReconciliationRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { KYSELY } from '~/infrastructure/database/kysely/kysely.tokens';
import type { DB } from '~/infrastructure/database/kysely/database.types';

function parseJson<T>(value: unknown): T {
  return typeof value === 'string' ? (JSON.parse(value) as T) : (value as T);
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function toDateOrNull(value: Date | string | null | undefined): Date | null {
  return value ? toDate(value) : null;
}

// ── 1. IntercoopChangelogKyselyRepository ───────────────────────────────────

@Injectable()
export class IntercoopChangelogKyselyRepository implements IntercoopChangelogRepository {
  constructor(@Inject(KYSELY) private readonly db: Kysely<DB>) {}

  async insert(entry: IntercoopChangelogInsert): Promise<IntercoopChangelogItem | null> {
    const row = await this.db
      .insertInto('intercoop_changelog')
      .values(this.buildInsertValues(entry))
      .onConflict((oc) => oc.columns(['origin_chain_id', 'origin_coop', 'origin_seq']).doNothing())
      .returningAll()
      .executeTakeFirst();

    return row ? this.mapRow(row) : null;
  }

  async insertLocal(
    draft: IntercoopChangelogLocalDraft,
    sign: (originSeq: bigint) => string,
  ): Promise<IntercoopChangelogItem> {
    return inTransaction(this.db, async (trx) => {
      const seqResult = await sql<{ next_seq: string }>`
        SELECT nextval(pg_get_serial_sequence('intercoop_changelog', 'seq'))::text AS next_seq
      `.execute(trx);
      const nextSeqRaw = seqResult.rows[0]?.next_seq;
      if (!nextSeqRaw) {
        throw new Error('Failed to allocate next intercoop_changelog sequence value');
      }
      const originSeq = BigInt(nextSeqRaw);
      const originSig = sign(originSeq);

      const row = await trx
        .insertInto('intercoop_changelog')
        .values({
          seq: originSeq.toString(),
          ...this.buildInsertValues({
            ...draft,
            origin_seq: originSeq.toString(),
            origin_sig: originSig,
          }),
        })
        .returningAll()
        .executeTakeFirstOrThrow();

      return this.mapRow(row);
    });
  }

  async insertRelayedWithCursor(
    entry: IntercoopChangelogInsert,
    cursor: { edgeKey: string; app: string; lastSeq: bigint; syncedAt?: Date },
  ): Promise<IntercoopChangelogItem | null> {
    const syncedAt = cursor.syncedAt ?? new Date();
    const seqStr = cursor.lastSeq.toString();

    return inTransaction(this.db, async (trx) => {
      const inserted = await trx
        .insertInto('intercoop_changelog')
        .values(this.buildInsertValues(entry))
        .onConflict((oc) => oc.columns(['origin_chain_id', 'origin_coop', 'origin_seq']).doNothing())
        .returningAll()
        .executeTakeFirst();

      await trx
        .insertInto('intercoop_peer_cursors')
        .values({
          edge_key: cursor.edgeKey.toLowerCase(),
          app: cursor.app,
          last_seq: seqStr,
          last_sync_at: syncedAt,
          updated_at: syncedAt,
        })
        .onConflict((oc) =>
          oc.columns(['edge_key', 'app']).doUpdateSet({
            last_seq: sql<string>`GREATEST(intercoop_peer_cursors.last_seq, EXCLUDED.last_seq)`,
            last_sync_at: syncedAt,
            updated_at: syncedAt,
          }),
        )
        .execute();

      return inserted ? this.mapRow(inserted) : null;
    });
  }

  async existsByOrigin(originChainId: string, originCoop: string, originSeq: bigint): Promise<boolean> {
    const row = await this.db
      .selectFrom('intercoop_changelog')
      .select('seq')
      .where('origin_chain_id', '=', originChainId.toLowerCase())
      .where('origin_coop', '=', originCoop.toLowerCase())
      .where('origin_seq', '=', originSeq.toString())
      .limit(1)
      .executeTakeFirst();
    return Boolean(row);
  }

  async findSince(
    sinceSeq: bigint,
    apps?: string[],
    limit = 200,
    options?: { onlyRelayable?: boolean },
  ): Promise<IntercoopChangelogItem[]> {
    let query = this.db
      .selectFrom('intercoop_changelog')
      .selectAll()
      .where('seq', '>', sinceSeq.toString())
      .orderBy('seq', 'asc')
      // Сервис запрашивает limit + 1 для определения has_more (до 500 + 1).
      .limit(Math.max(1, Math.min(limit, 501)));

    if (apps && apps.length > 0) {
      query = query.where('app', 'in', apps);
    }
    if (options?.onlyRelayable) {
      query = query.where(sql<boolean>`hop_count < max_hops`);
    }

    const rows = await query.execute();
    return rows.map((row) => this.mapRow(row));
  }

  async findLatestSnapshot(apps?: string[]): Promise<IntercoopChangelogSnapshotResult> {
    return inTransaction(this.db, async (trx) => {
      const maxRow = await trx
        .selectFrom('intercoop_changelog')
        .select((eb) => eb.fn.max<string>('seq').as('max_seq'))
        .executeTakeFirst();
      const seq = maxRow?.max_seq != null ? BigInt(maxRow.max_seq) : 0n;
      if (seq === 0n) {
        return { seq: 0n, items: [] };
      }

      const appFilter =
        apps && apps.length > 0
          ? sql`AND app IN (${sql.join(apps.map((app) => sql`${app}`))})`
          : sql``;

      // Верхняя граница `seq <= max_seq` согласует выборку со значением `snapshot.seq`
      // внутри READ COMMITTED: записи старше `max_seq` клиент дочитает через `/changes?since=seq`.
      const rowsResult = await sql<Record<string, unknown>>`
        SELECT *
        FROM (
          SELECT DISTINCT ON (app, entity_type, entity_key) *
          FROM intercoop_changelog
          WHERE seq <= ${seq.toString()}
          ${appFilter}
          ORDER BY app, entity_type, entity_key, seq DESC
        ) latest
        WHERE latest.op = ${IntercoopChangeOp.UPSERT}
          AND latest.hop_count < latest.max_hops
        ORDER BY latest.seq ASC
      `.execute(trx);

      return {
        seq,
        items: rowsResult.rows.map((row) => this.mapRow(row)),
      };
    });
  }

  async getMinSeq(): Promise<bigint | null> {
    const row = await this.db
      .selectFrom('intercoop_changelog')
      .select((eb) => eb.fn.min<string>('seq').as('min_seq'))
      .executeTakeFirst();
    return row?.min_seq != null ? BigInt(row.min_seq) : null;
  }

  async getMaxSeq(): Promise<bigint> {
    const row = await this.db
      .selectFrom('intercoop_changelog')
      .select((eb) => eb.fn.max<string>('seq').as('max_seq'))
      .executeTakeFirst();
    return row?.max_seq != null ? BigInt(row.max_seq) : 0n;
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const result = await this.db
      .deleteFrom('intercoop_changelog')
      .where('created_at', '<', cutoff)
      .execute();
    return affectedCount(result);
  }

  async compactOlderThan(cutoff: Date): Promise<IntercoopChangelogCompactionResult> {
    return inTransaction(this.db, async (trx) => {
      const deleted = await sql<{ seq: string }>`
        DELETE FROM intercoop_changelog c
        WHERE c.created_at < ${cutoff}
          AND (
            c.op = ${IntercoopChangeOp.DELETE}
            OR EXISTS (
              SELECT 1
              FROM intercoop_changelog newer
              WHERE newer.app = c.app
                AND newer.entity_type = c.entity_type
                AND newer.entity_key = c.entity_key
                AND newer.seq > c.seq
            )
          )
        RETURNING c.seq::text AS seq
      `.execute(trx);

      let maxDeletedSeq: bigint | null = null;
      for (const row of deleted.rows) {
        const current = BigInt(row.seq);
        if (maxDeletedSeq === null || current > maxDeletedSeq) {
          maxDeletedSeq = current;
        }
      }

      return {
        deletedCount: deleted.rows.length,
        maxDeletedSeq,
      };
    });
  }

  async countByApp(): Promise<Record<string, number>> {
    const rows = await this.db
      .selectFrom('intercoop_changelog')
      .select(['app', (eb) => eb.fn.countAll<string>().as('cnt')])
      .groupBy('app')
      .execute();
    const result: Record<string, number> = {};
    for (const row of rows) {
      result[String(row.app)] = Number(row.cnt ?? 0);
    }
    return result;
  }

  async notify(channel: string, payload: string): Promise<void> {
    await sql`SELECT pg_notify(${channel}, ${payload})`.execute(this.db);
  }

  private buildInsertValues(entry: IntercoopChangelogInsert) {
    return {
      origin_chain_id: entry.origin_chain_id.toLowerCase(),
      origin_coop: entry.origin_coop.toLowerCase(),
      origin_seq: String(entry.origin_seq),
      hop_count: entry.hop_count,
      max_hops: entry.max_hops,
      app: entry.app,
      entity_type: entry.entity_type,
      entity_key: entry.entity_key,
      op: entry.op,
      dto_version: entry.dto_version,
      payload: JSON.stringify(entry.payload),
      payload_hash: entry.payload_hash.toLowerCase(),
      proof: entry.proof ? JSON.stringify(entry.proof) : null,
      origin_sig: entry.origin_sig,
      ...(entry.created_at ? { created_at: entry.created_at } : {}),
    };
  }

  private mapRow(row: Record<string, unknown>): IntercoopChangelogItem {
    return {
      seq: String(row.seq),
      origin_chain_id: String(row.origin_chain_id),
      origin_coop: String(row.origin_coop),
      origin_seq: String(row.origin_seq),
      hop_count: Number(row.hop_count),
      max_hops: Number(row.max_hops),
      app: String(row.app),
      entity_type: String(row.entity_type),
      entity_key: String(row.entity_key),
      op: row.op as IntercoopChangeOp,
      dto_version: String(row.dto_version),
      payload: parseJson<Record<string, unknown>>(row.payload),
      payload_hash: String(row.payload_hash),
      proof: row.proof != null ? parseJson<Record<string, unknown>>(row.proof) : null,
      origin_sig: String(row.origin_sig),
      created_at: toDate(row.created_at as Date | string),
    };
  }
}

// ── 2. IntercoopPeerCursorKyselyRepository ──────────────────────────────────

@Injectable()
export class IntercoopPeerCursorKyselyRepository implements IntercoopPeerCursorRepository {
  constructor(@Inject(KYSELY) private readonly db: Kysely<DB>) {}

  async find(edgeKey: string, app: string): Promise<IntercoopPeerCursorItem | null> {
    const row = await this.db
      .selectFrom('intercoop_peer_cursors')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('app', '=', app)
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async findByEdge(edgeKey: string): Promise<IntercoopPeerCursorItem[]> {
    const rows = await this.db
      .selectFrom('intercoop_peer_cursors')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .execute();
    return rows.map((row) => this.mapRow(row));
  }

  async findAll(): Promise<IntercoopPeerCursorItem[]> {
    const rows = await this.db.selectFrom('intercoop_peer_cursors').selectAll().execute();
    return rows.map((row) => this.mapRow(row));
  }

  async upsert(edgeKey: string, app: string, lastSeq: bigint, syncedAt = new Date()): Promise<void> {
    const seqStr = lastSeq.toString();
    await this.db
      .insertInto('intercoop_peer_cursors')
      .values({
        edge_key: edgeKey.toLowerCase(),
        app,
        last_seq: seqStr,
        last_sync_at: syncedAt,
        updated_at: syncedAt,
      })
      .onConflict((oc) =>
        oc.columns(['edge_key', 'app']).doUpdateSet({
          last_seq: sql<string>`GREATEST(intercoop_peer_cursors.last_seq, EXCLUDED.last_seq)`,
          last_sync_at: syncedAt,
          updated_at: syncedAt,
        }),
      )
      .execute();
  }

  private mapRow(row: {
    edge_key: string;
    app: string;
    last_seq: string | number;
    last_sync_at: Date | string | null;
    updated_at: Date | string;
  }): IntercoopPeerCursorItem {
    return {
      edge_key: row.edge_key,
      app: row.app,
      last_seq: String(row.last_seq),
      last_sync_at: toDateOrNull(row.last_sync_at),
      updated_at: toDate(row.updated_at),
    };
  }
}

// ── 3. IntercoopGraphStateKyselyRepository ──────────────────────────────────

@Injectable()
export class IntercoopGraphStateKyselyRepository implements IntercoopGraphStateRepository {
  constructor(@Inject(KYSELY) private readonly db: Kysely<DB>) {}

  async findNode(chainId: string, account: string): Promise<IntercoopGraphStateItem | null> {
    const row = await this.db
      .selectFrom('intercoop_graph_state')
      .selectAll()
      .where('node_chain_id', '=', chainId.toLowerCase())
      .where('node_account', '=', account.toLowerCase())
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async findAllActive(now = new Date()): Promise<IntercoopGraphStateItem[]> {
    const rows = await this.db
      .selectFrom('intercoop_graph_state')
      .selectAll()
      .where('expires_at', '>', now)
      .execute();
    return rows.map((row) => this.mapRow(row));
  }

  async upsertIfNewer(item: Omit<IntercoopGraphStateItem, 'updated_at'>): Promise<boolean> {
    const now = new Date();
    const result = await this.db
      .insertInto('intercoop_graph_state')
      .values({
        node_chain_id: item.node_chain_id.toLowerCase(),
        node_account: item.node_account.toLowerCase(),
        seq: String(item.seq),
        neighbors: JSON.stringify(item.neighbors),
        signature: item.signature,
        announced_at: item.announced_at,
        expires_at: item.expires_at,
        updated_at: now,
      })
      .onConflict((oc) =>
        oc
          .columns(['node_chain_id', 'node_account'])
          .doUpdateSet({
            seq: String(item.seq),
            neighbors: JSON.stringify(item.neighbors),
            signature: item.signature,
            announced_at: item.announced_at,
            expires_at: item.expires_at,
            updated_at: now,
          })
          .where(sql<boolean>`intercoop_graph_state.seq < excluded.seq`),
      )
      .execute();
    return affectedCount(result) > 0;
  }

  async deleteExpired(now = new Date()): Promise<number> {
    const result = await this.db
      .deleteFrom('intercoop_graph_state')
      .where('expires_at', '<=', now)
      .execute();
    return affectedCount(result);
  }

  private mapRow(row: Record<string, unknown>): IntercoopGraphStateItem {
    return {
      node_chain_id: String(row.node_chain_id),
      node_account: String(row.node_account),
      seq: String(row.seq),
      neighbors: parseJson<LinkStateNeighbor[]>(row.neighbors),
      signature: String(row.signature),
      announced_at: toDate(row.announced_at as Date | string),
      expires_at: toDate(row.expires_at as Date | string),
      updated_at: toDate(row.updated_at as Date | string),
    };
  }
}

// ── 4. IntercoopHoldKyselyRepository ────────────────────────────────────────

@Injectable()
export class IntercoopHoldKyselyRepository implements IntercoopHoldRepository {
  constructor(@Inject(KYSELY) private readonly db: Kysely<DB>) {}

  async findById(holdId: string): Promise<IntercoopHoldItem | null> {
    const row = await this.db
      .selectFrom('intercoop_holds')
      .selectAll()
      .where('hold_id', '=', holdId)
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async countActiveByEdge(edgeKey: string): Promise<number> {
    const row = await this.db
      .selectFrom('intercoop_holds')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('status', '=', IntercoopHoldStatus.RESERVED)
      .where('expires_at', '>', new Date())
      .executeTakeFirst();
    return Number(row?.cnt ?? 0);
  }

  async countActiveTotal(now = new Date()): Promise<number> {
    const row = await this.db
      .selectFrom('intercoop_holds')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('status', '=', IntercoopHoldStatus.RESERVED)
      .where('expires_at', '>', now)
      .executeTakeFirst();
    return Number(row?.cnt ?? 0);
  }

  async countActiveIncomingByEdge(edgeKey: string, now = new Date()): Promise<number> {
    const row = await this.db
      .selectFrom('intercoop_holds')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('role', 'in', [IntercoopHoldRole.TRANSIT, IntercoopHoldRole.TARGET])
      .where('status', '=', IntercoopHoldStatus.RESERVED)
      .where('expires_at', '>', now)
      .executeTakeFirst();
    return Number(row?.cnt ?? 0);
  }

  async findActiveForEdge(edgeKey: string, now = new Date()): Promise<IntercoopHoldItem[]> {
    const normalized = edgeKey.toLowerCase();
    const matcher = JSON.stringify([{ edge: normalized }]);
    const rows = await this.db
      .selectFrom('intercoop_holds')
      .selectAll()
      .where('status', '=', IntercoopHoldStatus.RESERVED)
      .where('expires_at', '>', now)
      .where((eb) =>
        eb.or([
          eb('edge_key', '=', normalized),
          sql<boolean>`amounts_by_edge @> ${matcher}::jsonb`,
        ]),
      )
      .execute();
    return rows.map((row) => this.mapRow(row));
  }

  async create(item: Omit<IntercoopHoldItem, 'created_at' | 'updated_at'>): Promise<IntercoopHoldItem> {
    const now = new Date();
    const row = await this.db
      .insertInto('intercoop_holds')
      .values({
        hold_id: item.hold_id,
        role: item.role,
        status: item.status,
        app: item.app,
        edge_key: item.edge_key ? item.edge_key.toLowerCase() : null,
        resource_key: item.resource_key,
        qty: item.qty,
        route_nodes: JSON.stringify(item.route_nodes),
        route_length: item.route_length,
        amounts_by_edge: JSON.stringify(item.amounts_by_edge),
        fx_quotes: JSON.stringify(item.fx_quotes),
        ticket_json: item.ticket_json ? JSON.stringify(item.ticket_json) : null,
        proof_json: item.proof_json ? JSON.stringify(item.proof_json) : null,
        expires_at: item.expires_at,
        created_at: now,
        updated_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return this.mapRow(row);
  }

  async updateHoldDetails(
    holdId: string,
    patch: Partial<
      Pick<IntercoopHoldItem, 'ticket_json' | 'proof_json' | 'amounts_by_edge' | 'fx_quotes' | 'expires_at'>
    >,
  ): Promise<boolean> {
    const updateData: Record<string, unknown> = { updated_at: new Date() };
    if (patch.ticket_json !== undefined) {
      updateData.ticket_json = patch.ticket_json ? JSON.stringify(patch.ticket_json) : null;
    }
    if (patch.proof_json !== undefined) {
      updateData.proof_json = patch.proof_json ? JSON.stringify(patch.proof_json) : null;
    }
    if (patch.amounts_by_edge !== undefined) {
      updateData.amounts_by_edge = JSON.stringify(patch.amounts_by_edge);
    }
    if (patch.fx_quotes !== undefined) {
      updateData.fx_quotes = JSON.stringify(patch.fx_quotes);
    }
    if (patch.expires_at !== undefined) {
      updateData.expires_at = patch.expires_at;
    }
    const result = await this.db
      .updateTable('intercoop_holds')
      .set(updateData)
      .where('hold_id', '=', holdId)
      .execute();
    return affectedCount(result) > 0;
  }

  async transitionStatus(
    holdId: string,
    expectedStatus: IntercoopHoldStatus,
    nextStatus: IntercoopHoldStatus,
    patch?: Partial<Pick<IntercoopHoldItem, 'ticket_json' | 'proof_json'>>,
  ): Promise<boolean> {
    const updateData: Record<string, unknown> = {
      status: nextStatus,
      updated_at: new Date(),
    };
    if (patch?.ticket_json !== undefined) {
      updateData.ticket_json = patch.ticket_json ? JSON.stringify(patch.ticket_json) : null;
    }
    if (patch?.proof_json !== undefined) {
      updateData.proof_json = patch.proof_json ? JSON.stringify(patch.proof_json) : null;
    }

    const result = await this.db
      .updateTable('intercoop_holds')
      .set(updateData)
      .where('hold_id', '=', holdId)
      .where('status', '=', expectedStatus)
      .execute();
    return affectedCount(result) > 0;
  }

  async deleteById(
    holdId: string,
    expectedStatus: IntercoopHoldStatus = IntercoopHoldStatus.RESERVED,
  ): Promise<boolean> {
    const result = await this.db
      .deleteFrom('intercoop_holds')
      .where('hold_id', '=', holdId)
      .where('status', '=', expectedStatus)
      .execute();
    return affectedCount(result) > 0;
  }

  async findExpired(now = new Date(), limit = 100): Promise<IntercoopHoldItem[]> {
    const rows = await this.db
      .selectFrom('intercoop_holds')
      .selectAll()
      .where('status', '=', IntercoopHoldStatus.RESERVED)
      .where('expires_at', '<=', now)
      .orderBy('expires_at', 'asc')
      .limit(limit)
      .execute();
    return rows.map((row) => this.mapRow(row));
  }

  private mapRow(row: Record<string, unknown>): IntercoopHoldItem {
    return {
      hold_id: String(row.hold_id),
      role: row.role as IntercoopHoldRole,
      status: row.status as IntercoopHoldStatus,
      app: String(row.app),
      edge_key: row.edge_key != null ? String(row.edge_key) : null,
      resource_key: String(row.resource_key),
      qty: String(row.qty),
      route_nodes: parseJson<IntercoopNodeRef[]>(row.route_nodes),
      route_length: Number(row.route_length),
      amounts_by_edge: parseJson<HoldEdgeAmount[]>(row.amounts_by_edge),
      fx_quotes: parseJson<FxQuote[]>(row.fx_quotes),
      ticket_json: row.ticket_json != null ? parseJson<HoldTicket>(row.ticket_json) : null,
      proof_json: row.proof_json != null ? parseJson<Record<string, unknown>>(row.proof_json) : null,
      expires_at: toDate(row.expires_at as Date | string),
      created_at: toDate(row.created_at as Date | string),
      updated_at: toDate(row.updated_at as Date | string),
    };
  }
}

// ── 5. IntercoopLedgerEntryKyselyRepository ─────────────────────────────────

@Injectable()
export class IntercoopLedgerEntryKyselyRepository implements IntercoopLedgerEntryRepository {
  constructor(@Inject(KYSELY) private readonly db: Kysely<DB>) {}

  async insertIfNotExists(entry: Omit<IntercoopLedgerEntryItem, 'created_at'>): Promise<boolean> {
    const edgeKey = entry.edge_key.toLowerCase();
    const seq = String(entry.seq);
    const result = await this.db
      .insertInto('intercoop_ledger_entries')
      .values({
        edge_key: edgeKey,
        seq,
        direction: entry.direction,
        app: entry.app,
        amount: entry.amount,
        unit: entry.unit,
        op_ref: entry.op_ref.toLowerCase(),
        doc_hash: entry.doc_hash.toLowerCase(),
        ledger_chain_hash: entry.ledger_chain_hash.toLowerCase(),
        reconcile_period_id: entry.reconcile_period_id,
        block_num: entry.block_num,
        trx_id: entry.trx_id,
      })
      .onConflict((oc) => oc.columns(['edge_key', 'seq']).doNothing())
      .execute();
    const inserted = affectedCount(result) > 0;
    if (!inserted && (entry.block_num !== null || entry.trx_id !== null)) {
      await this.backfillChainMeta(edgeKey, seq, entry.block_num, entry.trx_id);
    }
    return inserted;
  }

  private async backfillChainMeta(
    edgeKey: string,
    seq: string,
    blockNum: number | null,
    trxId: string | null,
  ): Promise<void> {
    await this.db
      .updateTable('intercoop_ledger_entries')
      .set({
        block_num: sql`COALESCE(block_num, ${blockNum})`,
        trx_id: sql`COALESCE(trx_id, ${trxId})`,
      })
      .where('edge_key', '=', edgeKey)
      .where('seq', '=', seq)
      .where((eb) => eb.or([eb('block_num', 'is', null), eb('trx_id', 'is', null)]))
      .execute();
  }

  async findByEdge(edgeKey: string, periodId?: string | null): Promise<IntercoopLedgerEntryItem[]> {
    let query = this.db
      .selectFrom('intercoop_ledger_entries')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .orderBy('seq', 'asc');
    if (periodId !== undefined) {
      query = periodId === null
        ? query.where('reconcile_period_id', 'is', null)
        : query.where('reconcile_period_id', '=', periodId);
    }
    const rows = await query.execute();
    return rows.map((row) => this.mapRow(row));
  }

  async findPaginatedByEdge(
    filter: { edgeKey: string; periodId?: string | null; app?: string | null },
    options?: PaginationInputDTO,
  ): Promise<PaginationResult<IntercoopLedgerEntryItem>> {
    const page = Math.max(1, Number(options?.page ?? 1));
    const limit = Math.max(1, Math.min(Number(options?.limit ?? 20), 200));
    const sortDir = options?.sortOrder?.toLowerCase() === 'asc' ? 'asc' : 'desc';
    const edgeKey = filter.edgeKey.toLowerCase();

    let countQuery = this.db
      .selectFrom('intercoop_ledger_entries')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('edge_key', '=', edgeKey);
    let dataQuery = this.db
      .selectFrom('intercoop_ledger_entries')
      .selectAll()
      .where('edge_key', '=', edgeKey);

    if (filter.periodId !== undefined) {
      if (filter.periodId === null) {
        countQuery = countQuery.where('reconcile_period_id', 'is', null);
        dataQuery = dataQuery.where('reconcile_period_id', 'is', null);
      } else {
        countQuery = countQuery.where('reconcile_period_id', '=', filter.periodId);
        dataQuery = dataQuery.where('reconcile_period_id', '=', filter.periodId);
      }
    }
    if (filter.app) {
      countQuery = countQuery.where('app', '=', filter.app);
      dataQuery = dataQuery.where('app', '=', filter.app);
    }

    const [countRow, rows] = await Promise.all([
      countQuery.executeTakeFirst(),
      dataQuery
        .orderBy('seq', sortDir)
        .limit(limit)
        .offset((page - 1) * limit)
        .execute(),
    ]);

    const totalCount = Number(countRow?.cnt ?? 0);
    return {
      items: rows.map((row) => this.mapRow(row)),
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / limit)),
      currentPage: page,
    };
  }

  async findByEdgeAndSeq(edgeKey: string, seq: bigint): Promise<IntercoopLedgerEntryItem | null> {
    const row = await this.db
      .selectFrom('intercoop_ledger_entries')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('seq', '=', seq.toString())
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async findByEdgeAndOpRef(edgeKey: string, opRef: string): Promise<IntercoopLedgerEntryItem | null> {
    const row = await this.db
      .selectFrom('intercoop_ledger_entries')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('op_ref', '=', opRef.toLowerCase())
      .orderBy('seq', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async findLatestByEdge(edgeKey: string): Promise<IntercoopLedgerEntryItem | null> {
    const row = await this.db
      .selectFrom('intercoop_ledger_entries')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .orderBy('seq', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async assignPeriod(edgeKey: string, fromSeq: bigint, toSeq: bigint, periodId: string): Promise<number> {
    const result = await this.db
      .updateTable('intercoop_ledger_entries')
      .set({ reconcile_period_id: periodId })
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('seq', '>=', fromSeq.toString())
      .where('seq', '<=', toSeq.toString())
      .where('reconcile_period_id', 'is', null)
      .execute();
    return affectedCount(result);
  }

  private mapRow(row: Record<string, unknown>): IntercoopLedgerEntryItem {
    return {
      edge_key: String(row.edge_key),
      seq: String(row.seq),
      direction: row.direction as IntercoopObligationDirection,
      app: String(row.app),
      amount: String(row.amount),
      unit: String(row.unit),
      op_ref: String(row.op_ref),
      doc_hash: String(row.doc_hash),
      ledger_chain_hash: String(row.ledger_chain_hash),
      reconcile_period_id: row.reconcile_period_id != null ? String(row.reconcile_period_id) : null,
      block_num: row.block_num != null ? Number(row.block_num) : null,
      trx_id: row.trx_id != null ? String(row.trx_id) : null,
      created_at: toDate(row.created_at as Date | string),
    };
  }
}

// ── 6. IntercoopReconciliationKyselyRepository ──────────────────────────────

@Injectable()
export class IntercoopReconciliationKyselyRepository implements IntercoopReconciliationRepository {
  constructor(@Inject(KYSELY) private readonly db: Kysely<DB>) {}

  async findByEdgeAndPeriod(edgeKey: string, periodId: string): Promise<IntercoopReconciliationItem | null> {
    const row = await this.db
      .selectFrom('intercoop_reconciliations')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('period_id', '=', periodId)
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async findByEdge(edgeKey: string): Promise<IntercoopReconciliationItem[]> {
    const rows = await this.db
      .selectFrom('intercoop_reconciliations')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map((row) => this.mapRow(row));
  }

  async findPaginatedByEdge(
    filter: { edgeKey: string; status?: IntercoopReconciliationStatus | null },
    options?: PaginationInputDTO,
  ): Promise<PaginationResult<IntercoopReconciliationItem>> {
    const page = Math.max(1, Number(options?.page ?? 1));
    const limit = Math.max(1, Math.min(Number(options?.limit ?? 20), 200));
    const sortDir = options?.sortOrder?.toLowerCase() === 'asc' ? 'asc' : 'desc';
    const edgeKey = filter.edgeKey.toLowerCase();

    let countQuery = this.db
      .selectFrom('intercoop_reconciliations')
      .select((eb) => eb.fn.countAll<string>().as('cnt'))
      .where('edge_key', '=', edgeKey);
    let dataQuery = this.db
      .selectFrom('intercoop_reconciliations')
      .selectAll()
      .where('edge_key', '=', edgeKey);

    if (filter.status != null) {
      countQuery = countQuery.where('status', '=', filter.status);
      dataQuery = dataQuery.where('status', '=', filter.status);
    }

    const [countRow, rows] = await Promise.all([
      countQuery.executeTakeFirst(),
      dataQuery
        .orderBy('created_at', sortDir)
        .limit(limit)
        .offset((page - 1) * limit)
        .execute(),
    ]);

    const totalCount = Number(countRow?.cnt ?? 0);
    return {
      items: rows.map((row) => this.mapRow(row)),
      totalCount,
      totalPages: Math.max(1, Math.ceil(totalCount / limit)),
      currentPage: page,
    };
  }

  async findByEdgeAndStatus(
    edgeKey: string,
    status: IntercoopReconciliationStatus,
  ): Promise<IntercoopReconciliationItem[]> {
    const rows = await this.db
      .selectFrom('intercoop_reconciliations')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('status', '=', status)
      .orderBy('created_at', 'desc')
      .execute();
    return rows.map((row) => this.mapRow(row));
  }

  async findByActHash(edgeKey: string, actHash: string): Promise<IntercoopReconciliationItem | null> {
    const row = await this.db
      .selectFrom('intercoop_reconciliations')
      .selectAll()
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('reconcile_act_hash', '=', actHash.toLowerCase())
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async hasUnresolvedMismatch(edgeKey: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('intercoop_reconciliations')
      .select('id')
      .where('edge_key', '=', edgeKey.toLowerCase())
      .where('status', '=', IntercoopReconciliationStatus.MISMATCH)
      .limit(1)
      .executeTakeFirst();
    return Boolean(row);
  }

  async create(
    item: Omit<IntercoopReconciliationItem, 'id' | 'created_at' | 'updated_at'>,
  ): Promise<IntercoopReconciliationItem> {
    const now = new Date();
    const row = await this.db
      .insertInto('intercoop_reconciliations')
      .values({
        edge_key: item.edge_key.toLowerCase(),
        period_id: item.period_id,
        status: item.status,
        from_seq: String(item.from_seq),
        to_seq: String(item.to_seq),
        expected_ledger_hash: item.expected_ledger_hash.toLowerCase(),
        reconcile_act_hash: item.reconcile_act_hash ? item.reconcile_act_hash.toLowerCase() : null,
        outbound_total: item.outbound_total,
        inbound_total: item.inbound_total,
        net_amount: item.net_amount,
        unit: item.unit,
        settlement_reference: item.settlement_reference,
        settled_at: item.settled_at,
        created_at: now,
        updated_at: now,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return this.mapRow(row);
  }

  async upsertPeriod(
    item: Omit<IntercoopReconciliationItem, 'id' | 'created_at' | 'updated_at'>,
  ): Promise<IntercoopReconciliationItem> {
    const now = new Date();
    const row = await this.db
      .insertInto('intercoop_reconciliations')
      .values({
        edge_key: item.edge_key.toLowerCase(),
        period_id: item.period_id,
        status: item.status,
        from_seq: String(item.from_seq),
        to_seq: String(item.to_seq),
        expected_ledger_hash: item.expected_ledger_hash.toLowerCase(),
        reconcile_act_hash: item.reconcile_act_hash ? item.reconcile_act_hash.toLowerCase() : null,
        outbound_total: item.outbound_total,
        inbound_total: item.inbound_total,
        net_amount: item.net_amount,
        unit: item.unit,
        settlement_reference: item.settlement_reference,
        settled_at: item.settled_at,
        created_at: now,
        updated_at: now,
      })
      .onConflict((oc) =>
        oc.columns(['edge_key', 'period_id']).doUpdateSet({
          status: item.status,
          from_seq: String(item.from_seq),
          to_seq: String(item.to_seq),
          expected_ledger_hash: item.expected_ledger_hash.toLowerCase(),
          reconcile_act_hash: item.reconcile_act_hash ? item.reconcile_act_hash.toLowerCase() : null,
          outbound_total: item.outbound_total,
          inbound_total: item.inbound_total,
          net_amount: item.net_amount,
          unit: item.unit,
          settlement_reference: item.settlement_reference,
          settled_at: item.settled_at,
          updated_at: now,
        }),
      )
      .returningAll()
      .executeTakeFirstOrThrow();
    return this.mapRow(row);
  }

  async updateStatus(
    id: string,
    status: IntercoopReconciliationStatus,
    patch?: Partial<Pick<IntercoopReconciliationItem, 'reconcile_act_hash' | 'settlement_reference' | 'settled_at'>>,
  ): Promise<void> {
    const updateData: Record<string, unknown> = {
      status,
      updated_at: new Date(),
    };
    if (patch?.reconcile_act_hash !== undefined) {
      updateData.reconcile_act_hash = patch.reconcile_act_hash
        ? patch.reconcile_act_hash.toLowerCase()
        : null;
    }
    if (patch?.settlement_reference !== undefined) {
      updateData.settlement_reference = patch.settlement_reference;
    }
    if (patch?.settled_at !== undefined) {
      updateData.settled_at = patch.settled_at;
    }

    await this.db
      .updateTable('intercoop_reconciliations')
      .set(updateData)
      .where('id', '=', id)
      .execute();
  }

  private mapRow(row: Record<string, unknown>): IntercoopReconciliationItem {
    return {
      id: String(row.id),
      edge_key: String(row.edge_key),
      period_id: String(row.period_id),
      status: row.status as IntercoopReconciliationStatus,
      from_seq: String(row.from_seq),
      to_seq: String(row.to_seq),
      expected_ledger_hash: String(row.expected_ledger_hash),
      reconcile_act_hash: row.reconcile_act_hash != null ? String(row.reconcile_act_hash) : null,
      outbound_total: String(row.outbound_total),
      inbound_total: String(row.inbound_total),
      net_amount: String(row.net_amount),
      unit: String(row.unit),
      settlement_reference: row.settlement_reference != null ? String(row.settlement_reference) : null,
      settled_at: toDateOrNull(row.settled_at as Date | string | null),
      created_at: toDate(row.created_at as Date | string),
      updated_at: toDate(row.updated_at as Date | string),
    };
  }
}
