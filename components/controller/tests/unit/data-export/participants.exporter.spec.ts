import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { eosioNameToUint64, ParticipantsExporter } from '~/application/data-export/services/exporters/participants.exporter';
import { DataExportTableFormat } from '~/application/data-export/enums/data-export.enums';
import type { DataExportExecutionContext } from '~/application/data-export/services/exporters/exporter.types';

describe('ParticipantsExporter', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'data-export-part-test-'));
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('сопоставляет пайщиков с blockchain_deltas по uint64 primary_key и игнорирует удалённые записи (present=false)', async () => {
    const antPk = eosioNameToUint64('ant')!;
    const exitedPk = eosioNameToUint64('petr')!;
    expect(antPk).toBe('3815111834336231424');
    expect(exitedPk).toBe('12300298152581267456');
    let queriedPrimaryKeys: string[] = [];

    const db = {
      selectFrom: jest.fn((table: string) => {
        const builder: Record<string, unknown> = {};
        builder.selectAll = jest.fn(() => builder);
        builder.distinctOn = jest.fn(() => builder);
        builder.select = jest.fn(() => builder);
        builder.orderBy = jest.fn(() => builder);
        builder.offset = jest.fn(() => builder);
        builder.limit = jest.fn(() => builder);
        builder.where = jest.fn((col: string, _op: string, val: unknown) => {
          if (table === 'blockchain_deltas' && col === 'primary_key' && Array.isArray(val)) {
            queriedPrimaryKeys = val.map(String);
          }
          return builder;
        });

        if (table === 'users') {
          builder.execute = jest.fn(async () => [
            {
              id: 'u1',
              username: 'ant',
              type: 'individual',
              role: 'chairman',
              status: 'active',
              email: 'ant@coop.ru',
              is_email_verified: true,
              joined_at: new Date('2025-01-10T00:00:00Z'),
              created_at: new Date('2025-01-10T00:00:00Z'),
              public_key: 'PUB_K1_ant',
              referer: '',
            },
            {
              id: 'u2',
              username: 'petr',
              type: 'individual',
              role: 'user',
              status: 'active',
              email: 'petr@coop.ru',
              is_email_verified: true,
              joined_at: null,
              created_at: new Date('2025-01-11T00:00:00Z'),
              public_key: 'PUB_K1_petr',
              referer: '',
            },
          ]);
        } else if (table === 'factory_records') {
          builder.execute = jest.fn(async () => []);
        } else if (table === 'blockchain_deltas') {
          builder.execute = jest.fn(async () => [
            {
              primary_key: antPk,
              present: true,
              value: { username: 'ant', status: 'accepted', braname: 'branch1', created_at: '2025-01-10T00:00:00' },
            },
            {
              primary_key: exitedPk,
              present: false,
              value: { username: 'petr', status: 'accepted', braname: 'branch1', created_at: '2025-01-11T00:00:00' },
            },
          ]);
        }
        return builder;
      }),
    };

    const exporter = new ParticipantsExporter(db as never);
    const tempFiles: Array<{ tempAbsPath: string; zipEntryPath: string }> = [];
    const ctx: DataExportExecutionContext = {
      coopname: 'voskhod',
      tableFormat: DataExportTableFormat.CSV,
      includeDocumentFiles: false,
      includeAttachments: false,
      dateFrom: null,
      dateTo: null,
      workDir: tmpDir,
      nameCache: { preload: jest.fn(async () => undefined), get: jest.fn(() => '') } as never,
      appendTempFile: (tempAbsPath, zipEntryPath) => tempFiles.push({ tempAbsPath, zipEntryPath }),
      appendBuffer: jest.fn(async () => undefined),
      appendStream: jest.fn(async () => undefined),
      addWarning: jest.fn(),
      reportSectionProgress: jest.fn(async () => undefined),
    };

    await exporter.export(ctx);

    expect(queriedPrimaryKeys).toEqual([antPk, exitedPk]);
    const summaryFile = tempFiles.find((f) => f.zipEntryPath === '01_Пайщики/participants_summary.csv');
    expect(summaryFile).toBeDefined();
    const csv = await readFile(summaryFile!.tempAbsPath, 'utf8');
    // У ant подтянулись статус цепи accepted и участок branch1
    expect(csv).toContain('ant;Физическое лицо;;chairman;active;accepted;branch1;');
    // У petr (present=false) статус цепи и участок пустые (удалённая запись не воскрешена)
    expect(csv).toContain('petr;Физическое лицо;;user;active;;;petr@coop.ru');
  });
});
