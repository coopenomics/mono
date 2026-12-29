import type { NativeDeltaEvent } from '@coopenomics/parser2';
import { PermissionHistorySource } from '~/domain/document-verifier/enums/permission-history.enum';
import type { IPermissionHistoryRecord } from '~/domain/document-verifier/interfaces/permission-history.interface';
import type { PermissionHistoryRepository } from '~/domain/document-verifier/repositories/permission-history.repository';
import { PermissionHistorySyncService } from '~/infrastructure/blockchain/services/permission-history-sync.service';
import type { CoopAccountRegistryService } from '~/infrastructure/blockchain/services/coop-account-registry.service';
import type { BlockchainService } from '~/infrastructure/blockchain/blockchain.service';
import type { ForkRegistryService } from '~/shared/sync/fork';
import type { ChainChangesService } from '~/infrastructure/blockchain/chain-changes.service';

const PUB_KEY = 'PUB_K1_6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV';

function makeHarness(coopAccounts: string[]) {
  const store: IPermissionHistoryRecord[] = [];
  const repository: jest.Mocked<PermissionHistoryRepository> = {
    upsert: jest.fn(async (record) => {
      const dup = store.some(
        (r) =>
          r.block_num === record.block_num &&
          r.username === record.username &&
          r.permission_name === record.permission_name
      );
      if (dup) return false;
      store.push(record);
      return true;
    }),
    upsertBatch: jest.fn(async (records) => {
      let inserted = 0;
      for (const rec of records) {
        if (await repository.upsert(rec)) inserted += 1;
      }
      return inserted;
    }),
    findAtTime: jest.fn(async (_username: string, _permissionName: string, _at: Date) => null),
    hasAnyForUsername: jest.fn(async (u) => store.some((r) => r.username === u)),
    findUsernamesWithoutHistory: jest.fn(async (list) =>
      list.filter((u) => !store.some((r) => r.username === u))
    ),
    deleteAfterBlock: jest.fn(async (blockNum) => {
      const before = store.length;
      for (let i = store.length - 1; i >= 0; i--) {
        if (store[i].block_num > blockNum && store[i].source !== PermissionHistorySource.RPC_SEED) {
          store.splice(i, 1);
        }
      }
      return before - store.length;
    }),
    deleteRpcSeedForUsernames: jest.fn(async (_usernames: string[]) => 0),
    getLatestBlock: jest.fn(async () => null),
    getCounts: jest.fn(async () => ({ indexed_accounts_count: 0, total_records_count: store.length })),
  };

  const coopSet = new Set(coopAccounts);
  const registry = {
    isCoopAccount: jest.fn(async (u: string) => coopSet.has(u)),
    registerAccount: jest.fn((u: string) => coopSet.add(u)),
    getAllAccounts: jest.fn(async () => [...coopSet]),
  } as unknown as CoopAccountRegistryService;

  const blockchain = {
    getAccount: jest.fn(async (u: string) =>
      u === 'member1'
        ? {
            account_name: 'member1',
            created: { toString: () => '2026-01-10T10:00:00.000', toJSON: () => '2026-01-10T10:00:00.000' },
            permissions: [
              {
                perm_name: { toString: () => 'active', toJSON: () => 'active' },
                parent: { toString: () => 'owner', toJSON: () => 'owner' },
                required_auth: { threshold: 1, keys: [{ key: PUB_KEY, weight: 1 }], accounts: [], waits: [] },
              },
            ],
          }
        : null
    ),
  } as unknown as BlockchainService;

  const forkRegistry = { register: jest.fn() } as unknown as ForkRegistryService;
  const logger = { setContext: jest.fn(), log: jest.fn(), warn: jest.fn() } as any;
  const chainChanges = { publishLocal: jest.fn(async () => undefined) } as unknown as ChainChangesService;

  const service = new PermissionHistorySyncService(
    repository,
    registry,
    blockchain,
    forkRegistry,
    logger,
    chainChanges
  );

  return { service, store, repository, registry, blockchain, forkRegistry, chainChanges };
}

function permissionDelta(overrides: Partial<NativeDeltaEvent> = {}): NativeDeltaEvent {
  return {
    kind: 'native-delta',
    event_id: 'chain:n:120:abcd:permission:member1:active',
    chain_id: 'chain',
    block_num: 120,
    block_time: '2026-06-01T12:00:00.000',
    block_id: 'abcd',
    table: 'permission',
    lookup_key: 'member1:active',
    present: true,
    data: {
      owner: 'member1',
      name: 'active',
      parent: 'owner',
      auth: { threshold: 1, keys: [{ key: PUB_KEY, weight: 1 }], accounts: [], waits: [] },
    },
    ...overrides,
  };
}

describe('PermissionHistorySyncService', () => {
  it('сохраняет native-delta permission аккаунта кооператива с нормализацией ключей и сигналом ленты', async () => {
    const { service, store, chainChanges } = makeHarness(['voskhod', 'member1']);
    const saved = await service.handleNativePermissionDelta(permissionDelta());

    expect(saved).toBe(true);
    expect(store).toHaveLength(1);
    expect(store[0]).toMatchObject({
      username: 'member1',
      permission_name: 'active',
      parent: 'owner',
      block_num: 120,
      is_deleted: false,
      source: PermissionHistorySource.LIVE,
      keys: [{ public_key: PUB_KEY, weight: 1 }],
    });
    expect(chainChanges.publishLocal).toHaveBeenCalledWith('permission_history', 'member1:active', {
      username: 'member1',
    });
  });

  it('игнорирует события чужих аккаунтов сети и genesis-записи без owner/name', async () => {
    const { service, store } = makeHarness(['voskhod']);

    expect(await service.handleNativePermissionDelta(permissionDelta())).toBe(false);
    expect(
      await service.handleNativePermissionDelta(
        permissionDelta({ data: { owner: '', name: '', auth: { threshold: 1, keys: [] } } })
      )
    ).toBe(false);
    expect(store).toHaveLength(0);
  });

  it('идемпотентно пропускает повторную доставку того же блока и разрешения', async () => {
    const { service, store } = makeHarness(['member1']);
    expect(await service.handleNativePermissionDelta(permissionDelta())).toBe(true);
    expect(await service.handleNativePermissionDelta(permissionDelta())).toBe(false);
    expect(store).toHaveLength(1);
  });

  it('откатывает записи выше точки форка и не затрагивает начальный снимок rpc_seed', async () => {
    const { service, store } = makeHarness(['member1']);
    await service.seedMissingAccounts();
    await service.handleNativePermissionDelta(permissionDelta({ block_num: 100 }));
    await service.handleNativePermissionDelta(permissionDelta({ block_num: 150 }));

    await service.handleFork(120);

    expect(store.map((r) => ({ block: r.block_num, source: r.source }))).toEqual([
      { block: 0, source: PermissionHistorySource.RPC_SEED },
      { block: 100, source: PermissionHistorySource.LIVE },
    ]);
  });

  it('загружает начальный снимок rpc_seed для аккаунтов без истории и пропускает отсутствующие в цепи', async () => {
    const { service, store } = makeHarness(['member1', 'pending_candidate']);
    const count = await service.seedMissingAccounts();

    expect(count).toBe(1);
    expect(store).toHaveLength(1);
    expect(store[0]).toMatchObject({
      username: 'member1',
      permission_name: 'active',
      parent: 'owner',
      block_num: 0,
      block_time: new Date('2026-01-10T10:00:00.000Z'),
      source: PermissionHistorySource.RPC_SEED,
    });
  });
});
