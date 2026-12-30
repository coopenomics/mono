import type { DataExportSection, DataExportTableFormat } from '../../enums/data-export.enums';
import type { SubjectNameCache } from '../utils/subject-name-cache.util';

export interface DataExportWarning {
  section: DataExportSection;
  code: string;
  item: string;
  message: string;
}

export interface DataExportSectionResult {
  rowCount: number;
  pdfCount: number;
  attachmentCount: number;
}

export interface DataExportExecutionContext {
  coopname: string;
  tableFormat: DataExportTableFormat;
  includeDocumentFiles: boolean;
  includeAttachments: boolean;
  dateFrom: Date | null;
  dateTo: Date | null;
  workDir: string;
  nameCache: SubjectNameCache;
  /** Добавить временный файл с диска в ZIP (удаляется после финализации архива). */
  appendTempFile(tempAbsPath: string, zipEntryPath: string, options?: { store?: boolean }): void;
  /** Добавить буфер/строку в ZIP и дождаться завершения записи этой записи (контроль backpressure). */
  appendBuffer(data: Buffer | string, zipEntryPath: string, options?: { store?: boolean }): Promise<void>;
  /** Добавить поток в ZIP и дождаться завершения чтения потока (concurrency = 1). */
  appendStream(stream: NodeJS.ReadableStream, zipEntryPath: string, options?: { store?: boolean }): Promise<void>;
  /** Добавить предупреждение в `export-manifest.json` без остановки выгрузки. */
  addWarning(warning: DataExportWarning): void;
  /** Обновить прогресс внутри текущего раздела (fraction: 0..1). */
  reportSectionProgress(message: string, fraction: number): Promise<void>;
}

/** Проверить, является ли файл уже сжатым бинарным форматом (в ZIP кладётся как store). */
export function isAlreadyCompressedExt(fileName: string): boolean {
  return /\.(pdf|jpe?g|png|webp|heic|gif|zip|gz|7z|mp4|mov)$/i.test(fileName);
}
