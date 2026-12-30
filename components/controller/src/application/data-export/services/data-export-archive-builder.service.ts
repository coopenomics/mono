// i18n-ignore-file: структура папок, README.txt и сообщения этапов сборки оффлайн-архива кооператива
import { createWriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import archiver from 'archiver';
import { DomainError } from '@coopenomics/extension-kit';
import config from '~/config/config';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { DataExportSection } from '../enums/data-export.enums';
import type { DataExportJobRecord, DataExportJobSummaryData } from '../repositories/data-export-job.kysely-repository';
import { SubjectNameCache } from './utils/subject-name-cache.util';
import type { DataExportExecutionContext, DataExportSectionResult, DataExportWarning } from './exporters/exporter.types';
import { ParticipantsExporter } from './exporters/participants.exporter';
import { DocumentsExporter } from './exporters/documents.exporter';
import { PaymentsExporter } from './exporters/payments.exporter';
import { MeetsExporter } from './exporters/meets.exporter';
import { ExpensesExporter } from './exporters/expenses.exporter';
import { LedgerExporter } from './exporters/ledger.exporter';
import { PowersAndBranchesExporter } from './exporters/powers-and-branches.exporter';

/**
 * Потоковый сборщик итогового ZIP-архива выгрузки.
 *
 * Последовательно запускает выбранные экспортёры разделов, добавляет `README.txt`
 * и `export-manifest.json`, контролирует предел размера архива (`DATA_EXPORT_MAX_ARCHIVE_BYTES`)
 * и гарантированно удаляет все временные файлы листов после завершения.
 */
@Injectable()
export class DataExportArchiveBuilderService {
  constructor(
    @Inject(KYSELY) private readonly db: Database,
    private readonly participantsExporter: ParticipantsExporter,
    private readonly documentsExporter: DocumentsExporter,
    private readonly paymentsExporter: PaymentsExporter,
    private readonly meetsExporter: MeetsExporter,
    private readonly expensesExporter: ExpensesExporter,
    private readonly ledgerExporter: LedgerExporter,
    private readonly powersAndBranchesExporter: PowersAndBranchesExporter,
  ) {}

  async buildArchive(params: {
    job: DataExportJobRecord;
    partAbsPath: string;
    workDir: string;
    onProgress: (percent: number, message: string) => Promise<void>;
  }): Promise<DataExportJobSummaryData> {
    const { job, partAbsPath, workDir, onProgress } = params;
    const tempFilesToDelete: string[] = [];
    const warnings: DataExportWarning[] = [];
    const state = this.openArchiveStream(partAbsPath);

    try {
      const summary = await this.runAllSections({
        job,
        workDir,
        onProgress,
        state,
        tempFilesToDelete,
        warnings,
      });

      const manifest = buildManifestObject(job, summary, warnings);
      await state.appendAndWait(JSON.stringify(manifest, null, 2), 'export-manifest.json', false);
      await state.appendAndWait(buildReadmeText(job, summary, warnings.length), 'README.txt', false);

      await state.archive.finalize();
      await state.closePromise;
      if (state.getMaxExceededError()) throw state.getMaxExceededError();
      return summary;
    } catch (e) {
      // Гасим возможное отклонение closePromise после abort/destroy, чтобы не словить UnhandledPromiseRejection.
      void state.closePromise.catch(() => undefined);
      state.archive.abort();
      state.output.destroy();
      throw state.getMaxExceededError() ?? e;
    } finally {
      for (const tempPath of tempFilesToDelete) {
        await unlink(tempPath).catch(() => undefined);
      }
    }
  }

  private openArchiveStream(partAbsPath: string) {
    const output = createWriteStream(partAbsPath);
    const archive = archiver('zip', { zlib: { level: 6 } });
    let maxExceededError: Error | null = null;
    let bytesWritten = 0;

    const closePromise = new Promise<void>((resolve, reject) => {
      output.on('close', () => resolve());
      output.on('error', reject);
      archive.on('error', reject);
    });

    archive.on('data', (chunk: Buffer) => {
      bytesWritten += chunk.length;
      if (bytesWritten > config.data_export.max_archive_bytes && !maxExceededError) {
        maxExceededError = DomainError.badRequest('DATA_EXPORT_MAX_ARCHIVE_EXCEEDED');
        archive.abort();
      }
    });
    archive.pipe(output);

    const appendAndWait = (
      source: Buffer | string | NodeJS.ReadableStream,
      zipEntryPath: string,
      store: boolean,
    ): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        if (maxExceededError) return reject(maxExceededError);
        const onEntry = (entry: { name: string }) => {
          if (entry.name !== zipEntryPath) return;
          cleanup();
          resolve();
        };
        const onErr = (err: Error) => {
          cleanup();
          reject(maxExceededError ?? err);
        };
        const onClose = () => {
          cleanup();
          reject(maxExceededError ?? new Error('Archive stream closed before entry completed'));
        };
        const cleanup = () => {
          archive.off('entry', onEntry);
          archive.off('error', onErr);
          archive.off('close', onClose);
          output.off('close', onClose);
        };
        archive.on('entry', onEntry);
        archive.on('error', onErr);
        archive.on('close', onClose);
        output.on('close', onClose);
        archive.append(normalizeArchiveSource(source), { name: zipEntryPath, store });
      });

    return { output, archive, closePromise, appendAndWait, getMaxExceededError: () => maxExceededError };
  }

  private async runAllSections(params: {
    job: DataExportJobRecord;
    workDir: string;
    onProgress: (percent: number, message: string) => Promise<void>;
    state: ReturnType<DataExportArchiveBuilderService['openArchiveStream']>;
    tempFilesToDelete: string[];
    warnings: DataExportWarning[];
  }): Promise<DataExportJobSummaryData> {
    const { job, workDir, onProgress, state, tempFilesToDelete, warnings } = params;
    const nameCache = new SubjectNameCache(this.db);
    const rowCounts: Record<string, number> = {};
    let totalRows = 0;
    let pdfCount = 0;
    let attachmentCount = 0;

    for (let idx = 0; idx < job.sections.length; idx++) {
      if (state.getMaxExceededError()) throw state.getMaxExceededError();
      const section = job.sections[idx];
      const basePercent = 5 + (idx / Math.max(1, job.sections.length)) * 85;
      const sectionSpan = 85 / Math.max(1, job.sections.length);
      const ctx: DataExportExecutionContext = {
        coopname: job.coopname,
        tableFormat: job.tableFormat,
        includeDocumentFiles: job.includeDocumentFiles,
        includeAttachments: job.includeAttachments,
        dateFrom: job.dateFrom,
        dateTo: job.dateTo,
        workDir,
        nameCache,
        appendTempFile: (tempAbsPath, zipEntryPath) => {
          tempFilesToDelete.push(tempAbsPath);
          state.archive.file(tempAbsPath, { name: zipEntryPath });
        },
        appendBuffer: (data, zipEntryPath, options) => state.appendAndWait(data, zipEntryPath, Boolean(options?.store)),
        appendStream: (stream, zipEntryPath, options) => state.appendAndWait(stream, zipEntryPath, Boolean(options?.store)),
        addWarning: (warning) => warnings.push(warning),
        reportSectionProgress: async (message, fraction) => {
          await onProgress(basePercent + sectionSpan * Math.max(0, Math.min(1, fraction)), message);
        },
      };

      const result = await this.runSection(section, ctx);
      rowCounts[section] = result.rowCount;
      totalRows += result.rowCount;
      pdfCount += result.pdfCount;
      attachmentCount += result.attachmentCount;
    }

    if (state.getMaxExceededError()) throw state.getMaxExceededError();
    return { totalRows, pdfCount, attachmentCount, warningCount: warnings.length, rowCounts };
  }

  private async runSection(
    section: DataExportSection,
    ctx: DataExportExecutionContext,
  ): Promise<DataExportSectionResult> {
    switch (section) {
      case DataExportSection.PARTICIPANTS:
        return this.participantsExporter.export(ctx);
      case DataExportSection.DOCUMENTS:
        return this.documentsExporter.export(ctx);
      case DataExportSection.PAYMENTS:
        return this.paymentsExporter.export(ctx);
      case DataExportSection.MEETS:
        return this.meetsExporter.export(ctx);
      case DataExportSection.EXPENSES:
        return this.expensesExporter.export(ctx);
      case DataExportSection.LEDGER_ACCOUNTS:
        return this.ledgerExporter.exportAccounts(ctx);
      case DataExportSection.LEDGER_POSTINGS:
        return this.ledgerExporter.exportPostings(ctx);
      case DataExportSection.POWERS_OF_ATTORNEY_AND_BRANCHES:
        return this.powersAndBranchesExporter.export(ctx);
    }
  }
}

function normalizeArchiveSource(source: Buffer | string | NodeJS.ReadableStream): Buffer | string | Readable {
  if (typeof source === 'string' || Buffer.isBuffer(source)) return source;
  return source instanceof Readable ? source : Readable.from(source as AsyncIterable<unknown>);
}

function buildManifestObject(
  job: DataExportJobRecord,
  summary: DataExportJobSummaryData,
  warnings: DataExportWarning[],
) {
  return {
    v: '1.0',
    coopname: job.coopname,
    jobId: job.id,
    createdAt: new Date().toISOString(),
    createdBy: job.createdByUsername,
    tableFormat: job.tableFormat,
    sections: job.sections,
    includeDocumentFiles: job.includeDocumentFiles,
    includeAttachments: job.includeAttachments,
    dateFrom: job.dateFrom ? job.dateFrom.toISOString() : null,
    dateTo: job.dateTo ? job.dateTo.toISOString() : null,
    summary,
    warnings,
  };
}

function buildReadmeText(
  job: DataExportJobRecord,
  summary: DataExportJobSummaryData,
  warningCount: number,
): string {
  const lines = [
    `АРХИВ ДАННЫХ КООПЕРАТИВА «${job.coopname}»`,
    '====================================================================',
    `Дата формирования (UTC): ${new Date().toISOString()}`,
    `Инициатор: ${job.createdByUsername}`,
    `Формат таблиц: ${job.tableFormat}`,
    `Разделы: ${job.sections.join(', ')}`,
    `Период: ${job.dateFrom ? job.dateFrom.toISOString() : 'с начала работы'} — ${job.dateTo ? job.dateTo.toISOString() : 'по текущий момент'}`,
    '',
    'СВОДКА:',
    `- Всего строк в таблицах реестров: ${summary.totalRows}`,
    `- Подписанных PDF-документов с .coopsig: ${summary.pdfCount}`,
    `- Приложенных чеков и файлов расходов: ${summary.attachmentCount}`,
    `- Предупреждений при сборке: ${warningCount} (подробности в export-manifest.json)`,
    '',
    'СТРУКТУРА ПАПОК:',
    '- 01_Пайщики/                  — сводный реестр, физлица, ИП, организации, платёжные реквизиты',
    '- 02_Документы/                — реестр документов, manifest.json и папка Файлы/ (PDF + .coopsig)',
    '- 03_Платежи/                  — реестр платежей и папка Чеки/',
    '- 04_Общие_собрания/           — реестр собраний, повестки и итоги голосований',
    '- 05_Расходы/                  — служебные записки, план расходов, контрагенты и папка Файлы/',
    '- 06_Бухгалтерия/              — счета, кошельки кооператива и пайщиков, операции и проводки',
    '- 07_Доверенности_и_участки/   — доверенности и кооперативные участки',
    '',
    'ПРОВЕРКА ЭЛЕКТРОННЫХ ПОДПИСЕЙ:',
    'Рядом с каждым PDF-документом лежит одноимённый файл подписи .coopsig (формат SigFile v2.0).',
    'Для криптографической проверки целостности и подписей откройте Локальный верификатор документов',
    'и загрузите пару PDF + .coopsig либо папку 02_Документы/ с файлом manifest.json.',
    '',
    'КОНФИДЕНЦИАЛЬНОСТЬ:',
    'Архив содержит персональные данные пайщиков и финансовые сведения кооператива.',
    'Храните архив на защищённом носителе с ограниченным доступом.',
  ];
  return lines.join('\r\n') + '\r\n';
}
