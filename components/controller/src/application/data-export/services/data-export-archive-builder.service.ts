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
    const rowCounts: Record<string, number> = {};
    let totalRows = 0;
    let pdfCount = 0;
    let attachmentCount = 0;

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
        if (maxExceededError) {
          reject(maxExceededError);
          return;
        }
        const onEntry = (entry: { name: string }) => {
          if (entry.name === zipEntryPath) {
            cleanup();
            resolve();
          }
        };
        const onErr = (err: Error) => {
          cleanup();
          reject(err);
        };
        const cleanup = () => {
          archive.off('entry', onEntry);
          archive.off('error', onErr);
        };
        archive.on('entry', onEntry);
        archive.on('error', onErr);
        const normalizedSource: Buffer | string | Readable =
          typeof source === 'string' || Buffer.isBuffer(source)
            ? source
            : source instanceof Readable
              ? source
              : Readable.from(source as AsyncIterable<unknown>);
        archive.append(normalizedSource, { name: zipEntryPath, store });
      });

    const nameCache = new SubjectNameCache(this.db);
    const sections = job.sections;

    try {
      for (let idx = 0; idx < sections.length; idx++) {
        if (maxExceededError) throw maxExceededError;

        const section = sections[idx];
        const basePercent = 5 + (idx / Math.max(1, sections.length)) * 85;
        const sectionSpan = 85 / Math.max(1, sections.length);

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
            archive.file(tempAbsPath, { name: zipEntryPath });
          },
          appendBuffer: (data, zipEntryPath, options) =>
            appendAndWait(data, zipEntryPath, Boolean(options?.store)),
          appendStream: (stream, zipEntryPath, options) =>
            appendAndWait(stream, zipEntryPath, Boolean(options?.store)),
          addWarning: (warning) => warnings.push(warning),
          reportSectionProgress: async (message, fraction) => {
            const clamped = Math.max(0, Math.min(1, fraction));
            await onProgress(basePercent + sectionSpan * clamped, message);
          },
        };

        const result = await this.runSection(section, ctx);
        rowCounts[section] = result.rowCount;
        totalRows += result.rowCount;
        pdfCount += result.pdfCount;
        attachmentCount += result.attachmentCount;
      }

      if (maxExceededError) throw maxExceededError;

      const summary: DataExportJobSummaryData = {
        totalRows,
        pdfCount,
        attachmentCount,
        warningCount: warnings.length,
        rowCounts,
      };

      const manifest = {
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

      await appendAndWait(JSON.stringify(manifest, null, 2), 'export-manifest.json', false);
      await appendAndWait(buildReadmeText(job, summary, warnings.length), 'README.txt', false);

      await archive.finalize();
      await closePromise;

      if (maxExceededError) throw maxExceededError;
      return summary;
    } catch (e) {
      archive.abort();
      output.destroy();
      throw maxExceededError ?? e;
    } finally {
      for (const tempPath of tempFilesToDelete) {
        await unlink(tempPath).catch(() => undefined);
      }
    }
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
