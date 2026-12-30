import { sql } from 'kysely';
import type { Database } from '~/infrastructure/database/kysely/kysely.tokens';

/**
 * Лёгкий батчевый кэш отображаемых имён субъектов (ФИО физлица / ИП или краткое
 * название организации) по `username` в рамках одного задания выгрузки.
 *
 * Исключает N+1 запросы и не загружает всю таблицу `factory_records` в память сразу.
 */
export class SubjectNameCache {
  private readonly names = new Map<string, string>();

  constructor(private readonly db: Database) {}

  get(username: string | null | undefined): string {
    if (!username) return '';
    return this.names.get(username) ?? '';
  }

  /** Догружает имена для ещё не кэшированных `username` одним батчевым запросом. */
  async preload(usernames: Iterable<string | null | undefined>): Promise<void> {
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const raw of usernames) {
      if (!raw) continue;
      if (this.names.has(raw) || seen.has(raw)) continue;
      seen.add(raw);
      missing.push(raw);
    }
    if (missing.length === 0) return;

    // Читаем последнюю неудалённую версию для каждого username из factory_records.
    const rows = await this.db
      .selectFrom('factory_records')
      .select([
        sql<string>`payload ->> 'username'`.as('username'),
        'collection',
        'payload',
      ])
      .where('deleted', '=', false)
      .where('collection', 'in', ['individuals', 'entrepreneurs', 'organizations'])
      .where(sql<boolean>`payload ->> 'username' = ANY(${missing}::text[])`)
      .orderBy(sql`COALESCE(block_num, 0)`, 'desc')
      .orderBy('id', 'desc')
      .execute();

    for (const row of rows) {
      const uname = row.username;
      if (!uname || this.names.has(uname)) continue;
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      const formatted = formatSubjectName(row.collection, payload);
      if (formatted) this.names.set(uname, formatted);
    }

    // Отмечаем ненайденные пустой строкой, чтобы не запрашивать их повторно.
    for (const uname of missing) {
      if (!this.names.has(uname)) this.names.set(uname, '');
    }
  }
}

export function formatSubjectName(collection: string, payload: Record<string, unknown>): string {
  if (collection === 'organizations') {
    return String(payload.short_name ?? payload.full_name ?? '').trim();
  }
  const parts = [payload.last_name, payload.first_name, payload.middle_name]
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter(Boolean);
  return parts.join(' ');
}
