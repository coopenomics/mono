import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  formatCsvCell,
  sanitizeSpreadsheetCell,
  SectionTableBuilder,
} from '~/application/data-export/services/utils/spreadsheet-writer.util';
import { DataExportTableFormat } from '~/application/data-export/enums/data-export.enums';

describe('spreadsheet-writer.util', () => {
  it('экранирует потенциальные формулы в текстовых ячейках (Formula Injection)', () => {
    expect(sanitizeSpreadsheetCell('=CMD("calc")')).toBe('\'=CMD("calc")');
    expect(sanitizeSpreadsheetCell('+1+2')).toBe("'+1+2");
    expect(sanitizeSpreadsheetCell('-100')).toBe("'-100");
    expect(sanitizeSpreadsheetCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeSpreadsheetCell('\tsecret')).toBe("'\tsecret");
    expect(sanitizeSpreadsheetCell('Обычный текст')).toBe('Обычный текст');
  });

  it('не искажает числа и отрицательные суммы в числовых колонках', () => {
    expect(sanitizeSpreadsheetCell(-150.25, true)).toBe(-150.25);
    expect(sanitizeSpreadsheetCell('-42.5', true)).toBe(-42.5);
    expect(sanitizeSpreadsheetCell('00123', true)).toBe('00123');
  });

  it('форматирует CSV-ячейки с разделителем ; и экранированием кавычек по RFC 4180', () => {
    expect(formatCsvCell('ООО "Восход"; тест')).toBe('"ООО ""Восход""; тест"');
    expect(formatCsvCell('=1+1')).toBe("'=1+1");
    expect(formatCsvCell(true)).toBe('Да');
    expect(formatCsvCell(false)).toBe('Нет');
  });

  it('пишет валидный UTF-8 BOM CSV-файл на диск потоково', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'data-export-csv-test-'));
    try {
      const builder = new SectionTableBuilder({
        format: DataExportTableFormat.CSV,
        workDir: tmpDir,
        xlsxFileName: 'test.xlsx',
      });
      const sheet = builder.createSheet({
        sheetTitle: 'Платежи',
        csvFileName: 'payments.csv',
        columns: [
          { key: 'memo', header: 'Назначение' },
          { key: 'amount', header: 'Сумма', isNumeric: true },
        ],
      });
      sheet.addRow({ memo: '=HYPERLINK("http://evil")', amount: 1500.5 });
      await sheet.commit();

      const { files, totalRows } = await builder.finalize();
      expect(totalRows).toBe(1);
      expect(files).toHaveLength(1);
      const raw = await readFile(files[0].tempAbsPath, 'utf8');
      expect(raw.startsWith('\uFEFFНазначение;Сумма\r\n')).toBe(true);
      expect(raw).toContain('"\'=HYPERLINK(""http://evil"")";1500.5');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('пишет валидный потоковый XLSX-файл на диск', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'data-export-xlsx-test-'));
    try {
      const builder = new SectionTableBuilder({
        format: DataExportTableFormat.XLSX,
        workDir: tmpDir,
        xlsxFileName: 'test.xlsx',
      });
      const sheet = builder.createSheet({
        sheetTitle: 'Счета',
        csvFileName: 'accounts.csv',
        columns: [
          { key: 'code', header: 'Код', isNumeric: true },
          { key: 'name', header: 'Наименование' },
        ],
      });
      sheet.addRow({ code: 86, name: 'Целевое финансирование' });
      await sheet.commit();

      const { files, totalRows } = await builder.finalize();
      expect(totalRows).toBe(1);
      expect(files[0].fileName).toBe('test.xlsx');
      const buf = await readFile(files[0].tempAbsPath);
      // Сигнатура ZIP-контейнера XLSX: PK\x03\x04
      expect(buf[0]).toBe(0x50);
      expect(buf[1]).toBe(0x4b);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
