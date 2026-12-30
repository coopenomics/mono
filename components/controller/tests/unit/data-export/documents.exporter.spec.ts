import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DocumentsExporter } from '~/application/data-export/services/exporters/documents.exporter';
import { DataExportSection, DataExportTableFormat } from '~/application/data-export/enums/data-export.enums';
import type { DataExportExecutionContext, DataExportWarning } from '~/application/data-export/services/exporters/exporter.types';

function createDbMock(signedRows: Record<string, unknown>[], pdfByHash: Map<string, Buffer>) {
  const selectFrom = jest.fn((table: string) => {
    if (table === 'signed_documents') {
      const builder: Record<string, unknown> = {};
      let isCount = false;
      builder.where = jest.fn(() => builder);
      builder.select = jest.fn((arg: unknown) => {
        if (typeof arg === 'function') isCount = true;
        return builder;
      });
      builder.orderBy = jest.fn(() => builder);
      builder.offset = jest.fn(() => builder);
      builder.limit = jest.fn(() => builder);
      builder.executeTakeFirstOrThrow = jest.fn(async () => ({ count: String(signedRows.length) }));
      builder.execute = jest.fn(async () => (isCount ? [{ count: String(signedRows.length) }] : signedRows));
      return builder;
    }

    if (table === 'factory_documents') {
      let requestedHashes: string[] = [];
      const builder: Record<string, unknown> = {};
      builder.select = jest.fn(() => builder);
      builder.where = jest.fn((col: string, _op: string, val: unknown) => {
        if (col === 'hash' && Array.isArray(val)) requestedHashes = val.map(String);
        return builder;
      });
      builder.orderBy = jest.fn(() => builder);
      builder.limit = jest.fn(() => builder);
      builder.executeTakeFirst = jest.fn(async () => {
        for (const h of requestedHashes) {
          const found = pdfByHash.get(h.toUpperCase());
          if (found) return { binary: found };
        }
        return undefined;
      });
      return builder;
    }

    throw new Error(`Unexpected table: ${table}`);
  });
  return { selectFrom };
}

describe('DocumentsExporter', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'data-export-docs-test-'));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('раскладывает пары PDF + .coopsig по папкам пакетов, проверяет doc_hash и собирает manifest.json', async () => {
    const validPdf = Buffer.from('%PDF-1.4 valid content');
    const validDocHash = createHash('sha256').update(validPdf).digest('hex').toUpperCase();
    const corruptedPdf = Buffer.from('%PDF-1.4 corrupted content');
    const expectedMismatchHash = 'A'.repeat(64);
    const missingDocHash = 'B'.repeat(64);

    const makeAgg = (hash: string, docHash: string, lastName: string) => ({
      statement: {
        documentAggregate: {
          document: {
            version: '1.1.0',
            hash,
            doc_hash: docHash,
            meta_hash: '1'.repeat(64),
            meta: { title: 'Заявление', registry_id: 100 },
            signatures: [
              {
                signer: 'ivanov',
                public_key: 'PUB_K1_TestKey',
                signature: 'SIG_K1_TestSig',
                signed_at: '2026-12-30T10:00:00.000Z',
                signed_hash: '2'.repeat(64),
                signer_certificate: { type: 'individual', username: 'ivanov', last_name: lastName, first_name: 'Иван' },
              },
            ],
          },
        },
      },
      decision: null,
      acts: [],
      links: [],
    });

    const signedRows = [
      {
        id: '1',
        package: 'pkg111111111',
        doc_hash: validDocHash,
        hash: 'hash_valid_001',
        username: 'ivanov',
        status: 'approved',
        registry_id: 100,
        full_title: 'Заявление о вступлении',
        signers_text: 'Иванов Иван',
        block_num: '1000',
        document_created_at: new Date('2026-12-30T09:00:00Z'),
        signed_at: new Date('2026-12-30T10:00:00Z'),
        package_signed_at: new Date('2026-12-30T10:00:00Z'),
        created_at: new Date('2026-12-30T09:00:00Z'),
        role: 'statement',
        document_aggregate: makeAgg('hash_valid_001', validDocHash, 'Иванов'),
      },
      {
        id: '2',
        package: 'pkg111111111',
        doc_hash: expectedMismatchHash,
        hash: 'hash_mismatch_002',
        username: 'ivanov',
        status: 'approved',
        registry_id: 100,
        full_title: 'Повреждённый документ',
        signers_text: 'Иванов Иван',
        block_num: '1001',
        document_created_at: new Date('2026-12-30T09:00:00Z'),
        signed_at: new Date('2026-12-30T10:05:00Z'),
        package_signed_at: new Date('2026-12-30T10:00:00Z'),
        created_at: new Date('2026-12-30T09:05:00Z'),
        role: 'decision',
        document_aggregate: makeAgg('hash_mismatch_002', expectedMismatchHash, 'Иванов'),
      },
      {
        id: '3',
        package: 'pkg222222222',
        doc_hash: missingDocHash,
        hash: 'hash_missing_003',
        username: 'petrov',
        status: 'approved',
        registry_id: 100,
        full_title: 'Отсутствующий PDF',
        signers_text: 'Петров Пётр',
        block_num: '1002',
        document_created_at: new Date('2026-12-30T09:00:00Z'),
        signed_at: new Date('2026-12-30T10:10:00Z'),
        package_signed_at: new Date('2026-12-30T10:10:00Z'),
        created_at: new Date('2026-12-30T09:10:00Z'),
        role: 'statement',
        document_aggregate: makeAgg('hash_missing_003', missingDocHash, 'Петров'),
      },
    ];

    const pdfMap = new Map<string, Buffer>([
      [validDocHash, validPdf],
      [expectedMismatchHash, corruptedPdf],
    ]);

    const db = createDbMock(signedRows, pdfMap);
    const exporter = new DocumentsExporter(db as never);

    const buffered = new Map<string, { data: Buffer | string; store?: boolean }>();
    const tempFiles: Array<{ tempAbsPath: string; zipEntryPath: string }> = [];
    const warnings: DataExportWarning[] = [];

    const ctx: DataExportExecutionContext = {
      coopname: 'voskhod',
      tableFormat: DataExportTableFormat.CSV,
      includeDocumentFiles: true,
      includeAttachments: false,
      dateFrom: null,
      dateTo: null,
      workDir: tmpDir,
      nameCache: { preload: jest.fn(async () => undefined), get: jest.fn(() => 'Иванов Иван') } as never,
      appendTempFile: (tempAbsPath, zipEntryPath) => tempFiles.push({ tempAbsPath, zipEntryPath }),
      appendBuffer: async (data, zipEntryPath, options) => {
        buffered.set(zipEntryPath, { data, store: options?.store });
      },
      appendStream: jest.fn(async () => undefined),
      addWarning: (w) => warnings.push(w),
      reportSectionProgress: jest.fn(async () => undefined),
    };

    const result = await exporter.export(ctx);

    expect(result.rowCount).toBe(3);
    expect(result.pdfCount).toBe(2);
    expect(tempFiles.map((f) => f.zipEntryPath)).toEqual(['02_Документы/documents.csv']);

    // Проверяем предупреждения: 1 HASH_MISMATCH и 1 PDF_MISSING (сборка не упала)
    expect(warnings.map((w) => w.code)).toEqual(['HASH_MISMATCH', 'PDF_MISSING']);
    expect(warnings.every((w) => w.section === DataExportSection.DOCUMENTS)).toBe(true);

    // Проверяем manifest.json и сопоставление путей PDF + .coopsig
    const manifestEntry = buffered.get('02_Документы/manifest.json');
    expect(manifestEntry).toBeDefined();
    const manifest = JSON.parse(String(manifestEntry?.data)) as {
      v: string;
      documents: Array<{ name: string; document: string; signature: string }>;
    };
    expect(manifest.v).toBe('1.0');
    expect(manifest.documents).toHaveLength(2);
    for (const item of manifest.documents) {
      expect(item.document).toMatch(/^Файлы\/2026\/2026-12\/2026-12-30_.+\.pdf$/);
      expect(item.signature).toBe(item.document.replace(/\.pdf$/, '.coopsig'));
      expect(buffered.get(`02_Документы/${item.document}`)?.store).toBe(true);
      expect(buffered.get(`02_Документы/${item.signature}`)?.store).toBe(false);
    }
  });
});
