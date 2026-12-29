import { BadRequestException } from '@nestjs/common';
import { PrivateKey } from '@wharfkit/antelope';
import { DocumentVerifierService } from '~/application/document/services/document-verifier.service';
import {
  PermissionHistorySource,
  PermissionIndexSyncStatus,
  PermissionKeyCheckStatus,
} from '~/domain/document-verifier/enums/permission-history.enum';
import type { IPermissionHistoryRecord } from '~/domain/document-verifier/interfaces/permission-history.interface';
import type { PermissionHistoryRepository } from '~/domain/document-verifier/repositories/permission-history.repository';
import type {
  IPermissionIndexSnapshot,
  PermissionIndexStatusService,
} from '~/infrastructure/blockchain/services/permission-index-status.service';

const PRIV = PrivateKey.from('5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3');
const PUB_MODERN = PRIV.toPublic().toString();
const PUB_LEGACY = PRIV.toPublic().toLegacyString();
const OTHER_PUB = PrivateKey.generate('K1').toPublic().toString();

function makeService(opts: {
  record?: IPermissionHistoryRecord | null;
  hasAny?: boolean;
  indexStatus?: Partial<IPermissionIndexSnapshot>;
}) {
  const repository = {
    findAtTime: jest.fn(async () => opts.record ?? null),
    hasAnyForUsername: jest.fn(async () => opts.hasAny ?? Boolean(opts.record)),
  } as unknown as PermissionHistoryRepository;

  const snapshot: IPermissionIndexSnapshot = {
    status: PermissionIndexSyncStatus.SYNCED,
    head_block: 5000,
    head_block_time: '2026-06-10T12:00:00.000Z',
    current_block: 5000,
    current_block_time: '2026-06-10T12:00:00.000Z',
    stream_lag: 0,
    indexed_accounts_count: 10,
    total_records_count: 25,
    ...opts.indexStatus,
  };

  const indexStatusService = {
    getStatus: jest.fn(async () => snapshot),
  } as unknown as PermissionIndexStatusService;

  return new DocumentVerifierService(repository, indexStatusService);
}

describe('DocumentVerifierService (C6)', () => {
  it('подтверждает ключ в формате EOS... против записи в формате PUB_K1_... (и наоборот)', async () => {
    const service = makeService({
      record: {
        username: 'member1',
        permission_name: 'active',
        parent: 'owner',
        threshold: 1,
        keys: [{ public_key: PUB_LEGACY, weight: 1 }],
        accounts: [],
        waits: [],
        block_num: 1000,
        block_time: new Date('2026-05-01T10:00:00.000Z'),
        is_deleted: false,
        source: PermissionHistorySource.LIVE,
        event_id: 'ev1',
      },
    });

    const result = await service.checkPermissionKey({
      username: 'member1',
      public_key: PUB_MODERN,
      at: '2026-06-01T10:00:00.000Z',
    });

    expect(result.status).toBe(PermissionKeyCheckStatus.CHECKED);
    expect(result.active).toBe(true);
    expect(result.last_known_block).toBe(1000);
  });

  it('возвращает CHECKED + active=false, если действовал другой ключ или разрешение удалено', async () => {
    const serviceWrongKey = makeService({
      record: {
        username: 'member1',
        permission_name: 'active',
        parent: 'owner',
        threshold: 1,
        keys: [{ public_key: OTHER_PUB, weight: 1 }],
        accounts: [],
        waits: [],
        block_num: 1000,
        block_time: new Date('2026-05-01T10:00:00.000Z'),
        is_deleted: false,
        source: PermissionHistorySource.LIVE,
        event_id: null,
      },
    });
    const resWrong = await serviceWrongKey.checkPermissionKey({
      username: 'member1',
      public_key: PUB_MODERN,
      at: '2026-06-01T10:00:00.000Z',
    });
    expect(resWrong.status).toBe(PermissionKeyCheckStatus.CHECKED);
    expect(resWrong.active).toBe(false);

    const serviceDeleted = makeService({
      record: {
        username: 'member1',
        permission_name: 'active',
        parent: 'owner',
        threshold: 1,
        keys: [{ public_key: PUB_MODERN, weight: 1 }],
        accounts: [],
        waits: [],
        block_num: 1000,
        block_time: new Date('2026-05-01T10:00:00.000Z'),
        is_deleted: true,
        source: PermissionHistorySource.LIVE,
        event_id: null,
      },
    });
    const resDeleted = await serviceDeleted.checkPermissionKey({
      username: 'member1',
      public_key: PUB_MODERN,
      at: '2026-06-01T10:00:00.000Z',
    });
    expect(resDeleted.status).toBe(PermissionKeyCheckStatus.CHECKED);
    expect(resDeleted.active).toBe(false);
  });

  it('возвращает NOT_INDEXED, если аккаунт отсутствует в локальном индексе', async () => {
    const service = makeService({ record: null, hasAny: false });
    const res = await service.checkPermissionKey({
      username: 'outsider',
      public_key: PUB_MODERN,
      at: '2026-06-01T10:00:00.000Z',
    });

    expect(res.status).toBe(PermissionKeyCheckStatus.NOT_INDEXED);
    expect(res.active).toBe(false);
  });

  it('возвращает BEYOND_INDEX, когда индекс отстаёт и момент подписи позже границы обработки', async () => {
    const service = makeService({
      record: {
        username: 'member1',
        permission_name: 'active',
        parent: 'owner',
        threshold: 1,
        keys: [{ public_key: PUB_MODERN, weight: 1 }],
        accounts: [],
        waits: [],
        block_num: 900,
        block_time: new Date('2026-05-01T10:00:00.000Z'),
        is_deleted: false,
        source: PermissionHistorySource.LIVE,
        event_id: null,
      },
      indexStatus: {
        status: PermissionIndexSyncStatus.LAGGING,
        current_block: 1000,
        current_block_time: '2026-05-15T00:00:00.000Z',
        stream_lag: 42,
      },
    });

    const res = await service.checkPermissionKey({
      username: 'member1',
      public_key: PUB_MODERN,
      at: '2026-06-01T10:00:00.000Z',
    });

    expect(res.status).toBe(PermissionKeyCheckStatus.BEYOND_INDEX);
    expect(res.active).toBe(false);
    expect(res.synced_to_block).toBe(1000);
    expect(res.synced_to_time).toBe('2026-05-15T00:00:00.000Z');
  });

  it('возвращает BEYOND_INDEX для подписи позже времени головы цепи в синхронизированном индексе', async () => {
    const service = makeService({
      record: {
        username: 'member1',
        permission_name: 'active',
        parent: 'owner',
        threshold: 1,
        keys: [{ public_key: PUB_MODERN, weight: 1 }],
        accounts: [],
        waits: [],
        block_num: 900,
        block_time: new Date('2026-05-01T10:00:00.000Z'),
        is_deleted: false,
        source: PermissionHistorySource.LIVE,
        event_id: null,
      },
      indexStatus: {
        status: PermissionIndexSyncStatus.SYNCED,
        stream_lag: 0,
        current_block: 4000,
        current_block_time: '2026-06-09T00:00:00.000Z',
        head_block: 5000,
        head_block_time: '2026-06-10T12:00:00.000Z',
      },
    });

    const res = await service.checkPermissionKey({
      username: 'member1',
      public_key: PUB_MODERN,
      at: '2026-06-10T12:01:00.000Z',
    });

    expect(res.status).toBe(PermissionKeyCheckStatus.BEYOND_INDEX);
    expect(res.active).toBe(false);
    expect(res.synced_to_block).toBe(5000);
    expect(res.synced_to_time).toBe('2026-06-10T12:00:00.000Z');
  });

  it('возвращает BEYOND_INDEX при малом лаге потока, если подпись позже обработанного блока', async () => {
    const service = makeService({
      record: {
        username: 'member1',
        permission_name: 'active',
        parent: 'owner',
        threshold: 1,
        keys: [{ public_key: PUB_MODERN, weight: 1 }],
        accounts: [],
        waits: [],
        block_num: 900,
        block_time: new Date('2026-05-01T10:00:00.000Z'),
        is_deleted: false,
        source: PermissionHistorySource.LIVE,
        event_id: null,
      },
      indexStatus: {
        status: PermissionIndexSyncStatus.SYNCED,
        stream_lag: 5,
        current_block: 4000,
        current_block_time: '2026-06-09T00:00:00.000Z',
        head_block: 5000,
        head_block_time: '2026-06-10T12:00:00.000Z',
      },
    });

    const res = await service.checkPermissionKey({
      username: 'member1',
      public_key: PUB_MODERN,
      at: '2026-06-09T01:00:00.000Z',
    });

    expect(res.status).toBe(PermissionKeyCheckStatus.BEYOND_INDEX);
    expect(res.synced_to_block).toBe(4000);
    expect(res.synced_to_time).toBe('2026-06-09T00:00:00.000Z');
  });

  it('отклоняет некорректную дату подписи', async () => {
    const service = makeService({ record: null, hasAny: false });
    await expect(
      service.checkPermissionKey({
        username: 'member1',
        public_key: PUB_MODERN,
        at: 'not-a-date',
      })
    ).rejects.toThrow(BadRequestException);
  });
});
