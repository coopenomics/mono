import { PermissionHistorySource } from '~/domain/document-verifier/enums/permission-history.enum';
import type { IPermissionHistoryRecord } from '~/domain/document-verifier/interfaces/permission-history.interface';
import { PermissionHistoryKyselyRepository } from '~/infrastructure/database/kysely/repositories/permission-history.kysely-repository';
import { recordingKysely } from '../helpers/kysely-recorder';

function makeRecord(overrides: Partial<IPermissionHistoryRecord> = {}): IPermissionHistoryRecord {
  return {
    username: 'member1',
    permission_name: 'active',
    parent: 'owner',
    threshold: 1,
    keys: [{ public_key: 'PUB_K1_TEST', weight: 1 }],
    accounts: [],
    waits: [],
    block_num: 100,
    block_time: new Date('2026-06-01T12:00:00.000Z'),
    is_deleted: false,
    source: PermissionHistorySource.LIVE,
    event_id: 'ev1',
    ...overrides,
  };
}

describe('PermissionHistoryKyselyRepository', () => {
  it('upsert возвращает true только когда PostgreSQL вернул вставленную строку', async () => {
    const inserted = recordingKysely([{ rows: [{ id: '1' }] }]);
    const repoInserted = new PermissionHistoryKyselyRepository(inserted.db);

    await expect(repoInserted.upsert(makeRecord())).resolves.toBe(true);
    expect(inserted.queries[0]!.sql).toMatch(/returning "id"/i);

    const duplicate = recordingKysely([{ rows: [] }]);
    const repoDuplicate = new PermissionHistoryKyselyRepository(duplicate.db);

    await expect(repoDuplicate.upsert(makeRecord())).resolves.toBe(false);
  });

  it('upsertBatch считает вставленные строки по RETURNING, а не по числу батчей', async () => {
    const { db } = recordingKysely([{ rows: [{ id: '1' }, { id: '2' }] }]);
    const repo = new PermissionHistoryKyselyRepository(db);

    await expect(
      repo.upsertBatch([makeRecord({ block_num: 100 }), makeRecord({ block_num: 101 })])
    ).resolves.toBe(2);
  });

  it('deleteAfterBlock возвращает число удалённых строк и не трогает rpc_seed', async () => {
    const { db, queries } = recordingKysely([{ affected: 3 }]);
    const repo = new PermissionHistoryKyselyRepository(db);

    await expect(repo.deleteAfterBlock(120)).resolves.toBe(3);
    expect(queries[0]!.sql).toContain('delete from "permission_history"');
    expect(queries[0]!.sql).toContain('"source" !=');
    expect(queries[0]!.parameters).toContain('rpc_seed');
  });
});
