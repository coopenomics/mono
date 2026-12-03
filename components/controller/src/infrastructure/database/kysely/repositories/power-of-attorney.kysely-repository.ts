import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { affectedCount } from '@coopenomics/extension-kit';
import type { InnerPowerOfAttorneyType } from '@coopenomics/innercoop';
import type { PowerOfAttorneyRow } from '~/domain/power-of-attorney/power-of-attorney';
import type {
  NewPowerOfAttorney,
  PowerOfAttorneyListFilter,
  PowerOfAttorneyRepository,
  PowerOfAttorneyResolution,
} from '~/domain/power-of-attorney/repositories/power-of-attorney.repository';
import { KYSELY, type Database } from '../kysely.tokens';

const TABLE = 'powers_of_attorney';

/**
 * Реестр доверенностей кооператива (перенесён из «Кооперативного участка»,
 * решение владельца 03.12.2026). Встречная подпись меняет только строки своих
 * типов: приложение не закроет доверенность, выданную другим приложением.
 */
@Injectable()
export class PowerOfAttorneyKyselyRepository implements PowerOfAttorneyRepository {
  constructor(@Inject(KYSELY) private readonly db: Database) {}

  async nextNumber(coopname: string): Promise<number> {
    const row = await this.db
      .selectFrom(TABLE)
      .select(sql<number>`coalesce(max(number), 0)`.as('max'))
      .where('coopname', '=', coopname)
      .executeTakeFirst();
    return Number(row?.max ?? 0) + 1;
  }

  async insertPending(row: NewPowerOfAttorney): Promise<void> {
    await this.db
      .insertInto(TABLE)
      .values({ ...row, document: JSON.stringify(row.document), status: 'pending' })
      .onConflict((oc) => oc.column('document_hash').doNothing())
      .execute();
  }

  async resolveByDocument(
    types: InnerPowerOfAttorneyType[],
    documentHash: string,
    status: PowerOfAttorneyResolution,
    countersigned: object | null,
    at: Date
  ): Promise<number> {
    if (types.length === 0) return 0;
    return affectedCount(
      await this.db
        .updateTable(TABLE)
        .set({ status, resolved_at: at, countersigned: countersigned ? JSON.stringify(countersigned) : null })
        .where(sql<boolean>`upper(document_hash) = upper(${documentHash})`)
        .where('type', 'in', types)
        .where('status', '=', 'pending')
        .execute()
    );
  }

  async resolveBySource(
    types: InnerPowerOfAttorneyType[],
    sourceHash: string,
    status: PowerOfAttorneyResolution,
    countersigned: object | null,
    at: Date
  ): Promise<number> {
    if (types.length === 0) return 0;
    return affectedCount(
      await this.db
        .updateTable(TABLE)
        .set({ status, resolved_at: at, countersigned: countersigned ? JSON.stringify(countersigned) : null })
        .where(sql<boolean>`upper(source_hash) = upper(${sourceHash})`)
        .where('type', 'in', types)
        .where('status', '=', 'pending')
        .execute()
    );
  }

  async list(filter: PowerOfAttorneyListFilter, limit: number, offset: number): Promise<{ rows: PowerOfAttorneyRow[]; total: number }> {
    let query = this.db.selectFrom(TABLE).where('coopname', '=', filter.coopname);
    if (filter.braname) query = query.where('braname', '=', filter.braname);
    if (filter.holder) query = query.where('holder', '=', filter.holder);
    if (filter.type) query = query.where('type', '=', filter.type);
    if (filter.types) {
      if (filter.types.length === 0) return { rows: [], total: 0 };
      query = query.where('type', 'in', filter.types);
    }
    const [rows, count] = await Promise.all([
      query.selectAll().orderBy('number', 'desc').limit(limit).offset(offset).execute(),
      query.select(sql<number>`count(*)`.as('n')).executeTakeFirst(),
    ]);
    return { rows: rows.map(toRow), total: Number(count?.n ?? 0) };
  }

  /** Выборка по индексу кооператива, одна строка на пару «участок — держатель — тип». */
  async latestActive(coopname: string): Promise<PowerOfAttorneyRow[]> {
    const rows = await this.db
      .selectFrom(TABLE)
      .selectAll()
      .distinctOn(['braname', 'holder', 'type'])
      .where('coopname', '=', coopname)
      .where('status', '=', 'active')
      .orderBy('braname')
      .orderBy('holder')
      .orderBy('type')
      .orderBy('valid_until', 'desc')
      .execute();
    return rows.map(toRow);
  }

  async hasPendingNewer(row: PowerOfAttorneyRow): Promise<boolean> {
    const found = await this.db
      .selectFrom(TABLE)
      .select('id')
      .where('coopname', '=', row.coopname)
      .where('braname', '=', row.braname)
      .where('holder', '=', row.holder)
      .where('type', '=', row.type)
      .where('status', '=', 'pending')
      .where('number', '>', row.number)
      .executeTakeFirst();
    return Boolean(found);
  }

  async markRenewalNotified(id: number, at: Date): Promise<void> {
    await this.db.updateTable(TABLE).set({ renewal_notified_at: at }).where('id', '=', id).execute();
  }
}

function parseJson(value: unknown): Record<string, unknown> | null {
  if (value == null) return null;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value as Record<string, unknown>;
}

/**
 * Дата из базы → YYYY-MM-DD. Драйвер pg отдаёт тип `date` полночью по
 * местному времени процесса — дату берём по местным полям, без сдвига в UTC.
 */
function isoDate(value: unknown): string {
  if (value instanceof Date) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  return String(value ?? '').slice(0, 10);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toRow(r: any): PowerOfAttorneyRow {
  return {
    id: Number(r.id),
    coopname: r.coopname,
    number: Number(r.number),
    type: r.type,
    registry_id: Number(r.registry_id),
    source: r.source,
    braname: r.braname,
    subject_title: r.subject_title ?? '',
    holder: r.holder,
    document_hash: r.document_hash,
    source_hash: r.source_hash ?? null,
    document: parseJson(r.document) ?? {},
    countersigned: parseJson(r.countersigned),
    protocol_number: r.protocol_number,
    protocol_date: r.protocol_date,
    issued_at: isoDate(r.issued_at),
    valid_until: isoDate(r.valid_until),
    status: r.status,
    signed_at: new Date(r.signed_at),
    resolved_at: r.resolved_at ? new Date(r.resolved_at) : null,
    renewal_notified_at: r.renewal_notified_at ? new Date(r.renewal_notified_at) : null,
  };
}
