import { DomainError } from '@coopenomics/extension-kit';
import config from '~/config/config';
import { DataExportService } from '~/application/data-export/services/data-export.service';
import {
  DataExportChallengeMethod,
  DataExportJobStatus,
  DataExportSection,
  DataExportTableFormat,
} from '~/application/data-export/enums/data-export.enums';
import type { DataExportJobRecord } from '~/application/data-export/repositories/data-export-job.kysely-repository';

function makeJob(overrides: Partial<DataExportJobRecord> = {}): DataExportJobRecord {
  return {
    id: 'job-1',
    coopname: config.coopname,
    createdByUsername: 'chair1',
    createdByUserId: 'u1',
    sections: [DataExportSection.PARTICIPANTS],
    tableFormat: DataExportTableFormat.XLSX,
    includeDocumentFiles: true,
    includeAttachments: true,
    dateFrom: null,
    dateTo: null,
    verificationMethod: DataExportChallengeMethod.EMAIL,
    status: DataExportJobStatus.READY,
    progressPercent: 100,
    progressMessage: null,
    fileName: 'voskhod-export-2026-12-30.zip',
    fileRelPath: 'job-1.zip',
    mimeType: 'application/zip',
    sizeBytes: '1024',
    checksumSha256: 'a'.repeat(64),
    summary: { totalRows: 10, pdfCount: 0, attachmentCount: 0, warningCount: 0 },
    errorCode: null,
    errorMessage: null,
    downloadCount: 0,
    lastDownloadedAt: null,
    startedAt: new Date(),
    completedAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('DataExportService', () => {
  const actor = { id: 'u1', username: 'chair1', ip: '127.0.0.1' };

  function buildService() {
    const jobsRepo = {
      findById: jest.fn(),
      countActiveByCoopname: jest.fn(async () => 0),
      create: jest.fn(),
      markExpired: jest.fn(async () => undefined),
      markDeleted: jest.fn(async () => undefined),
      recordDownload: jest.fn(async () => undefined),
      listByCoopname: jest.fn(),
    };
    const challengeService = {
      resolveAvailability: jest.fn(),
      createChallenge: jest.fn(),
      resendEmailCode: jest.fn(),
      verifyAndConsume: jest.fn(),
    };
    const artifactStore = {
      exists: jest.fn(async () => true),
      fileSize: jest.fn(async () => 1024),
      deleteIfExists: jest.fn(async () => undefined),
    };
    const redisStore = new Map<string, string>();
    const redis = {
      setSingleUse: jest.fn(async (k: string, v: string) => {
        if (redisStore.has(k)) return false;
        redisStore.set(k, v);
        return true;
      }),
      consumeSingleUse: jest.fn(async (k: string) => {
        const v = redisStore.get(k) ?? null;
        redisStore.delete(k);
        return v;
      }),
    };
    const eventEmitter = { emit: jest.fn() };
    const audit = { record: jest.fn(async () => undefined) };
    const securityEvents = { notify: jest.fn(async () => undefined) };

    const service = new DataExportService(
      jobsRepo as never,
      challengeService as never,
      artifactStore as never,
      redis as never,
      eventEmitter as never,
      audit as never,
      securityEvents as never,
    );

    return { service, jobsRepo, challengeService, artifactStore, redis, eventEmitter, audit, securityEvents };
  }

  it('issueDownloadToken отказывает чужому председателю и неготовому/просроченному заданию', async () => {
    const { service, jobsRepo, artifactStore } = buildService();

    jobsRepo.findById.mockResolvedValueOnce(makeJob({ createdByUsername: 'other_chair' }));
    await expect(service.issueDownloadToken(actor, 'job-1')).rejects.toMatchObject({
      code: 'DATA_EXPORT_JOB_FORBIDDEN',
    });

    jobsRepo.findById.mockResolvedValueOnce(makeJob({ status: DataExportJobStatus.RUNNING }));
    await expect(service.issueDownloadToken(actor, 'job-1')).rejects.toMatchObject({
      code: 'DATA_EXPORT_JOB_NOT_READY',
    });

    jobsRepo.findById.mockResolvedValueOnce(makeJob({ expiresAt: new Date(Date.now() - 1000) }));
    await expect(service.issueDownloadToken(actor, 'job-1')).rejects.toMatchObject({
      code: 'DATA_EXPORT_JOB_EXPIRED',
    });
    expect(artifactStore.deleteIfExists).toHaveBeenCalledWith('job-1.zip');
    expect(jobsRepo.markExpired).toHaveBeenCalledWith('job-1');
  });

  it('выпускает одноразовый токен от BACKEND_URL и гасит его при первом скачивании', async () => {
    const { service, jobsRepo, audit } = buildService();
    jobsRepo.findById.mockResolvedValue(makeJob());

    const issued = await service.issueDownloadToken(actor, 'job-1');
    expect(issued.downloadPath).toMatch(/^\/v1\/data-export\/download\/[a-f0-9]{64}$/);
    expect(issued.downloadUrl).toBe(`${config.backend_url.replace(/\/+$/, '')}${issued.downloadPath}`);

    const rawToken = issued.downloadPath.split('/').pop()!;
    const resolved = await service.consumeDownloadToken(rawToken, '127.0.0.1');
    expect(resolved.fileName).toBe('voskhod-export-2026-12-30.zip');
    expect(jobsRepo.recordDownload).toHaveBeenCalledWith('job-1');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ event: 'data_export.downloaded' }));

    // Повторное использование того же токена отклоняется
    await expect(service.consumeDownloadToken(rawToken, '127.0.0.1')).rejects.toMatchObject({
      code: 'DATA_EXPORT_DOWNLOAD_TOKEN_INVALID',
    });
  });

  it('deleteJobArtifact запрещает удалять чужое или активное (QUEUED/RUNNING) задание', async () => {
    const { service, jobsRepo, artifactStore } = buildService();

    jobsRepo.findById.mockResolvedValueOnce(makeJob({ createdByUsername: 'other' }));
    await expect(service.deleteJobArtifact(actor, 'job-1')).rejects.toMatchObject({
      code: 'DATA_EXPORT_JOB_FORBIDDEN',
    });

    jobsRepo.findById.mockResolvedValueOnce(makeJob({ status: DataExportJobStatus.RUNNING }));
    await expect(service.deleteJobArtifact(actor, 'job-1')).rejects.toMatchObject({
      code: 'DATA_EXPORT_JOB_NOT_READY',
    });
    expect(artifactStore.deleteIfExists).not.toHaveBeenCalled();

    jobsRepo.findById.mockResolvedValueOnce(makeJob({ status: DataExportJobStatus.READY }));
    jobsRepo.findById.mockResolvedValueOnce(makeJob({ status: DataExportJobStatus.DELETED, fileRelPath: null }));
    const deleted = await service.deleteJobArtifact(actor, 'job-1');
    expect(deleted.status).toBe(DataExportJobStatus.DELETED);
    expect(artifactStore.deleteIfExists).toHaveBeenCalledWith('job-1.zip');
    expect(jobsRepo.markDeleted).toHaveBeenCalledWith('job-1');
  });

  it('confirmExport блокирует запуск при превышении лимита активных заданий', async () => {
    const { service, jobsRepo, challengeService } = buildService();
    jobsRepo.countActiveByCoopname.mockResolvedValueOnce(config.data_export.max_active_jobs);

    await expect(
      service.confirmExport(actor, { challengeToken: 'a'.repeat(64), verificationCode: '123456' }),
    ).rejects.toBeInstanceOf(DomainError);
    expect(challengeService.verifyAndConsume).not.toHaveBeenCalled();
  });
});
