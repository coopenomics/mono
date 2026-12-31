import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql, type Selectable } from 'kysely';
import {
  affectedCount,
  rawQuery,
  type PaginationInputDTO,
  type PaginationResult,
} from '@coopenomics/extension-kit';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import type { DataExportJobs } from '~/infrastructure/database/kysely/database.types';
import { ChainChangesService } from '~/infrastructure/blockchain/chain-changes.service';
import {
  DataExportChallengeMethod,
  DataExportJobStatus,
  DataExportSection,
  DataExportTableFormat,
} from '../enums/data-export.enums';

export interface DataExportJobSummaryData {
  totalRows: number;
  pdfCount: number;
  attachmentCount: number;
  warningCount: number;
  rowCounts?: Record<string, number>;
}

export interface DataExportJobRecord {
  id: string;
  coopname: string;
  createdByUsername: string;
  createdByUserId: string;
  sections: DataExportSection[];
  tableFormat: DataExportTableFormat;
  includeDocumentFiles: boolean;
  includeAttachments: boolean;
  dateFrom: Date | null;
  dateTo: Date | null;
  verificationMethod: DataExportChallengeMethod;
  status: DataExportJobStatus;
  progressPercent: number;
  progressMessage: string | null;
  fileName: string | null;
  fileRelPath: string | null;
  mimeType: string | null;
  sizeBytes: string | null;
  checksumSha256: string | null;
  summary: DataExportJobSummaryData | null;
  errorCode: string | null;
  errorMessage: string | null;
  downloadCount: number;
  lastDownloadedAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateDataExportJobInput {
  coopname: string;
  createdByUsername: string;
  createdByUserId: string;
  sections: DataExportSection[];
  tableFormat: DataExportTableFormat;
  includeDocumentFiles: boolean;
  includeAttachments: boolean;
  dateFrom: Date | null;
  dateTo: Date | null;
  verificationMethod: DataExportChallengeMethod;
}

const ACTIVE_STATUSES: DataExportJobStatus[] = [DataExportJobStatus.QUEUED, DataExportJobStatus.RUNNING];

function optionalDate(value: Date | string | null | undefined): Date | null {
  return value ? new Date(value) : null;
}

function optionalStr(value: string | null | undefined): string | null {
  return value ?? null;
}

function toRecord(row: Selectable<DataExportJobs>): DataExportJobRecord {
  return {
    id: row.id,
    coopname: row.coopname,
    createdByUsername: row.created_by_username,
    createdByUserId: row.created_by_user_id,
    sections: Array.isArray(row.sections) ? (row.sections as unknown as DataExportSection[]) : [],
    tableFormat: row.table_format as DataExportTableFormat,
    includeDocumentFiles: Boolean(row.include_document_files),
    includeAttachments: Boolean(row.include_attachments),
    dateFrom: optionalDate(row.date_from),
    dateTo: optionalDate(row.date_to),
    verificationMethod: row.verification_method as DataExportChallengeMethod,
    status: row.status as DataExportJobStatus,
    progressPercent: Number(row.progress_percent ?? 0),
    progressMessage: optionalStr(row.progress_message),
    fileName: optionalStr(row.file_name),
    fileRelPath: optionalStr(row.file_rel_path),
    mimeType: optionalStr(row.mime_type),
    sizeBytes: row.size_bytes != null ? String(row.size_bytes) : null,
    checksumSha256: optionalStr(row.checksum_sha256),
    summary: (row.summary as unknown as DataExportJobSummaryData | null) ?? null,
    errorCode: optionalStr(row.error_code),
    errorMessage: optionalStr(row.error_message),
    downloadCount: Number(row.download_count ?? 0),
    lastDownloadedAt: optionalDate(row.last_downloaded_at),
    startedAt: optionalDate(row.started_at),
    completedAt: optionalDate(row.completed_at),
    expiresAt: optionalDate(row.expires_at),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

/**
 * Хранилище фоновых заданий выгрузки данных (таблица `data_export_jobs`).
 *
 * После каждого изменения состояния публикует сигнал в `ChainChangesService`,
 * чтобы страница на Столе Председателя обновлялась без перезагрузки.
 */
@Injectable()
export class DataExportJobKyselyRepository {
  private readonly activeLocalLocks = new Set<string>();

  constructor(
    @Inject(KYSELY) private readonly db: Database,
    @Optional() @Inject(ChainChangesService) private readonly chainChanges?: ChainChangesService | null,
  ) {}

  private notify(jobId: string): void {
    void this.chainChanges?.publishLocal('data_export_jobs', jobId);
  }

  /**
   * Захватить PostgreSQL advisory lock для последовательной обработки очереди
   * выгрузок кооператива (безопасно при двух репликах во время деплоя).
   */
  async tryWithWorkerLock<T>(
    coopname: string,
    work: () => Promise<T>,
  ): Promise<{ acquired: true; result: T } | { acquired: false }> {
    const lockKey = `data_export:worker:${coopname}`;
    if (this.activeLocalLocks.has(lockKey)) {
      return { acquired: false };
    }
    this.activeLocalLocks.add(lockKey);
    try {
      return await this.db.connection().execute(async (conn) => {
        const rows = await rawQuery<{ locked: boolean }>(
          conn,
          'SELECT pg_try_advisory_lock(hashtext($1)) AS locked',
          [lockKey],
        );
        if (!rows[0]?.locked) {
          return { acquired: false as const };
        }
        try {
          const result = await work();
          return { acquired: true as const, result };
        } finally {
          await rawQuery(conn, 'SELECT pg_advisory_unlock(hashtext($1))', [lockKey]).catch(() => undefined);
        }
      });
    } finally {
      this.activeLocalLocks.delete(lockKey);
    }
  }

  async create(input: CreateDataExportJobInput): Promise<DataExportJobRecord> {
    const row = await this.db
      .insertInto('data_export_jobs')
      .values({
        coopname: input.coopname,
        created_by_username: input.createdByUsername,
        created_by_user_id: input.createdByUserId,
        sections: JSON.stringify(input.sections),
        table_format: input.tableFormat,
        include_document_files: input.includeDocumentFiles,
        include_attachments: input.includeAttachments,
        date_from: input.dateFrom,
        date_to: input.dateTo,
        verification_method: input.verificationMethod,
        status: DataExportJobStatus.QUEUED,
        progress_percent: 0,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    const record = toRecord(row);
    this.notify(record.id);
    return record;
  }

  async findById(id: string): Promise<DataExportJobRecord | null> {
    const row = await this.db.selectFrom('data_export_jobs').selectAll().where('id', '=', id).executeTakeFirst();
    return row ? toRecord(row) : null;
  }

  async countActiveByCoopname(coopname: string): Promise<number> {
    const row = await this.db
      .selectFrom('data_export_jobs')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('coopname', '=', coopname)
      .where('status', 'in', ACTIVE_STATUSES)
      .executeTakeFirstOrThrow();
    return Number(row.count);
  }

  async listByCoopname(
    coopname: string,
    options?: PaginationInputDTO,
  ): Promise<PaginationResult<DataExportJobRecord>> {
    const page = Math.max(1, options?.page ?? 1);
    const limit = Math.max(1, Math.min(100, options?.limit ?? 20));
    const offset = (page - 1) * limit;
    // enum-literal: направление сортировки SQL/PaginationInputDTO ('ASC' | 'DESC')
    const order = options?.sortOrder === 'ASC' ? 'asc' : 'desc';

    const [rows, totalRow] = await Promise.all([
      this.db
        .selectFrom('data_export_jobs')
        .selectAll()
        .where('coopname', '=', coopname)
        .orderBy('created_at', order)
        .offset(offset)
        .limit(limit)
        .execute(),
      this.db
        .selectFrom('data_export_jobs')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('coopname', '=', coopname)
        .executeTakeFirstOrThrow(),
    ]);

    const totalCount = Number(totalRow.count);
    return {
      items: rows.map(toRecord),
      totalCount,
      totalPages: Math.ceil(totalCount / limit) || 0,
      currentPage: page,
    };
  }

  async findNextQueued(coopname: string): Promise<DataExportJobRecord | null> {
    const row = await this.db
      .selectFrom('data_export_jobs')
      .selectAll()
      .where('coopname', '=', coopname)
      .where('status', '=', DataExportJobStatus.QUEUED)
      .orderBy('created_at', 'asc')
      .limit(1)
      .executeTakeFirst();
    return row ? toRecord(row) : null;
  }

  async markRunning(id: string, progressMessage: string): Promise<boolean> {
    const res = await this.db
      .updateTable('data_export_jobs')
      .set({
        status: DataExportJobStatus.RUNNING,
        progress_percent: 1,
        progress_message: progressMessage,
        started_at: sql`now()`,
        updated_at: sql`now()`,
      })
      .where('id', '=', id)
      .where('status', '=', DataExportJobStatus.QUEUED)
      .execute();
    const updated = affectedCount(res) > 0;
    if (updated) this.notify(id);
    return updated;
  }

  async updateProgress(id: string, progressPercent: number, progressMessage: string): Promise<void> {
    const clamped = Math.max(0, Math.min(99, Math.round(progressPercent)));
    await this.db
      .updateTable('data_export_jobs')
      .set({
        progress_percent: clamped,
        progress_message: progressMessage,
        updated_at: sql`now()`,
      })
      .where('id', '=', id)
      .where('status', '=', DataExportJobStatus.RUNNING)
      .execute();
    this.notify(id);
  }

  async markReady(
    id: string,
    params: {
      fileName: string;
      fileRelPath: string;
      mimeType: string;
      sizeBytes: number;
      checksumSha256: string;
      summary: DataExportJobSummaryData;
      expiresAt: Date;
    },
  ): Promise<void> {
    await this.db
      .updateTable('data_export_jobs')
      .set({
        status: DataExportJobStatus.READY,
        progress_percent: 100,
        progress_message: null,
        file_name: params.fileName,
        file_rel_path: params.fileRelPath,
        mime_type: params.mimeType,
        size_bytes: String(params.sizeBytes),
        checksum_sha256: params.checksumSha256,
        summary: JSON.stringify(params.summary),
        completed_at: sql`now()`,
        expires_at: params.expiresAt,
        updated_at: sql`now()`,
      })
      .where('id', '=', id)
      .where('status', '=', DataExportJobStatus.RUNNING)
      .execute();
    this.notify(id);
  }

  async markFailed(id: string, errorCode: string, errorMessage: string): Promise<void> {
    await this.db
      .updateTable('data_export_jobs')
      .set({
        status: DataExportJobStatus.FAILED,
        error_code: errorCode.slice(0, 64),
        error_message: errorMessage.slice(0, 1000),
        completed_at: sql`now()`,
        updated_at: sql`now()`,
      })
      .where('id', '=', id)
      .where('status', '=', DataExportJobStatus.RUNNING)
      .execute();
    this.notify(id);
  }

  async markExpired(id: string): Promise<void> {
    await this.db
      .updateTable('data_export_jobs')
      .set({
        status: DataExportJobStatus.EXPIRED,
        file_rel_path: null,
        updated_at: sql`now()`,
      })
      .where('id', '=', id)
      .where('status', '=', DataExportJobStatus.READY)
      .execute();
    this.notify(id);
  }

  async markDeleted(id: string): Promise<void> {
    await this.db
      .updateTable('data_export_jobs')
      .set({
        status: DataExportJobStatus.DELETED,
        file_rel_path: null,
        updated_at: sql`now()`,
      })
      .where('id', '=', id)
      .execute();
    this.notify(id);
  }

  async recordDownload(id: string): Promise<void> {
    await this.db
      .updateTable('data_export_jobs')
      .set({
        download_count: sql`download_count + 1`,
        last_downloaded_at: sql`now()`,
        updated_at: sql`now()`,
      })
      .where('id', '=', id)
      .execute();
    this.notify(id);
  }

  async findExpiredReady(now: Date): Promise<DataExportJobRecord[]> {
    const rows = await this.db
      .selectFrom('data_export_jobs')
      .selectAll()
      .where('status', '=', DataExportJobStatus.READY)
      .where('expires_at', '<=', now)
      .limit(100)
      .execute();
    return rows.map(toRecord);
  }

  async failStaleRunningJobs(coopname: string, message: string): Promise<number> {
    const rows = await this.db
      .updateTable('data_export_jobs')
      .set({
        status: DataExportJobStatus.FAILED,
        error_code: 'DATA_EXPORT_INTERRUPTED_BY_RESTART',
        error_message: message,
        completed_at: sql`now()`,
        updated_at: sql`now()`,
      })
      .where('coopname', '=', coopname)
      .where('status', '=', DataExportJobStatus.RUNNING)
      .returning(['id'])
      .execute();
    for (const row of rows) this.notify(row.id);
    return rows.length;
  }
}
