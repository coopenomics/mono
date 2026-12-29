import { PermissionHistorySource } from '~/domain/document-verifier/enums/permission-history.enum';
import type { IPermissionHistoryRecord } from '~/domain/document-verifier/interfaces/permission-history.interface';
import { runPermissionHistoryBackfill } from '~/scripts/backfill-permission-history';

async function* toAsyncLines(lines: string[]): AsyncIterable<string> {
  for (const line of lines) yield line;
}

describe('backfill-permission-history', () => {
  const sampleLines = [
    JSON.stringify({
      username: 'member1',
      permission_name: 'active',
      parent: 'owner',
      threshold: 1,
      keys: [{ public_key: 'PUB_K1_AAA', weight: 1 }],
      accounts: [],
      waits: [],
      block_num: 101,
      block_time: '2026-01-10T10:00:00.000Z',
      is_deleted: false,
      event_id: 'ev1',
    }),
    JSON.stringify({
      username: 'foreign_user',
      permission_name: 'active',
      parent: 'owner',
      threshold: 1,
      keys: [{ public_key: 'PUB_K1_BBB', weight: 1 }],
      accounts: [],
      waits: [],
      block_num: 102,
      block_time: '2026-01-11T10:00:00.000Z',
      is_deleted: false,
      event_id: 'ev2',
    }),
    JSON.stringify({
      username: 'voskhod',
      permission_name: 'active',
      parent: 'owner',
      threshold: 1,
      keys: [{ public_key: 'PUB_K1_CCC', weight: 1 }],
      accounts: [],
      waits: [],
      block_num: 103,
      block_time: '2026-01-12T10:00:00.000Z',
      is_deleted: false,
      event_id: 'ev3',
    }),
  ];

  it('отбирает только аккаунты текущего кооператива, пишет source=backfill и очищает rpc_seed', async () => {
    const insertedRecords: IPermissionHistoryRecord[] = [];
    const deletedRpcSeedFor: string[] = [];

    const repository = {
      upsertBatch: jest.fn(async (batch: IPermissionHistoryRecord[]) => {
        insertedRecords.push(...batch);
        return batch.length;
      }),
      deleteRpcSeedForUsernames: jest.fn(async (usernames: string[]) => {
        deletedRpcSeedFor.push(...usernames);
        return usernames.length;
      }),
    };

    const summary = await runPermissionHistoryBackfill(toAsyncLines(sampleLines), repository, {
      coopAccounts: new Set(['voskhod', 'member1']),
      dryRun: false,
      batchSize: 1,
    });

    expect(summary).toEqual({
      totalRead: 3,
      matchedCoop: 2,
      inserted: 2,
      deletedRpcSeed: 2,
      affectedAccounts: 2,
      dryRun: false,
    });
    expect(insertedRecords.every((r) => r.source === PermissionHistorySource.BACKFILL)).toBe(true);
    expect(insertedRecords.map((r) => r.username)).toEqual(['member1', 'voskhod']);
    expect(deletedRpcSeedFor.sort()).toEqual(['member1', 'voskhod']);
  });

  it('в режиме --dry-run не изменяет базу и не удаляет rpc_seed', async () => {
    const repository = {
      upsertBatch: jest.fn(async () => 0),
      deleteRpcSeedForUsernames: jest.fn(async () => 0),
    };

    const summary = await runPermissionHistoryBackfill(toAsyncLines(sampleLines), repository, {
      coopAccounts: new Set(['member1']),
      dryRun: true,
      batchSize: 500,
    });

    expect(summary).toEqual({
      totalRead: 3,
      matchedCoop: 1,
      inserted: 1,
      deletedRpcSeed: 0,
      affectedAccounts: 1,
      dryRun: true,
    });
    expect(repository.upsertBatch).not.toHaveBeenCalled();
    expect(repository.deleteRpcSeedForUsernames).not.toHaveBeenCalled();
  });
});
