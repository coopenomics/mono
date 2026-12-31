import {
  COMPATIBILITY_MANIFEST_SCHEMA_VERSION,
  edgeIdOf,
  edgeKeyOf,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type CompatibilityManifest,
  type WellKnownIntercoopDescriptor,
} from '@coopenomics/intercoop';
import type { INotificationPort } from '@coopenomics/innercoop';
import { DiscoveryAttestationService } from '~/application/intercoop/services/discovery-attestation.service';
import type { CompatibilityManifestService } from '~/application/intercoop/services/compatibility-manifest.service';
import type { IIntercoopAppsCatalogPort } from '~/application/intercoop/ports/intercoop-apps-catalog.port';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type { BlockchainPort } from '~/domain/common/ports/blockchain.port';
import type { VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import type { UserRepository } from '~/domain/user/repositories/user.repository';
import type { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';

const PEER_CHAIN = 'b'.repeat(64);
const PEER_ACCOUNT = 'coopbeta';
const EDGE_KEY = edgeKeyOf(PEER_CHAIN, PEER_ACCOUNT);
const HASH_REG = '1'.repeat(64);
const HASH_SOV = '2'.repeat(64);
const HASH_MKT = '3'.repeat(64);
const MANIFEST_HASH = 'c'.repeat(64);

const TEST_MANIFEST: CompatibilityManifest = {
  schema_version: COMPATIBILITY_MANIFEST_SCHEMA_VERSION,
  version: 1,
  published_at: '2026-12-30T10:00:00.000Z',
  protocol_min: 1,
  protocol_max: 1,
  jurisdictions: {
    RU: {
      jurisdiction: 'RU',
      allowed_units: ['RUB'],
      core_contracts: {
        registrator: { allowed_code_hashes: [HASH_REG] },
        soviet: { allowed_code_hashes: [HASH_SOV] },
      },
    },
  },
  apps: {
    marketplace: {
      app: 'marketplace',
      allowed_dto_versions: ['1.0'],
      contracts: {
        marketplace: { allowed_code_hashes: [HASH_MKT] },
      },
    },
  },
};

function makeLink(overrides?: {
  status?: IntercoopLinkStatus;
  unreachable_since?: Date | null;
  enabled_apps?: string[];
}): IntercoopLinkDomainEntity {
  const status = overrides?.status ?? IntercoopLinkStatus.ACTIVE;
  return new IntercoopLinkDomainEntity(
    {
      _id: 'link-1',
      status,
      present: true,
      block_num: 10,
      endpoint_url: 'https://peer.coop.example',
      peer_rpc_url: 'https://rpc.peer.coop.example',
      unreachable_since: overrides?.unreachable_since ?? null,
    },
    {
      link_id: edgeIdOf(EDGE_KEY),
      coopname: 'voskhod',
      edge_key: EDGE_KEY,
      peer_chain_id: PEER_CHAIN,
      peer_account: PEER_ACCOUNT,
      blockchain_status: status === IntercoopLinkStatus.DEGRADED ? 2 : 1,
      manifest_mode: IntercoopManifestMode.ANO_SIGNED,
      manifest_hash: MANIFEST_HASH,
      protocol_min: 1,
      protocol_max: 1,
      outbound_balance: '0.0000 RUB',
      inbound_balance: '0.0000 RUB',
      open_balance_limit: '10000.0000 RUB',
      decayed_clearing_vol: '0',
      decay_updated_at: null,
      ledger_chain_hash: '0'.repeat(64),
      ledger_seq: '0',
      last_reconcile_hash: '0'.repeat(64),
      last_reconcile_at: null,
      enabled_apps: overrides?.enabled_apps ?? ['marketplace'],
    },
  );
}

const VALID_DESCRIPTOR: WellKnownIntercoopDescriptor = {
  protocol_min: 1,
  protocol_max: 1,
  chain_id: PEER_CHAIN,
  account: PEER_ACCOUNT,
  public_rpc_url: 'https://rpc.peer.coop.example',
  api_base_url: 'https://peer.coop.example',
  manifest_mode: IntercoopManifestMode.ANO_SIGNED,
  manifest_hash: MANIFEST_HASH,
  apps: [{ app: 'marketplace', dto_versions: ['1.0'] }],
  organization: { short_name: 'PK Beta', country: 'RU' },
};

describe('DiscoveryAttestationService (degraded ↔ active, FR14, NFR12, NFR19)', () => {
  let multiChainClient: jest.Mocked<Pick<MultiChainReadClient, 'getInfo' | 'getCodeHash' | 'getTableRows'>>;
  let manifestService: jest.Mocked<Pick<CompatibilityManifestService, 'resolveManifestForLink' | 'verifyLevel1Contracts' | 'verifyLevel2App'>>;
  let linkRepo: jest.Mocked<Pick<IntercoopLinkRepository, 'findByStatuses' | 'updateOffchainMeta'>>;
  let blockchain: jest.Mocked<Pick<BlockchainPort, 'initialize' | 'transact'>>;
  let vault: jest.Mocked<Pick<VaultDomainService, 'getWif'>>;
  let userRepo: jest.Mocked<Pick<UserRepository, 'findByRoles'>>;
  let notifications: jest.Mocked<Pick<INotificationPort, 'notify'>>;
  let appsCatalog: jest.Mocked<IIntercoopAppsCatalogPort>;
  let logger: jest.Mocked<Pick<WinstonLoggerService, 'setContext' | 'warn' | 'log' | 'debug' | 'error'>>;
  let service: DiscoveryAttestationService;

  beforeEach(() => {
    multiChainClient = {
      getInfo: jest.fn().mockResolvedValue({
        chain_id: PEER_CHAIN,
        head_block_num: 120,
        last_irreversible_block_num: 100,
        head_block_time: '2026-12-30T10:00:00.000Z',
      }),
      getCodeHash: jest.fn(async (_chain, contract) => {
        if (contract === 'registrator') return HASH_REG;
        if (contract === 'soviet') return HASH_SOV;
        if (contract === 'marketplace') return HASH_MKT;
        return null;
      }),
      getTableRows: jest.fn().mockResolvedValue({ rows: [], more: false }),
    };

    manifestService = {
      resolveManifestForLink: jest.fn().mockResolvedValue({
        manifest: TEST_MANIFEST,
        manifest_hash: MANIFEST_HASH,
      }),
      verifyLevel1Contracts: jest.fn((params) => {
        if (params.actualCodeHashes.soviet !== HASH_SOV) {
          return { ok: false, reasonCode: IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED };
        }
        return { ok: true };
      }),
      verifyLevel2App: jest.fn((params) => {
        if (params.actualAppCodeHashes.marketplace !== HASH_MKT) {
          return { ok: false, reasonCode: IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED };
        }
        return { ok: true };
      }),
    };

    linkRepo = {
      findByStatuses: jest.fn().mockResolvedValue([]),
      updateOffchainMeta: jest.fn().mockResolvedValue(undefined),
    };

    blockchain = {
      initialize: jest.fn(),
      transact: jest.fn().mockResolvedValue({}),
    };

    vault = {
      getWif: jest.fn().mockResolvedValue('5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'),
    };

    userRepo = {
      findByRoles: jest.fn().mockResolvedValue([
        {
          username: 'chairman1',
          email: 'chair@coop.example',
          is_email_verified: true,
          subscriber_id: 'sub-chair-1',
        },
      ] as unknown as Awaited<ReturnType<UserRepository['findByRoles']>>),
    };

    notifications = {
      notify: jest.fn().mockResolvedValue({ acknowledged: true, outboxIds: ['out-1'] }),
    };

    appsCatalog = {
      listFederationApps: jest.fn().mockReturnValue([{ app: 'marketplace', dto_versions: ['1.0'] }]),
      getFederationApp: jest.fn((app) =>
        app === 'marketplace' ? { app: 'marketplace', dto_versions: ['1.0'] } : null,
      ),
    };

    logger = {
      setContext: jest.fn(),
      warn: jest.fn(),
      log: jest.fn(),
      debug: jest.fn(),
      error: jest.fn(),
    };

    service = new DiscoveryAttestationService(
      multiChainClient as unknown as MultiChainReadClient,
      manifestService as unknown as CompatibilityManifestService,
      linkRepo as unknown as IntercoopLinkRepository,
      blockchain as unknown as BlockchainPort,
      vault as unknown as VaultDomainService,
      userRepo as unknown as UserRepository,
      logger as unknown as WinstonLoggerService,
      notifications as unknown as INotificationPort,
      appsCatalog,
    );
  });

  it('переводит ребро в degraded и уведомляет председателя при расхождении get_code_hash', async () => {
    jest.spyOn(service, 'discoverPeer').mockResolvedValue(VALID_DESCRIPTOR);
    multiChainClient.getCodeHash.mockImplementation(async (_chain, contract) => {
      if (contract === 'soviet') return '9'.repeat(64);
      if (contract === 'registrator') return HASH_REG;
      return HASH_MKT;
    });

    const result = await service.evaluateAndSyncLinkHealth(makeLink());

    expect(result.changed).toBe(true);
    expect(result.next_status).toBe(IntercoopLinkStatus.DEGRADED);
    expect(result.reason_code).toBe(IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED);
    expect(blockchain.transact).toHaveBeenCalledWith(
      expect.objectContaining({
        account: 'intercoop',
        name: 'setdegraded',
        data: expect.objectContaining({
          edge_key: EDGE_KEY,
          degraded: true,
          reason_code: IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED,
        }),
      }),
    );
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('не переводит в degraded при недоступности < 5 мин, но переводит после > 5 мин', async () => {
    jest
      .spyOn(service, 'discoverPeer')
      .mockRejectedValue(new IntercoopError(IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE, 'timeout'));

    const t0 = 1_700_000_000_000;
    // Первый сбой — только фиксирует unreachable_since
    const first = await service.evaluateAndSyncLinkHealth(makeLink({ unreachable_since: null }), t0);
    expect(first.changed).toBe(false);
    expect(first.next_status).toBe(IntercoopLinkStatus.ACTIVE);
    expect(blockchain.transact).not.toHaveBeenCalled();
    expect(linkRepo.updateOffchainMeta).toHaveBeenCalledWith(EDGE_KEY, {
      unreachable_since: new Date(t0),
    });

    // Через 301 с (> 5 мин) — перевод в degraded + уведомление председателя
    const second = await service.evaluateAndSyncLinkHealth(
      makeLink({ unreachable_since: new Date(t0) }),
      t0 + 301_000,
    );
    expect(second.changed).toBe(true);
    expect(second.next_status).toBe(IntercoopLinkStatus.DEGRADED);
    expect(second.reason_code).toBe(IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE);
    expect(blockchain.transact).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('автоматически возвращает ребро из degraded в active после восстановления', async () => {
    jest.spyOn(service, 'discoverPeer').mockResolvedValue(VALID_DESCRIPTOR);

    const degradedLink = makeLink({
      status: IntercoopLinkStatus.DEGRADED,
      unreachable_since: new Date(Date.now() - 600_000),
    });
    const result = await service.evaluateAndSyncLinkHealth(degradedLink);

    expect(result.changed).toBe(true);
    expect(result.previous_status).toBe(IntercoopLinkStatus.DEGRADED);
    expect(result.next_status).toBe(IntercoopLinkStatus.ACTIVE);
    expect(blockchain.transact).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'setdegraded',
        data: expect.objectContaining({
          edge_key: EDGE_KEY,
          degraded: false,
          reason_code: 'RECOVERED',
        }),
      }),
    );
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('деградирует ребро, если discovery-дескриптор принадлежит другому узлу', async () => {
    jest.spyOn(service, 'discoverPeer').mockResolvedValue({
      ...VALID_DESCRIPTOR,
      account: 'coopomega',
    });

    const result = await service.evaluateAndSyncLinkHealth(makeLink());
    expect(result.changed).toBe(true);
    expect(result.next_status).toBe(IntercoopLinkStatus.DEGRADED);
    expect(result.reason_code).toBe(IntercoopErrorCode.INTERCOOP_INVALID_PEER);
    expect(blockchain.transact).toHaveBeenCalledTimes(1);
  });

  it('не деградирует ребро сразу при недоступности RPC проверки хэшей, а ждёт порог 5 минут', async () => {
    jest.spyOn(service, 'discoverPeer').mockResolvedValue(VALID_DESCRIPTOR);
    multiChainClient.getCodeHash.mockRejectedValue(
      new IntercoopError(IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE, 'rpc down'),
    );

    const t0 = 1_700_000_000_000;
    const first = await service.evaluateAndSyncLinkHealth(makeLink({ unreachable_since: null }), t0);
    expect(first.changed).toBe(false);
    expect(first.next_status).toBe(IntercoopLinkStatus.ACTIVE);
    expect(blockchain.transact).not.toHaveBeenCalled();
    expect(linkRepo.updateOffchainMeta).toHaveBeenCalledWith(EDGE_KEY, { unreachable_since: new Date(t0) });

    const second = await service.evaluateAndSyncLinkHealth(
      makeLink({ unreachable_since: new Date(t0) }),
      t0 + 301_000,
    );
    expect(second.changed).toBe(true);
    expect(second.next_status).toBe(IntercoopLinkStatus.DEGRADED);
    expect(second.reason_code).toBe(IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE);
    expect(blockchain.transact).toHaveBeenCalledTimes(1);
  });

  it('проверяет взаимное членство между разными подсетями через read-only get_table_rows', async () => {
    multiChainClient.getTableRows
      .mockResolvedValueOnce({ rows: [{ username: PEER_ACCOUNT, status: 'accepted' }], more: false })
      .mockResolvedValueOnce({ rows: [{ username: 'voskhod', status: 'accepted' }], more: false });

    const membership = await service.checkMutualMembership(PEER_CHAIN, PEER_ACCOUNT, 'https://rpc.peer.coop.example');
    expect(membership.isMutual).toBe(true);
    expect(membership.sameChain).toBe(false);
  });

  it('MultiChainReadClient.getLinkRow сверяет полное 256-битное равенство edge_key при чтении по edgeIdOf', async () => {
    const client = new MultiChainReadClient(logger as unknown as WinstonLoggerService);
    const getRowsSpy = jest.spyOn(client, 'getTableRows');

    // Совпадающий 256-битный edge_key → возвращает строку
    getRowsSpy.mockResolvedValueOnce({
      rows: [{ id: edgeIdOf(EDGE_KEY), edge_key: EDGE_KEY, peer_account: PEER_ACCOUNT }],
      more: false,
    });
    const found = await client.getLinkRow(PEER_CHAIN, 'voskhod', EDGE_KEY, 'https://rpc.peer.coop.example');
    expect(found?.edge_key).toBe(EDGE_KEY);
    expect(getRowsSpy).toHaveBeenCalledWith(
      PEER_CHAIN,
      expect.objectContaining({
        lower_bound: edgeIdOf(EDGE_KEY),
        upper_bound: edgeIdOf(EDGE_KEY),
        limit: 1,
      }),
      'https://rpc.peer.coop.example',
    );

    // Коллизия 64-битного id, но другой 256-битный edge_key → строго null
    getRowsSpy.mockResolvedValueOnce({
      rows: [{ id: edgeIdOf(EDGE_KEY), edge_key: 'f'.repeat(64), peer_account: 'othercoop' }],
      more: false,
    });
    const collided = await client.getLinkRow(PEER_CHAIN, 'voskhod', EDGE_KEY, 'https://rpc.peer.coop.example');
    expect(collided).toBeNull();
  });

  it('MultiChainReadClient использует переданный RPC только на один вызов и не подменяет пул цепи', async () => {
    const client = new MultiChainReadClient(logger as unknown as WinstonLoggerService);
    client.registerRpcUrl(PEER_CHAIN, 'https://trusted.rpc.example');

    const fetchWithTimeout = jest
      .spyOn(client as unknown as { fetchWithTimeout: (...args: unknown[]) => Promise<Response> }, 'fetchWithTimeout')
      .mockResolvedValue(
        new Response(JSON.stringify({ account_name: 'soviet', code_hash: HASH_SOV.toUpperCase() }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

    const hash = await client.getCodeHash(PEER_CHAIN, 'soviet', 'https://other.rpc.example');
    expect(hash).toBe(HASH_SOV);
    expect(client.getRegisteredRpcUrl(PEER_CHAIN)).toBe('https://trusted.rpc.example');
    expect(fetchWithTimeout).toHaveBeenCalledWith(
      'https://other.rpc.example/v1/chain/get_code_hash',
      expect.anything(),
    );

    fetchWithTimeout.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    await expect(client.getCodeHash(PEER_CHAIN, 'soviet')).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
      retryable: true,
    });
  });

  it('attestPeerLevel1 отклоняет подменённый RPC с чужим chain_id до чтения get_code_hash', async () => {
    multiChainClient.getInfo.mockResolvedValueOnce({
      chain_id: 'f'.repeat(64),
      head_block_num: 120,
      last_irreversible_block_num: 100,
      head_block_time: '2026-12-30T10:00:00.000Z',
    });

    const result = await service.attestPeerLevel1({
      peerChainId: PEER_CHAIN,
      peerRpcUrl: 'https://spoofed.rpc.example',
      manifestMode: IntercoopManifestMode.ANO_SIGNED,
      manifestHash: MANIFEST_HASH,
      protocolMin: 1,
      protocolMax: 1,
    });

    expect(result.ok).toBe(false);
    expect(result.reasonCode).toBe(IntercoopErrorCode.INTERCOOP_INVALID_PEER);
    expect(multiChainClient.getCodeHash).not.toHaveBeenCalled();
  });

  it('не шлёт ложное уведомление председателю, если отсутствует active WIF для setdegraded', async () => {
    jest.spyOn(service, 'discoverPeer').mockResolvedValue(VALID_DESCRIPTOR);
    multiChainClient.getCodeHash.mockImplementation(async (_chain, contract) => {
      if (contract === 'soviet') return '9'.repeat(64);
      if (contract === 'registrator') return HASH_REG;
      return HASH_MKT;
    });
    vault.getWif.mockResolvedValueOnce(null);

    const result = await service.evaluateAndSyncLinkHealth(makeLink());
    expect(result.changed).toBe(false);
    expect(result.next_status).toBe(IntercoopLinkStatus.ACTIVE);
    expect(blockchain.transact).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('не снимает DEGRADED при плановой переаттестации, если есть неразрешённый INTERCOOP_LEDGER_HASH_MISMATCH', async () => {
    const reconciliationRepo = {
      hasUnresolvedMismatch: jest.fn().mockResolvedValue(true),
    };
    const serviceWithReconcile = new DiscoveryAttestationService(
      multiChainClient as never,
      manifestService as never,
      linkRepo as never,
      blockchain as never,
      vault as never,
      userRepo as never,
      logger as never,
      notifications as never,
      appsCatalog,
      null,
      reconciliationRepo as never,
    );
    jest.spyOn(serviceWithReconcile, 'discoverPeer').mockResolvedValue(VALID_DESCRIPTOR);
    multiChainClient.getCodeHash.mockImplementation(async (_chain, contract) => {
      if (contract === 'soviet') return HASH_SOV;
      if (contract === 'registrator') return HASH_REG;
      return HASH_MKT;
    });

    const degradedLink = makeLink({ status: IntercoopLinkStatus.DEGRADED });
    degradedLink.degraded_reason = IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH;

    const result = await serviceWithReconcile.evaluateAndSyncLinkHealth(degradedLink);
    expect(result.changed).toBe(false);
    expect(result.next_status).toBe(IntercoopLinkStatus.DEGRADED);
    expect(result.reason_code).toBe(IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH);
    expect(blockchain.transact).not.toHaveBeenCalled();
    expect(linkRepo.updateOffchainMeta).toHaveBeenCalledWith(
      EDGE_KEY,
      expect.not.objectContaining({ degraded_reason: null }),
    );
  });
});
