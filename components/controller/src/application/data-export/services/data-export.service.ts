import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DomainError, type PaginationInputDTO, type PaginationResult } from '@coopenomics/extension-kit';
import config from '~/config/config';
import { REDIS_PORT, type RedisPort } from '~/domain/common/ports/redis.port';
import { SecurityEventKind } from '~/domain/auth-v2/security-events/security-event.types';
import { AuditService } from '~/application/auth-v2/audit/audit.service';
import { SecurityEventNotificationService } from '~/application/auth-v2/security-events/security-event-notification.service';
import {
  DataExportJobStatus,
  DataExportSection,
} from '../enums/data-export.enums';
import type {
  ConfirmDataExportInputDTO,
  DataExportChallengeDTO,
  DataExportConfigDTO,
  DataExportDownloadTokenDTO,
  DataExportJobDTO,
  RequestDataExportChallengeInputDTO,
} from '../dto/data-export.dto';
import {
  DataExportJobKyselyRepository,
  type DataExportJobRecord,
} from '../repositories/data-export-job.kysely-repository';
import { DataExportChallengeService } from './data-export-challenge.service';
import { DataExportArtifactStoreService } from './data-export-artifact-store.service';
import { DATA_EXPORT_JOB_QUEUED_EVENT } from './data-export-worker.service';

const DOWNLOAD_TOKEN_KEY_PREFIX = 'data_export:dl:';

export interface DataExportDownloadPayload {
  jobId: string;
  username: string;
  userId: string;
  coopname: string;
}

export interface DataExportActor {
  id: string;
  username: string;
  ip: string | null;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function toJobDTO(record: DataExportJobRecord): DataExportJobDTO {
  return {
    id: record.id,
    createdByUsername: record.createdByUsername,
    sections: record.sections,
    tableFormat: record.tableFormat,
    includeDocumentFiles: record.includeDocumentFiles,
    includeAttachments: record.includeAttachments,
    dateFrom: record.dateFrom,
    dateTo: record.dateTo,
    verificationMethod: record.verificationMethod,
    status: record.status,
    progressPercent: record.progressPercent,
    progressMessage: record.progressMessage,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes,
    checksumSha256: record.checksumSha256,
    summary: record.summary
      ? {
          totalRows: record.summary.totalRows,
          pdfCount: record.summary.pdfCount,
          attachmentCount: record.summary.attachmentCount,
          warningCount: record.summary.warningCount,
        }
      : null,
    errorCode: record.errorCode,
    errorMessage: record.errorMessage,
    downloadCount: record.downloadCount,
    lastDownloadedAt: record.lastDownloadedAt,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
  };
}

/**
 * Прикладной сервис выгрузки реестров и подписанных документов кооператива.
 */
@Injectable()
export class DataExportService {
  private readonly logger = new Logger(DataExportService.name);

  constructor(
    private readonly jobsRepo: DataExportJobKyselyRepository,
    private readonly challengeService: DataExportChallengeService,
    private readonly artifactStore: DataExportArtifactStoreService,
    @Inject(REDIS_PORT) private readonly redis: RedisPort,
    private readonly eventEmitter: EventEmitter2,
    private readonly audit: AuditService,
    private readonly securityEvents: SecurityEventNotificationService,
  ) {}

  async getConfig(userId: string): Promise<DataExportConfigDTO> {
    const availability = await this.challengeService.resolveAvailability(userId);
    const attachmentsAvailable = Boolean(config.file_storage.endpoint?.trim());
    return {
      verificationAvailable: availability.available,
      verificationMethod: availability.method,
      maskedEmail: availability.maskedEmail,
      attachmentsAvailable,
      fileTtlSeconds: config.data_export.file_ttl_seconds,
      downloadTokenTtlSeconds: config.data_export.download_token_ttl_seconds,
      availableSections: Object.values(DataExportSection),
    };
  }

  async listJobs(options?: PaginationInputDTO): Promise<PaginationResult<DataExportJobDTO>> {
    const result = await this.jobsRepo.listByCoopname(config.coopname, options);
    return {
      ...result,
      items: result.items.map(toJobDTO),
    };
  }

  async requestChallenge(
    actor: DataExportActor,
    input: RequestDataExportChallengeInputDTO,
  ): Promise<DataExportChallengeDTO> {
    const activeCount = await this.jobsRepo.countActiveByCoopname(config.coopname);
    if (activeCount >= config.data_export.max_active_jobs) {
      throw DomainError.tooManyRequests('DATA_EXPORT_TOO_MANY_ACTIVE_JOBS');
    }
    return this.challengeService.createChallenge(actor.id, actor.username, input);
  }

  async resendChallengeCode(actor: DataExportActor, challengeToken: string): Promise<DataExportChallengeDTO> {
    return this.challengeService.resendEmailCode(actor.id, challengeToken);
  }

  async confirmExport(actor: DataExportActor, input: ConfirmDataExportInputDTO): Promise<DataExportJobDTO> {
    const activeCount = await this.jobsRepo.countActiveByCoopname(config.coopname);
    if (activeCount >= config.data_export.max_active_jobs) {
      throw DomainError.tooManyRequests('DATA_EXPORT_TOO_MANY_ACTIVE_JOBS');
    }

    const state = await this.challengeService.verifyAndConsume(
      actor.id,
      input.challengeToken,
      input.verificationCode,
    );

    const job = await this.jobsRepo.create({
      coopname: state.coopname,
      createdByUsername: state.username,
      createdByUserId: state.userId,
      sections: state.sections,
      tableFormat: state.tableFormat,
      includeDocumentFiles: state.includeDocumentFiles,
      includeAttachments: state.includeAttachments,
      dateFrom: state.dateFrom ? new Date(state.dateFrom) : null,
      dateTo: state.dateTo ? new Date(state.dateTo) : null,
      verificationMethod: state.method,
    });

    await this.safeAudit({
      event: 'data_export.requested',
      subjectId: actor.id,
      actor: actor.username,
      result: 'success',
      context: {
        jobId: job.id,
        sections: job.sections,
        tableFormat: job.tableFormat,
        includeDocumentFiles: job.includeDocumentFiles,
        includeAttachments: job.includeAttachments,
        verificationMethod: job.verificationMethod,
      },
      ip: actor.ip,
    });

    await this.securityEvents.notify({
      subjectId: actor.id,
      kind: SecurityEventKind.DataExportRequested,
      ip: actor.ip,
    });

    this.eventEmitter.emit(DATA_EXPORT_JOB_QUEUED_EVENT, { jobId: job.id });
    return toJobDTO(job);
  }

  /**
   * Выпустить короткоживущую одноразовую ссылку для скачивания готового архива.
   *
   * Право скачивать даётся только председателю-инициатору задания (`createdByUsername`).
   */
  async issueDownloadToken(actor: DataExportActor, jobId: string): Promise<DataExportDownloadTokenDTO> {
    const job = await this.jobsRepo.findById(jobId);
    if (!job || job.coopname !== config.coopname) {
      throw DomainError.notFound('DATA_EXPORT_JOB_NOT_FOUND');
    }
    if (job.createdByUsername !== actor.username) {
      throw DomainError.forbidden('DATA_EXPORT_JOB_FORBIDDEN');
    }
    if (job.status !== DataExportJobStatus.READY) {
      throw DomainError.badRequest('DATA_EXPORT_JOB_NOT_READY');
    }
    if (job.expiresAt && job.expiresAt.getTime() <= Date.now()) {
      await this.artifactStore.deleteIfExists(job.fileRelPath);
      await this.jobsRepo.markExpired(job.id);
      throw DomainError.badRequest('DATA_EXPORT_JOB_EXPIRED');
    }
    if (!(await this.artifactStore.exists(job.fileRelPath))) {
      throw DomainError.notFound('DATA_EXPORT_ARTIFACT_MISSING');
    }

    const token = randomBytes(32).toString('hex');
    const ttl = config.data_export.download_token_ttl_seconds;
    const payload: DataExportDownloadPayload = {
      jobId: job.id,
      username: actor.username,
      userId: actor.id,
      coopname: job.coopname,
    };

    const stored = await this.redis.setSingleUse(
      `${DOWNLOAD_TOKEN_KEY_PREFIX}${sha256Hex(token)}`,
      JSON.stringify(payload),
      ttl,
    );
    if (!stored) {
      throw DomainError.internal('COMMON_INTERNAL');
    }

    const downloadPath = `/v1/data-export/download/${token}`;
    const base = config.backend_url.replace(/\/+$/, '');
    return {
      downloadPath,
      downloadUrl: `${base}${downloadPath}`,
      expiresSeconds: ttl,
    };
  }

  private async resolveReadyDownloadJob(payload: DataExportDownloadPayload): Promise<{ job: DataExportJobRecord; fileRelPath: string }> {
    const job = await this.jobsRepo.findById(payload.jobId);
    if (!job || job.coopname !== payload.coopname || job.status !== DataExportJobStatus.READY) {
      throw DomainError.badRequest('DATA_EXPORT_DOWNLOAD_TOKEN_INVALID');
    }
    if (job.expiresAt && job.expiresAt.getTime() <= Date.now()) {
      await this.artifactStore.deleteIfExists(job.fileRelPath);
      await this.jobsRepo.markExpired(job.id);
      throw DomainError.badRequest('DATA_EXPORT_JOB_EXPIRED');
    }
    if (!job.fileRelPath || !(await this.artifactStore.exists(job.fileRelPath))) {
      throw DomainError.notFound('DATA_EXPORT_ARTIFACT_MISSING');
    }
    return { job, fileRelPath: job.fileRelPath };
  }

  /** Атомарно погасить одноразовый токен скачивания и проверить готовность файла. */
  async consumeDownloadToken(
    rawToken: string,
    ip: string | null,
  ): Promise<{ job: DataExportJobRecord; fileRelPath: string; fileName: string; mimeType: string; sizeBytes: number }> {
    if (!rawToken || !/^[a-f0-9]{64}$/.test(rawToken)) {
      throw DomainError.badRequest('DATA_EXPORT_DOWNLOAD_TOKEN_INVALID');
    }
    const raw = await this.redis.consumeSingleUse(`${DOWNLOAD_TOKEN_KEY_PREFIX}${sha256Hex(rawToken)}`);
    if (!raw) {
      throw DomainError.badRequest('DATA_EXPORT_DOWNLOAD_TOKEN_INVALID');
    }

    const payload = JSON.parse(raw) as DataExportDownloadPayload;
    const { job, fileRelPath } = await this.resolveReadyDownloadJob(payload);
    const sizeBytes = await this.artifactStore.fileSize(fileRelPath);
    await this.jobsRepo.recordDownload(job.id);
    await this.safeAudit({
      event: 'data_export.downloaded',
      subjectId: payload.userId,
      actor: payload.username,
      result: 'success',
      context: { jobId: job.id, fileName: job.fileName, sizeBytes },
      ip,
    });

    return {
      job,
      fileRelPath,
      fileName: job.fileName ?? `${job.coopname}-export.zip`,
      mimeType: job.mimeType ?? 'application/zip',
      sizeBytes,
    };
  }

  /** Вручную удалить готовый файл архива с диска, не дожидаясь истечения 24 часов. */
  async deleteJobArtifact(actor: DataExportActor, jobId: string): Promise<DataExportJobDTO> {
    const job = await this.jobsRepo.findById(jobId);
    if (!job || job.coopname !== config.coopname) {
      throw DomainError.notFound('DATA_EXPORT_JOB_NOT_FOUND');
    }
    if (job.createdByUsername !== actor.username) {
      throw DomainError.forbidden('DATA_EXPORT_JOB_FORBIDDEN');
    }
    if (job.status === DataExportJobStatus.QUEUED || job.status === DataExportJobStatus.RUNNING) {
      throw DomainError.badRequest('DATA_EXPORT_JOB_NOT_READY');
    }
    await this.artifactStore.deleteIfExists(job.fileRelPath);
    await this.jobsRepo.markDeleted(job.id);
    const updated = await this.jobsRepo.findById(job.id);
    return toJobDTO(updated ?? { ...job, status: DataExportJobStatus.DELETED, fileRelPath: null });
  }

  private async safeAudit(record: Parameters<AuditService['record']>[0]): Promise<void> {
    try {
      await this.audit.record(record);
    } catch (e) {
      this.logger.warn(`Ошибка записи аудита data_export: ${e instanceof Error ? e.message : e}`);
    }
  }
}
