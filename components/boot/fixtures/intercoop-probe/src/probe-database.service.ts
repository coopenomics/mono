import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool } from 'pg';

export interface ProbeItemRow {
  item_key: string;
  origin_chain_id: string;
  origin_coop: string;
  title: string;
  category: string;
  price_amount: string;
  price_unit: string;
  available_qty: number;
  reserved_qty: number;
  is_local: boolean;
  published_at: string | null;
  received_at: string;
  updated_at: string;
}

export interface ProbeHoldRow {
  hold_id: string;
  item_key: string;
  qty: number;
  role: string;
  status: string;
  route_nodes: unknown[];
  route_length: number;
  proof: Record<string, unknown> | null;
  document_hash: string | null;
  soviet_robot_outcome: string | null;
  compensated_reason: string | null;
  reserve_duration_ms: number | null;
  created_at: string;
  updated_at: string;
}

export interface ProbeEventRow {
  id: number;
  kind: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface AtomicReserveOutcome {
  reserved: boolean;
  alreadyExists: boolean;
  availableAfter: number | null;
  durationMs: number;
}

/**
 * Изолированное хранилище PostgreSQL приложения `@coopenomics/intercoop-probe`.
 * Обеспечивает атомарное резервирование остатка (`UPDATE ... WHERE available_qty >= $1`)
 * с измерением длительности сериализации (`NFR2`, `NFR6`, `< 200 мс`).
 */
@Injectable()
export class ProbeDatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly pool: Pool;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is required for intercoop-probe');
    }
    this.pool = new Pool({ connectionString, max: 25 });
  }

  async onModuleInit(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS probe_items (
        item_key TEXT PRIMARY KEY,
        origin_chain_id TEXT NOT NULL,
        origin_coop TEXT NOT NULL,
        title TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        price_amount TEXT NOT NULL,
        price_unit TEXT NOT NULL DEFAULT 'RUB',
        available_qty INTEGER NOT NULL DEFAULT 0,
        reserved_qty INTEGER NOT NULL DEFAULT 0,
        is_local BOOLEAN NOT NULL DEFAULT FALSE,
        published_at TEXT NULL,
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS probe_holds (
        hold_id TEXT PRIMARY KEY,
        item_key TEXT NOT NULL,
        qty INTEGER NOT NULL,
        role TEXT NOT NULL,
        status TEXT NOT NULL,
        route_nodes JSONB NOT NULL DEFAULT '[]'::jsonb,
        route_length INTEGER NOT NULL DEFAULT 1,
        proof JSONB NULL,
        document_hash TEXT NULL,
        soviet_robot_outcome TEXT NULL,
        compensated_reason TEXT NULL,
        reserve_duration_ms DOUBLE PRECISION NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS probe_events (
        id BIGSERIAL PRIMARY KEY,
        kind TEXT NOT NULL,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS probe_filters (
        category TEXT PRIMARY KEY,
        blocked BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  async upsertItem(item: {
    item_key: string;
    origin_chain_id: string;
    origin_coop: string;
    title: string;
    category: string;
    price_amount: string;
    price_unit: string;
    available_qty: number;
    is_local: boolean;
    published_at?: string | null;
  }): Promise<ProbeItemRow> {
    const res = await this.pool.query<ProbeItemRow>(
      `INSERT INTO probe_items (
        item_key, origin_chain_id, origin_coop, title, category,
        price_amount, price_unit, available_qty, reserved_qty,
        is_local, published_at, received_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10, NOW(), NOW())
      ON CONFLICT (item_key) DO UPDATE SET
        title = EXCLUDED.title,
        category = EXCLUDED.category,
        price_amount = EXCLUDED.price_amount,
        price_unit = EXCLUDED.price_unit,
        available_qty = EXCLUDED.available_qty,
        published_at = COALESCE(EXCLUDED.published_at, probe_items.published_at),
        updated_at = NOW()
      RETURNING *`,
      [
        item.item_key,
        item.origin_chain_id.toLowerCase(),
        item.origin_coop.toLowerCase(),
        item.title,
        item.category,
        item.price_amount,
        item.price_unit.toUpperCase(),
        item.available_qty,
        item.is_local,
        item.published_at ?? null,
      ],
    );
    return res.rows[0];
  }

  async deleteItem(itemKey: string): Promise<void> {
    await this.pool.query('DELETE FROM probe_items WHERE item_key = $1', [itemKey]);
  }

  async listItems(applyFilter = false): Promise<ProbeItemRow[]> {
    if (!applyFilter) {
      const res = await this.pool.query<ProbeItemRow>('SELECT * FROM probe_items ORDER BY item_key ASC');
      return res.rows;
    }
    const res = await this.pool.query<ProbeItemRow>(
      `SELECT i.*
       FROM probe_items i
       LEFT JOIN probe_filters f ON f.category = i.category AND f.blocked = TRUE
       WHERE f.category IS NULL
       ORDER BY i.item_key ASC`,
    );
    return res.rows;
  }

  async setBlockedCategories(categories: string[]): Promise<string[]> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM probe_filters');
      for (const raw of categories) {
        const clean = raw.trim().toLowerCase();
        if (!clean) continue;
        await client.query(
          `INSERT INTO probe_filters (category, blocked, updated_at)
           VALUES ($1, TRUE, NOW())
           ON CONFLICT (category) DO UPDATE SET blocked = TRUE, updated_at = NOW()`,
          [clean],
        );
      }
      await client.query('COMMIT');
      return this.getBlockedCategories();
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getBlockedCategories(): Promise<string[]> {
    const res = await this.pool.query<{ category: string }>(
      'SELECT category FROM probe_filters WHERE blocked = TRUE ORDER BY category ASC',
    );
    return res.rows.map((r) => r.category);
  }

  /**
   * Атомарный `UPDATE` остатка в БД приложения на `onRoute('reserve')` (`< 200 мс`, NFR2, NFR6).
   * Идемпотентен по `hold_id`: повторный вызов того же `hold_id` не списывает остаток дважды.
   */
  async atomicReserve(input: {
    hold_id: string;
    item_key: string;
    qty: number;
    route_nodes: unknown[];
    route_length: number;
  }): Promise<AtomicReserveOutcome> {
    const started = performance.now();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query<ProbeHoldRow>(
        'SELECT * FROM probe_holds WHERE hold_id = $1 FOR UPDATE',
        [input.hold_id],
      );
      if (
        existing.rows.length > 0
        && (existing.rows[0].status === 'reserved' || existing.rows[0].status === 'committed')
      ) {
        // Повторный Reserve на тот же hold_id идемпотентен и никогда не списывает остаток дважды;
        // зафиксированный резерв нельзя вернуть в reserved.
        await client.query('COMMIT');
        return {
          reserved: true,
          alreadyExists: true,
          availableAfter: null,
          durationMs: performance.now() - started,
        };
      }

      const updated = await client.query<{ available_qty: number }>(
        `UPDATE probe_items
         SET available_qty = available_qty - $1,
             reserved_qty = reserved_qty + $1,
             updated_at = NOW()
         WHERE item_key = $2 AND available_qty >= $1
         RETURNING available_qty`,
        [input.qty, input.item_key],
      );
      if (updated.rows.length === 0) {
        await client.query('ROLLBACK');
        return {
          reserved: false,
          alreadyExists: false,
          availableAfter: null,
          durationMs: performance.now() - started,
        };
      }

      const durationMs = performance.now() - started;
      await client.query(
        `INSERT INTO probe_holds (
          hold_id, item_key, qty, role, status, route_nodes, route_length, reserve_duration_ms
        ) VALUES ($1, $2, $3, 'target', 'reserved', $4::jsonb, $5, $6)
        ON CONFLICT (hold_id) DO UPDATE SET
          status = 'reserved',
          reserve_duration_ms = EXCLUDED.reserve_duration_ms,
          updated_at = NOW()`,
        [
          input.hold_id,
          input.item_key,
          input.qty,
          JSON.stringify(input.route_nodes),
          input.route_length,
          durationMs,
        ],
      );
      await client.query('COMMIT');
      return {
        reserved: true,
        alreadyExists: false,
        availableAfter: updated.rows[0].available_qty,
        durationMs,
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async commitTargetHold(input: {
    hold_id: string;
    proof: Record<string, unknown>;
    document_hash?: string;
  }): Promise<ProbeHoldRow | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const holdRes = await client.query<ProbeHoldRow>(
        'SELECT * FROM probe_holds WHERE hold_id = $1 FOR UPDATE',
        [input.hold_id],
      );
      const hold = holdRes.rows[0];
      if (!hold) {
        await client.query('ROLLBACK');
        return null;
      }
      if (hold.status === 'committed') {
        await client.query('COMMIT');
        return hold;
      }
      if (hold.status !== 'reserved') {
        await client.query('ROLLBACK');
        return null;
      }

      await client.query(
        `UPDATE probe_items
         SET reserved_qty = GREATEST(0, reserved_qty - $1),
             updated_at = NOW()
         WHERE item_key = $2`,
        [hold.qty, hold.item_key],
      );
      const updated = await client.query<ProbeHoldRow>(
        `UPDATE probe_holds
         SET status = 'committed',
             proof = $2::jsonb,
             document_hash = COALESCE($3, document_hash),
             updated_at = NOW()
         WHERE hold_id = $1
         RETURNING *`,
        [input.hold_id, JSON.stringify(input.proof), input.document_hash ?? null],
      );
      await client.query('COMMIT');
      return updated.rows[0] ?? null;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async recordTransitCommit(input: {
    hold_id: string;
    route_nodes: unknown[];
    route_length: number;
    proof: Record<string, unknown>;
    document_hash?: string;
    soviet_robot_outcome: string;
  }): Promise<ProbeHoldRow> {
    const res = await this.pool.query<ProbeHoldRow>(
      `INSERT INTO probe_holds (
        hold_id, item_key, qty, role, status, route_nodes, route_length,
        proof, document_hash, soviet_robot_outcome
      ) VALUES ($1, 'transit', 0, 'transit', 'committed', $2::jsonb, $3, $4::jsonb, $5, $6)
      ON CONFLICT (hold_id) DO UPDATE SET
        status = 'committed',
        proof = EXCLUDED.proof,
        document_hash = COALESCE(EXCLUDED.document_hash, probe_holds.document_hash),
        soviet_robot_outcome = EXCLUDED.soviet_robot_outcome,
        updated_at = NOW()
      RETURNING *`,
      [
        input.hold_id,
        JSON.stringify(input.route_nodes),
        input.route_length,
        JSON.stringify(input.proof),
        input.document_hash ?? null,
        input.soviet_robot_outcome,
      ],
    );
    return res.rows[0];
  }

  async releaseHold(holdId: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const holdRes = await client.query<ProbeHoldRow>(
        'SELECT * FROM probe_holds WHERE hold_id = $1 FOR UPDATE',
        [holdId],
      );
      const hold = holdRes.rows[0];
      if (!hold || hold.status !== 'reserved') {
        await client.query('COMMIT');
        return false;
      }

      if (hold.role === 'target') {
        await client.query(
          `UPDATE probe_items
           SET available_qty = available_qty + $1,
               reserved_qty = GREATEST(0, reserved_qty - $1),
               updated_at = NOW()
           WHERE item_key = $2`,
          [hold.qty, hold.item_key],
        );
      }
      await client.query(
        `UPDATE probe_holds
         SET status = 'released', updated_at = NOW()
         WHERE hold_id = $1`,
        [holdId],
      );
      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async compensateHold(holdId: string, reasonCode: string, message: string): Promise<void> {
    const reason = `${reasonCode}: ${message}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const holdRes = await client.query<ProbeHoldRow>(
        'SELECT * FROM probe_holds WHERE hold_id = $1 FOR UPDATE',
        [holdId],
      );
      const hold = holdRes.rows[0];
      if (!hold) {
        await client.query(
          `INSERT INTO probe_holds (
            hold_id, item_key, qty, role, status, route_nodes, route_length, compensated_reason
          ) VALUES ($1, 'compensated', 0, 'initiator', 'compensated', '[]'::jsonb, 1, $2)`,
          [holdId, reason],
        );
      } else if (hold.status !== 'committed') {
        // Если приложение держало ещё не освобождённый цель-резерв, компенсация возвращает остаток так же,
        // как release; released/compensated идемпотентно не трогают остаток повторно.
        if (hold.status === 'reserved' && hold.role === 'target') {
          await client.query(
            `UPDATE probe_items
             SET available_qty = available_qty + $1,
                 reserved_qty = GREATEST(0, reserved_qty - $1),
                 updated_at = NOW()
             WHERE item_key = $2`,
            [hold.qty, hold.item_key],
          );
        }
        await client.query(
          `UPDATE probe_holds
           SET status = 'compensated', compensated_reason = $2, updated_at = NOW()
           WHERE hold_id = $1`,
          [holdId, reason],
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async listHolds(): Promise<ProbeHoldRow[]> {
    const res = await this.pool.query<ProbeHoldRow>(
      'SELECT * FROM probe_holds ORDER BY created_at DESC LIMIT 200',
    );
    return res.rows;
  }

  async recordEvent(kind: string, payload: Record<string, unknown>): Promise<void> {
    await this.pool.query(
      'INSERT INTO probe_events (kind, payload) VALUES ($1, $2::jsonb)',
      [kind, JSON.stringify(payload)],
    );
  }

  async listEvents(kind?: string): Promise<ProbeEventRow[]> {
    if (kind) {
      const res = await this.pool.query<ProbeEventRow>(
        'SELECT id::int AS id, kind, payload, created_at FROM probe_events WHERE kind = $1 ORDER BY id ASC LIMIT 500',
        [kind],
      );
      return res.rows;
    }
    const res = await this.pool.query<ProbeEventRow>(
      'SELECT id::int AS id, kind, payload, created_at FROM probe_events ORDER BY id ASC LIMIT 500',
    );
    return res.rows;
  }
}
