// i18n-ignore-file: значения ячеек оффлайн-архива реестров кооператива (Да/Нет)
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { DataExportTableFormat } from '../../enums/data-export.enums';

export interface TableColumnDef {
  key: string;
  header: string;
  width?: number;
  /** Числовая колонка не экранируется ведущим апострофом при отрицательных значениях. */
  isNumeric?: boolean;
}

export interface TableSheetWriter {
  addRow(row: Record<string, unknown>): void;
  getRowCount(): number;
  commit(): Promise<void>;
}

export interface GeneratedTableFile {
  /** Имя файла внутри папки раздела (например, `Реестр_пайщиков.xlsx` или `individuals.csv`). */
  fileName: string;
  /** Абсолютный путь временного файла на диске (удаляется после упаковки в ZIP). */
  tempAbsPath: string;
  rowCount: number;
}

const FORMULA_DANGEROUS_PREFIX = /^[=+\-@\t\r]/;
const UTF8_BOM = '\uFEFF';
const CSV_DELIMITER = ';';

function sanitizeNumericString(str: string): string | number {
  const trimmed = str.trim();
  const numeric = Number(trimmed);
  if (trimmed !== '' && Number.isFinite(numeric) && !/^0\d+/.test(trimmed)) {
    return numeric;
  }
  return trimmed;
}

/**
 * Защита от CSV/Formula Injection (OWASP): текстовые значения, начинающиеся с
 * `=`, `+`, `-`, `@`, `\t`, `\r`, предваряются апострофом `'`.
 * Числовые колонки (суммы, идентификаторы, счётчики) передаются без искажения.
 */
export function sanitizeSpreadsheetCell(value: unknown, isNumeric = false): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  if (value instanceof Date) return formatIsoMoscow(value);

  const str = typeof value === 'string' ? value : JSON.stringify(value);
  if (!str) return '';
  if (isNumeric) return sanitizeNumericString(str);
  return FORMULA_DANGEROUS_PREFIX.test(str) ? `'${str}` : str;
}

/** Экранирование значения ячейки по RFC 4180 с разделителем `;` (для русского Excel). */
export function formatCsvCell(value: unknown, isNumeric = false): string {
  const safe = sanitizeSpreadsheetCell(value, isNumeric);
  const str = typeof safe === 'boolean' ? (safe ? 'Да' : 'Нет') : String(safe);
  if (str.includes(CSV_DELIMITER) || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/** Форматирование даты в читаемый ISO-подобный вид `YYYY-MM-DD HH:mm:ss` (UTC). */
export function formatIsoMoscow(value: Date | string | null | undefined): string {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

/**
 * Потоковый построитель табличного раздела (1 книга `.xlsx` с N листами ИЛИ N файлов `.csv`).
 *
 * Все строки пишутся на диск потоково без удержания таблицы в оперативной памяти.
 */
export class SectionTableBuilder {
  private readonly format: DataExportTableFormat;
  private readonly workDir: string;
  private readonly xlsxFileName: string;
  private xlsxAbsPath: string | null = null;
  private xlsxWriter: ExcelJS.stream.xlsx.WorkbookWriter | null = null;
  private readonly csvFiles: GeneratedTableFile[] = [];
  private totalRows = 0;

  constructor(params: { format: DataExportTableFormat; workDir: string; xlsxFileName: string }) {
    this.format = params.format;
    this.workDir = params.workDir;
    this.xlsxFileName = params.xlsxFileName;
  }

  /** Открыть новый лист (в XLSX) или отдельный файл (в CSV). */
  createSheet(params: { sheetTitle: string; csvFileName: string; columns: TableColumnDef[] }): TableSheetWriter {
    return this.format === DataExportTableFormat.XLSX
      ? this.createXlsxSheet(params.sheetTitle, params.columns)
      : this.createCsvSheet(params.csvFileName, params.columns);
  }

  private createXlsxSheet(sheetTitle: string, columns: TableColumnDef[]): TableSheetWriter {
    if (!this.xlsxWriter) {
      this.xlsxAbsPath = path.join(this.workDir, `tmp-sheet-${randomUUID()}.xlsx`);
      this.xlsxWriter = new ExcelJS.stream.xlsx.WorkbookWriter({
        filename: this.xlsxAbsPath,
        useStyles: true,
        useSharedStrings: false,
      });
    }
    // Excel ограничивает имя листа 31 символом и запрещает : \ / ? * [ ]
    const safeTitle = sheetTitle.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Sheet';
    const sheet = this.xlsxWriter.addWorksheet(safeTitle, { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.width ?? Math.min(48, Math.max(14, c.header.length + 4)),
    }));
    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true };
    headerRow.commit();

    let count = 0;
    return {
      addRow: (row) => {
        const sanitized: Record<string, unknown> = {};
        for (const col of columns) {
          const val = sanitizeSpreadsheetCell(row[col.key], col.isNumeric);
          sanitized[col.key] = typeof val === 'boolean' ? (val ? 'Да' : 'Нет') : val;
        }
        sheet.addRow(sanitized).commit();
        count += 1;
        this.totalRows += 1;
      },
      getRowCount: () => count,
      commit: async () => {
        sheet.commit();
      },
    };
  }

  private createCsvSheet(csvFileName: string, columns: TableColumnDef[]): TableSheetWriter {
    const tempAbsPath = path.join(this.workDir, `tmp-sheet-${randomUUID()}.csv`);
    const stream = createWriteStream(tempAbsPath, { encoding: 'utf8' });
    stream.write(UTF8_BOM + columns.map((c) => formatCsvCell(c.header)).join(CSV_DELIMITER) + '\r\n');

    let count = 0;
    return {
      addRow: (row) => {
        const line = columns.map((c) => formatCsvCell(row[c.key], c.isNumeric)).join(CSV_DELIMITER);
        stream.write(line + '\r\n');
        count += 1;
        this.totalRows += 1;
      },
      getRowCount: () => count,
      commit: () =>
        new Promise<void>((resolve, reject) => {
          stream.on('error', reject);
          stream.end(() => {
            this.csvFiles.push({ fileName: csvFileName, tempAbsPath, rowCount: count });
            resolve();
          });
        }),
    };
  }

  /** Завершить запись всех листов/файлов и вернуть список готовых временных файлов. */
  async finalize(): Promise<{ files: GeneratedTableFile[]; totalRows: number }> {
    if (this.format === DataExportTableFormat.XLSX) {
      if (!this.xlsxWriter || !this.xlsxAbsPath) {
        return { files: [], totalRows: 0 };
      }
      await this.xlsxWriter.commit();
      return {
        files: [{ fileName: this.xlsxFileName, tempAbsPath: this.xlsxAbsPath, rowCount: this.totalRows }],
        totalRows: this.totalRows,
      };
    }
    return { files: this.csvFiles, totalRows: this.totalRows };
  }
}
