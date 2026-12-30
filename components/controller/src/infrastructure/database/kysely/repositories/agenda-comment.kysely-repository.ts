import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { PaginationUtils, sortDirection } from '@coopenomics/extension-kit';
import type {
  PaginationInputDomainInterface,
  PaginationResultDomainInterface,
} from '~/domain/common/interfaces/pagination.interface';
import type {
  AgendaCommentCounts,
  AgendaCommentCreateData,
  AgendaCommentDomainInterface,
  AgendaCommentReadRecord,
} from '~/domain/agenda/interfaces/agenda-comment-domain.interface';
import type { AgendaCommentRepository } from '~/domain/agenda/repositories/agenda-comment.repository';
import { KYSELY, type Database } from '../kysely.tokens';

interface RawAgendaCommentRow {
  id: string;
  coopname: string;
  decision_id: string;
  author_username: string;
  body: string;
  mentions: unknown;
  created_at: Date | string;
  edited_at: Date | string | null;
  deleted_at: Date | string | null;
  notified_at: Date | string | null;
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function toNullableDate(value: Date | string | null | undefined): Date | null {
  if (value == null) return null;
  return toDate(value);
}

function parseMentions(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === 'string');
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapRow(row: RawAgendaCommentRow): AgendaCommentDomainInterface {
  return {
    id: String(row.id),
    coopname: row.coopname,
    decision_id: Number(row.decision_id),
    author_username: row.author_username,
    body: row.body,
    mentions: parseMentions(row.mentions),
    created_at: toDate(row.created_at),
    edited_at: toNullableDate(row.edited_at),
    deleted_at: toNullableDate(row.deleted_at),
    notified_at: toNullableDate(row.notified_at),
  };
}

@Injectable()
export class AgendaCommentKyselyRepository implements AgendaCommentRepository {
  constructor(@Inject(KYSELY) private readonly db: Database) {}

  async create(data: AgendaCommentCreateData): Promise<AgendaCommentDomainInterface> {
    const row = await this.db
      .insertInto('agenda_comments')
      .values({
        coopname: data.coopname,
        decision_id: String(data.decision_id),
        author_username: data.author_username,
        body: data.body,
        mentions: JSON.stringify(data.mentions),
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    return mapRow(row);
  }

  async findById(coopname: string, id: string): Promise<AgendaCommentDomainInterface | null> {
    const row = await this.db
      .selectFrom('agenda_comments')
      .selectAll()
      .where('coopname', '=', coopname)
      .where('id', '=', String(id))
      .where('deleted_at', 'is', null)
      .executeTakeFirst();

    return row ? mapRow(row) : null;
  }

  async findByDecisionPaginated(
    coopname: string,
    decisionId: number,
    options?: PaginationInputDomainInterface
  ): Promise<PaginationResultDomainInterface<AgendaCommentDomainInterface>> {
    const validated = PaginationUtils.validatePaginationOptions(options ?? { page: 1, limit: 50, sortOrder: 'ASC' });
    const orderDirection = sortDirection(validated.sortOrder);
    const { limit, offset } = PaginationUtils.getSqlPaginationParams(validated);

    const [countRow, rows] = await Promise.all([
      this.db
        .selectFrom('agenda_comments')
        .select(sql<string>`count(*)`.as('total'))
        .where('coopname', '=', coopname)
        .where('decision_id', '=', String(decisionId))
        .where('deleted_at', 'is', null)
        .executeTakeFirst(),
      this.db
        .selectFrom('agenda_comments')
        .selectAll()
        .where('coopname', '=', coopname)
        .where('decision_id', '=', String(decisionId))
        .where('deleted_at', 'is', null)
        .orderBy('created_at', orderDirection)
        .orderBy('id', orderDirection)
        .limit(limit)
        .offset(offset)
        .execute(),
    ]);

    const totalCount = Number(countRow?.total ?? 0);
    return PaginationUtils.createPaginationResult(rows.map(mapRow), totalCount, validated);
  }

  async updateBody(
    coopname: string,
    id: string,
    body: string,
    mentions: string[]
  ): Promise<AgendaCommentDomainInterface | null> {
    const row = await this.db
      .updateTable('agenda_comments')
      .set({
        body,
        mentions: JSON.stringify(mentions),
        edited_at: sql`now()`,
      })
      .where('coopname', '=', coopname)
      .where('id', '=', String(id))
      .where('deleted_at', 'is', null)
      .returningAll()
      .executeTakeFirst();

    return row ? mapRow(row) : null;
  }

  async softDelete(coopname: string, id: string): Promise<boolean> {
    const row = await this.db
      .updateTable('agenda_comments')
      .set({ deleted_at: sql`now()` })
      .where('coopname', '=', coopname)
      .where('id', '=', String(id))
      .where('deleted_at', 'is', null)
      .returning('id')
      .executeTakeFirst();

    return Boolean(row);
  }

  async markRead(coopname: string, decisionId: number, username: string, readAt?: Date): Promise<void> {
    const timestamp = readAt ?? new Date();
    await this.db
      .insertInto('agenda_comment_reads')
      .values({
        coopname,
        decision_id: String(decisionId),
        username,
        last_read_at: timestamp,
      })
      .onConflict((oc) =>
        oc.columns(['coopname', 'decision_id', 'username']).doUpdateSet({
          last_read_at: sql`GREATEST(agenda_comment_reads.last_read_at, ${timestamp})`,
        })
      )
      .execute();
  }

  async getCountsByDecisionIds(
    coopname: string,
    decisionIds: number[],
    viewerUsername: string
  ): Promise<Map<number, AgendaCommentCounts>> {
    const result = new Map<number, AgendaCommentCounts>();
    const uniqueIds = [...new Set(decisionIds.filter((id) => Number.isInteger(id) && id > 0))];
    if (uniqueIds.length === 0) return result;

    const idLiterals = sql.join(
      uniqueIds.map((id) => sql`${String(id)}::bigint`),
      sql`, `
    );

    const rows = await sql<{
      decision_id: string;
      comments_count: string;
      unread_comments_count: string;
    }>`
      SELECT
        c.decision_id::text AS decision_id,
        COUNT(*)::text AS comments_count,
        COUNT(*) FILTER (
          WHERE c.author_username <> ${viewerUsername}
            AND (r.last_read_at IS NULL OR c.created_at > r.last_read_at)
        )::text AS unread_comments_count
      FROM agenda_comments c
      LEFT JOIN agenda_comment_reads r
        ON r.coopname = c.coopname
       AND r.decision_id = c.decision_id
       AND r.username = ${viewerUsername}
      WHERE c.coopname = ${coopname}
        AND c.decision_id IN (${idLiterals})
        AND c.deleted_at IS NULL
      GROUP BY c.decision_id
    `.execute(this.db);

    for (const row of rows.rows) {
      const decisionId = Number(row.decision_id);
      result.set(decisionId, {
        decision_id: decisionId,
        comments_count: Number(row.comments_count),
        unread_comments_count: Number(row.unread_comments_count),
      });
    }

    return result;
  }

  async claimUnnotifiedComments(coopname: string): Promise<AgendaCommentDomainInterface[]> {
    const rows = await this.db
      .updateTable('agenda_comments')
      .set({ notified_at: sql`now()` })
      .where('coopname', '=', coopname)
      .where('notified_at', 'is', null)
      .where('deleted_at', 'is', null)
      .returningAll()
      .execute();

    return rows.map(mapRow).sort((a, b) => {
      const timeDiff = a.created_at.getTime() - b.created_at.getTime();
      if (timeDiff !== 0) return timeDiff;
      const aId = BigInt(a.id);
      const bId = BigInt(b.id);
      return aId < bId ? -1 : aId > bId ? 1 : 0;
    });
  }

  async getReadsByDecisionIds(coopname: string, decisionIds: number[]): Promise<AgendaCommentReadRecord[]> {
    const uniqueIds = [...new Set(decisionIds.filter((id) => Number.isInteger(id) && id > 0))];
    if (uniqueIds.length === 0) return [];

    const rows = await this.db
      .selectFrom('agenda_comment_reads')
      .selectAll()
      .where('coopname', '=', coopname)
      .where('decision_id', 'in', uniqueIds.map(String))
      .execute();

    return rows.map((row) => ({
      coopname: row.coopname,
      decision_id: Number(row.decision_id),
      username: row.username,
      last_read_at: toDate(row.last_read_at),
    }));
  }
}
