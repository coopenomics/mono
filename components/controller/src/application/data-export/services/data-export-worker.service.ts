import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron, Interval } from '@nestjs/schedule';
import { DomainError } from '@coopenomics/extension-kit';
import config from '~/config/config';
import { t } from '~/i18n';
import {
  DataExportJobKyselyRepository,
  type DataExportJobRecord,
} from '../repositories/data-export-job.kysely-repository';
import { DataExportArtifactStoreService } from './data-export-artifact-store.service';
import { DataExportArchiveBuilderService } from './data-export-archive-builder.service';

export const DATA_EXPORT_JOB_QUEUED_EVENT = 'data-export.job.queued';

/** Минимальный интервал между публикациями прогресса в БД и живую ленту (мс). */
const PROGRESS_THROTTLE_MS = 2000;

/**
 * Фоновый воркер сборки оффлайн-архивов выгрузки и очистки просроченных файлов (24 часа).
 *
 * Гарантии:
 *  - PostgreSQL advisory lock исключает одновременную сборку двух архивов для одного кооператива;
 *  - При старте контроллера зависшие `RUNNING`-задания переводятся в `FAILED`, `.part`-файлы чистятся;
 *  - Крон каждые 15 минут удаляет файлы, срок хранения которых (`expires_at`, 24 ч) истёк.
 */
@Injectable()
export class DataExportWorkerService implements OnModuleInit {
  private readonly logger = new Logger(DataExportWorkerService.name);

  constructor(
    private readonly jobsRepo: DataExportJobKyselyRepository,
    private readonly artifactStore: DataExportArtifactStoreService,
    private readonly archiveBuilder: DataExportArchiveBuilderService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      const removed = await this.artifactStore.cleanupOrphanedPartFiles();
      const failed = await this.jobsRepo.failStaleRunningJobs(
        config.coopname,
        t('dataExport.progress.interruptedByRestart'),
      );
      if (removed > 0 || failed > 0) {
        this.logger.warn(`Восстановление очереди выгрузки при старте: отмечено FAILED=${failed}, удалено .part=${removed}`);
      }
    } catch (e) {
      this.logger.warn(`Ошибка инициализации воркера выгрузки: ${e instanceof Error ? e.message : e}`);
    }
  }

  @OnEvent(DATA_EXPORT_JOB_QUEUED_EVENT)
  onJobQueued(): void {
    setImmediate(() => {
      void this.drainQueue();
    });
  }

  @Interval(30_000)
  async scheduledDrain(): Promise<void> {
    await this.drainQueue();
  }

  @Cron('*/15 * * * *')
  async cleanupExpiredArtifacts(): Promise<void> {
    try {
      const expired = await this.jobsRepo.findExpiredReady(new Date());
      for (const job of expired) {
        await this.artifactStore.deleteIfExists(job.fileRelPath);
        await this.jobsRepo.markExpired(job.id);
      }
      if (expired.length > 0) {
        this.logger.log(`Автоочистка выгрузки: удалено ${expired.length} просроченных архивов`);
      }
    } catch (e) {
      this.logger.warn(`Ошибка автоочистки просроченных архивов: ${e instanceof Error ? e.message : e}`);
    }
  }

  /** Последовательно обрабатывает все задания `QUEUED` кооператива под advisory lock. */
  async drainQueue(): Promise<void> {
    try {
      await this.jobsRepo.tryWithWorkerLock(config.coopname, async () => {
        while (true) {
          const next = await this.jobsRepo.findNextQueued(config.coopname);
          if (!next) break;
          await this.processJob(next);
        }
      });
    } catch (e) {
      this.logger.error(`Сбой цикла воркера выгрузки: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async processJob(job: DataExportJobRecord): Promise<void> {
    const claimed = await this.jobsRepo.markRunning(job.id, t('dataExport.progress.initializing'));
    if (!claimed) return;

    const paths = this.artifactStore.buildJobPaths(job.id);
    let lastProgressAt = 0;

    try {
      await this.artifactStore.assertFreeDiskSpace();
      const workDir = await this.artifactStore.ensureStorageDir();

      const summary = await this.archiveBuilder.buildArchive({
        job,
        partAbsPath: paths.partAbsPath,
        workDir,
        onProgress: async (percent, message) => {
          const now = Date.now();
          if (now - lastProgressAt < PROGRESS_THROTTLE_MS) return;
          lastProgressAt = now;
          await this.jobsRepo.updateProgress(job.id, percent, message);
        },
      });

      await this.jobsRepo.updateProgress(job.id, 97, t('dataExport.progress.finalizing'));
      const { sizeBytes, sha256 } = await this.artifactStore.finalizePartFile(
        paths.partRelPath,
        paths.finalRelPath,
      );

      const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
      const fileName = `${job.coopname}-export-${stamp}.zip`;
      const expiresAt = new Date(Date.now() + config.data_export.file_ttl_seconds * 1000);

      await this.jobsRepo.markReady(job.id, {
        fileName,
        fileRelPath: paths.finalRelPath,
        mimeType: 'application/zip',
        sizeBytes,
        checksumSha256: sha256,
        summary,
        expiresAt,
      });

      this.logger.log(
        `Архив выгрузки ${job.id} готов: ${fileName} (${sizeBytes} байт, строк=${summary.totalRows}, PDF=${summary.pdfCount}, файлов=${summary.attachmentCount})`,
      );
    } catch (e) {
      await this.artifactStore.deleteIfExists(paths.partRelPath);
      await this.artifactStore.deleteIfExists(paths.finalRelPath);
      const isDomain = e instanceof DomainError;
      const errorCode = isDomain ? e.code : 'DATA_EXPORT_BUILD_FAILED';
      const rawMessage = e instanceof Error ? e.message : String(e);
      const userMessage = isDomain ? rawMessage : t('errors.DATA_EXPORT_BUILD_FAILED');
      this.logger.error(`Ошибка сборки архива экспорта ${job.id}: ${errorCode} — ${rawMessage}`);
      await this.jobsRepo.markFailed(job.id, errorCode, userMessage);
    }
  }
}
