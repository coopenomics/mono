import { performance } from 'node:perf_hooks';
import { PrivateKey } from '@wharfkit/antelope';
import {
  edgeKeyOf,
  formatNodeId,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type LinkStateAnnouncement,
  type LinkStateNeighbor,
} from '@coopenomics/intercoop';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import type { ChangelogOutboxService } from '~/application/intercoop/services/changelog-outbox.service';
import { GraphRouterService } from '~/application/intercoop/services/graph-router.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type {
  IntercoopGraphStateItem,
  IntercoopGraphStateRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { IntercoopPeerSignatureVerifier } from '~/infrastructure/intercoop/crypto/intercoop-peer-signature.verifier';
import { signLinkStateAnnouncement } from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import type { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import {
  computeEdgeScore,
  decayApply,
  DEFAULT_CLEARING_HALF_LIFE_SEC,
} from '~/infrastructure/intercoop/math/intercoop-clearing-math.util';
import type { PermissionKeyCache } from '~/infrastructure/intercoop/redis/intercoop-redis.stores';
import type { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';

const CHAIN_LOCAL = config.blockchain.id.toLowerCase();
const COOP_LOCAL = config.coopname.toLowerCase();
const CHAIN_2 = '2'.repeat(64);
const CHAIN_3 = '3'.repeat(64);

function makeDirectLink(params: {
  peerChain: string;
  peerAccount: string;
  status?: IntercoopLinkStatus;
  enabledApps?: string[];
  outbound?: string;
  inbound?: string;
  decayedClearingVol?: string;
  decayUpdatedAt?: string | null;
}): IntercoopLinkDomainEntity {
  return new IntercoopLinkDomainEntity(
    {
      _id: `link-${params.peerAccount}`,
      status: params.status ?? IntercoopLinkStatus.ACTIVE,
      present: true,
    },
    {
      link_id: '1',
      coopname: COOP_LOCAL,
      edge_key: edgeKeyOf(params.peerChain, params.peerAccount),
      peer_chain_id: params.peerChain,
      peer_account: params.peerAccount,
      blockchain_status: 1,
      manifest_mode: IntercoopManifestMode.ANO_SIGNED,
      manifest_hash: 'a'.repeat(64),
      protocol_min: 1,
      protocol_max: 1,
      outbound_balance: params.outbound ?? '0.0000 RUB',
      inbound_balance: params.inbound ?? '0.0000 RUB',
      open_balance_limit: '500000.0000 RUB',
      decayed_clearing_vol: params.decayedClearingVol ?? '0',
      decay_updated_at: params.decayUpdatedAt ?? null,
      ledger_chain_hash: '0'.repeat(64),
      ledger_seq: '0',
      last_reconcile_hash: '0'.repeat(64),
      last_reconcile_at: null,
      enabled_apps: params.enabledApps ?? ['marketplace'],
    },
  );
}

function createGraphStateRepo(initial: IntercoopGraphStateItem[] = []): IntercoopGraphStateRepository & {
  items: Map<string, IntercoopGraphStateItem>;
} {
  const items = new Map<string, IntercoopGraphStateItem>();
  for (const item of initial) {
    items.set(formatNodeId(item.node_chain_id, item.node_account), item);
  }

  return {
    items,
    async findNode(chainId, account) {
      return items.get(formatNodeId(chainId, account)) ?? null;
    },
    async findAllActive(now = new Date()) {
      return [...items.values()].filter((item) => item.expires_at.getTime() > now.getTime());
    },
    async upsertIfNewer(item) {
      const key = formatNodeId(item.node_chain_id, item.node_account);
      const existing = items.get(key);
      if (existing && BigInt(item.seq) <= BigInt(existing.seq)) {
        return false;
      }
      items.set(key, { ...item, updated_at: new Date() });
      return true;
    },
    async deleteExpired(now = new Date()) {
      let removed = 0;
      for (const [key, value] of items.entries()) {
        if (value.expires_at.getTime() <= now.getTime()) {
          items.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
  };
}

function makeStateItem(
  chainId: string,
  account: string,
  neighbors: LinkStateNeighbor[],
  seq = '1',
  nowMs = Date.now(),
): IntercoopGraphStateItem {
  return {
    node_chain_id: chainId,
    node_account: account,
    seq,
    neighbors,
    signature: 'SIG_K1_stub',
    announced_at: new Date(nowMs),
    expires_at: new Date(nowMs + 86_400_000),
    updated_at: new Date(nowMs),
  };
}

describe('GraphRouterService — LinkState, Score(W_clear, Δ_net), failover и NFR3 (< 50 мс)', () => {
  const localPriv = PrivateKey.generate('K1');
  const peerPriv = PrivateKey.generate('K1');

  const mockLogger = {
    setContext: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as WinstonLoggerService;

  const mockOutbox = {
    publishLocal: jest.fn().mockResolvedValue({ seq: '1' }),
  } as unknown as ChangelogOutboxService;

  const mockHttpClient = {
    resolveSigningWif: jest.fn().mockResolvedValue(localPriv.toWif()),
  } as unknown as IntercoopHttpClient;

  beforeEach(() => {
    jest.clearAllMocks();
    (mockHttpClient.resolveSigningWif as jest.Mock).mockResolvedValue(localPriv.toWif());
  });

  it('Q32 decayApply совпадает с C++ decay.hpp, а Score(e, A) точно считает W_clear(e, t) + α·Δ_net(e, A)', () => {
    // Ключевые точки из static_assert в components/contracts/cpp/lib/core/intercoop/decay.hpp
    expect(decayApply(1_000_000n, 0n)).toBe(1_000_000n);
    expect(decayApply(1_000_000n, DEFAULT_CLEARING_HALF_LIFE_SEC)).toBe(500_000n);
    expect(decayApply(1_000_000n, 2n * DEFAULT_CLEARING_HALF_LIFE_SEC)).toBe(250_000n);
    expect(decayApply(1_000_000n, 64n * DEFAULT_CLEARING_HALF_LIFE_SEC)).toBe(0n);

    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
    const ninetyDaysAgo = new Date(nowMs - Number(DEFAULT_CLEARING_HALF_LIFE_SEC) * 1000).toISOString();

    const link = makeDirectLink({
      peerChain: CHAIN_2,
      peerAccount: 'syscoop',
      decayedClearingVol: '1000000000', // 100 000.0000 RUB
      decayUpdatedAt: ninetyDaysAgo, // ровно 1 период полураспада -> W_clear = 500 000 000
      inbound: '20000.0000 RUB', // 200 000 000
      outbound: '5000.0000 RUB', // 50 000 000 -> net = 150 000 000
    });

    // A = 10 000 RUB <= net (15 000 RUB) -> Δ_net = 100 000 000
    const res1 = computeEdgeScore({
      link,
      amount: { amount: '10000.0000', unit: 'RUB' },
      alpha: 1,
      halfLifeSec: DEFAULT_CLEARING_HALF_LIFE_SEC,
      nowMs,
    });
    expect(res1.w_clear).toBe(500_000_000n);
    expect(res1.delta_net).toBe(100_000_000n);
    expect(res1.score).toBe(600_000_000n);

    // A = 25 000 RUB > net (15 000 RUB) -> Δ_net ограничено net = 150 000 000
    const res2 = computeEdgeScore({
      link,
      amount: { amount: '25000.0000', unit: 'RUB' },
      alpha: 2,
      halfLifeSec: DEFAULT_CLEARING_HALF_LIFE_SEC,
      nowMs,
    });
    expect(res2.delta_net).toBe(150_000_000n);
    expect(res2.score).toBe(500_000_000n + 2n * 150_000_000n);

    // outbound >= inbound -> Δ_net = 0
    const debtLink = makeDirectLink({
      peerChain: CHAIN_2,
      peerAccount: 'regcoop',
      decayedClearingVol: '100000000',
      decayUpdatedAt: new Date(nowMs).toISOString(),
      inbound: '1000.0000 RUB',
      outbound: '5000.0000 RUB',
    });
    const res3 = computeEdgeScore({
      link: debtLink,
      amount: { amount: '10000.0000', unit: 'RUB' },
      alpha: 1,
      halfLifeSec: DEFAULT_CLEARING_HALF_LIFE_SEC,
      nowMs,
    });
    expect(res3.delta_net).toBe(0n);
    expect(res3.score).toBe(100_000_000n);
  });

  it('публикует и проверяет подписанные LinkStateAnnouncement с защитой от подделки и повторов seq', async () => {
    const graphRepo = createGraphStateRepo();
    const linkSys = makeDirectLink({ peerChain: CHAIN_2, peerAccount: 'syscoop' });
    const linkRepo = {
      findAllByCoopname: jest.fn().mockResolvedValue([linkSys]),
      findByStatuses: jest.fn().mockResolvedValue([linkSys]),
      findByPeer: jest.fn().mockResolvedValue(null),
    } as unknown as IntercoopLinkRepository;

    const keyCache = {
      get: jest.fn(async (chainId: string, account: string) =>
        chainId === CHAIN_2 && account === 'syscoop' ? [peerPriv.toPublic().toString()] : null,
      ),
      set: jest.fn(),
    } as unknown as PermissionKeyCache;
    const multiChain = {
      getRegisteredRpcUrl: jest.fn().mockReturnValue(null),
      getAccount: jest.fn().mockResolvedValue(null),
    } as unknown as MultiChainReadClient;
    const verifier = new IntercoopPeerSignatureVerifier(multiChain, keyCache, linkRepo);

    const router = new GraphRouterService(
      graphRepo,
      linkRepo,
      mockOutbox,
      verifier,
      mockHttpClient,
      mockLogger,
      null,
    );

    // 1. Локальная публикация LinkStateAnnouncement
    const published = await router.publishLocalLinkState(Date.parse('2026-12-30T12:00:00.000Z'));
    expect(published.seq).toBe('1');
    expect(published.neighbors).toHaveLength(1);
    expect(mockOutbox.publishLocal).toHaveBeenCalledWith(
      expect.objectContaining({
        app: 'intercoop',
        entity_type: 'link_state',
      }),
    );

    // 2. Валидное объявление соседа принимается
    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
    const validPeerAnn: LinkStateAnnouncement = signLinkStateAnnouncement(
      {
        coop: 'syscoop',
        chain_id: CHAIN_2,
        neighbors: [
          { peer: COOP_LOCAL, peer_chain_id: CHAIN_LOCAL, status: IntercoopLinkStatus.ACTIVE, apps: ['marketplace'] },
        ],
        seq: '5',
        timestamp: new Date(nowMs).toISOString(),
      },
      peerPriv.toWif(),
    );
    await expect(router.applyAnnouncement(validPeerAnn, { nowMs })).resolves.toBe(true);

    // 3. Повторный или меньший seq игнорируется
    await expect(router.applyAnnouncement(validPeerAnn, { nowMs })).resolves.toBe(false);

    // 4. Поддельная подпись отклоняется с INTERCOOP_INVALID_SIGNATURE
    const forged: LinkStateAnnouncement = {
      ...validPeerAnn,
      seq: '6',
      sig: signLinkStateAnnouncement(
        { ...validPeerAnn, seq: '6' },
        localPriv.toWif(), // чужой ключ!
      ).sig,
    };
    await expect(router.applyAnnouncement(forged, { nowMs })).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
    });
  });

  it('ранжирует равные кратчайшие маршруты по Score, исключает paused/degraded и перестраивает путь при отказе (FR19, FR20)', async () => {
    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
    const targetRef = { chain_id: CHAIN_3, account: 'coopb' };

    // Две ветки длины 2: local -> syscoop -> coopb (высокий W_clear) и local -> regcoop -> coopb (низкий W_clear)
    const linkSys = makeDirectLink({
      peerChain: CHAIN_2,
      peerAccount: 'syscoop',
      decayedClearingVol: '900000000', // 90 000 RUB
      decayUpdatedAt: new Date(nowMs).toISOString(),
    });
    const linkReg = makeDirectLink({
      peerChain: CHAIN_2,
      peerAccount: 'regcoop',
      decayedClearingVol: '100000000', // 10 000 RUB
      decayUpdatedAt: new Date(nowMs).toISOString(),
      inbound: '20000.0000 RUB',
      outbound: '0.0000 RUB', // Δ_net до 20 000 RUB -> Score = 30 000 RUB < 90 000 RUB
    });

    const graphRepo = createGraphStateRepo([
      makeStateItem(
        CHAIN_2,
        'syscoop',
        [
          { peer: COOP_LOCAL, peer_chain_id: CHAIN_LOCAL, status: IntercoopLinkStatus.ACTIVE, apps: ['marketplace'] },
          { peer: 'coopb', peer_chain_id: CHAIN_3, status: IntercoopLinkStatus.ACTIVE, apps: ['marketplace'] },
        ],
        '1',
        nowMs,
      ),
      makeStateItem(
        CHAIN_2,
        'regcoop',
        [
          { peer: COOP_LOCAL, peer_chain_id: CHAIN_LOCAL, status: IntercoopLinkStatus.ACTIVE, apps: ['marketplace'] },
          { peer: 'coopb', peer_chain_id: CHAIN_3, status: IntercoopLinkStatus.ACTIVE, apps: ['marketplace'] },
        ],
        '1',
        nowMs,
      ),
    ]);

    const linkRepo = {
      findByStatuses: jest.fn().mockResolvedValue([linkSys, linkReg]),
      findAllByCoopname: jest.fn().mockResolvedValue([linkSys, linkReg]),
      findByPeer: jest.fn().mockResolvedValue(null),
    } as unknown as IntercoopLinkRepository;

    const verifier = new IntercoopPeerSignatureVerifier(
      { getRegisteredRpcUrl: jest.fn(), getAccount: jest.fn() } as unknown as MultiChainReadClient,
      { get: jest.fn(), set: jest.fn() } as unknown as PermissionKeyCache,
      linkRepo,
    );
    const router = new GraphRouterService(
      graphRepo,
      linkRepo,
      mockOutbox,
      verifier,
      mockHttpClient,
      mockLogger,
      null,
    );

    // 1. Обе ветки длины 2 найдены; syscoop побеждает по Score (W_clear = 90 000 > 30 000)
    const routes = await router.findRoutes({
      target: targetRef,
      app: 'marketplace',
      amount: { amount: '15000.0000', unit: 'RUB' },
      nowMs,
    });
    expect(routes).toHaveLength(2);
    expect(routes[0].route_nodes.map((n) => n.account)).toEqual([COOP_LOCAL, 'syscoop', 'coopb']);
    expect(routes[1].route_nodes.map((n) => n.account)).toEqual([COOP_LOCAL, 'regcoop', 'coopb']);
    expect(routes[0].score > routes[1].score).toBe(true);

    // 2. Перебор следующего доступного маршрута при отказе Фазы 1 на ребре syscoop
    const failoverRoute = await router.selectBestRoute({
      target: targetRef,
      app: 'marketplace',
      amount: { amount: '15000.0000', unit: 'RUB' },
      excludedEdges: new Set([linkSys.edge_key!]),
      nowMs,
    });
    expect(failoverRoute.route_nodes.map((n) => n.account)).toEqual([COOP_LOCAL, 'regcoop', 'coopb']);

    // 3. syscoop переходит в paused (объявление в intercoop_graph_state) -> мгновенный обход через regcoop!
    await graphRepo.upsertIfNewer(
      makeStateItem(
        CHAIN_2,
        'syscoop',
        [
          { peer: COOP_LOCAL, peer_chain_id: CHAIN_LOCAL, status: IntercoopLinkStatus.PAUSED, apps: ['marketplace'] },
          { peer: 'coopb', peer_chain_id: CHAIN_3, status: IntercoopLinkStatus.PAUSED, apps: ['marketplace'] },
        ],
        '2',
        nowMs,
      ),
    );
    const afterPause = await router.selectBestRoute({
      target: targetRef,
      app: 'marketplace',
      nowMs,
    });
    expect(afterPause.route_nodes.map((n) => n.account)).toEqual([COOP_LOCAL, 'regcoop', 'coopb']);

    // 4. regcoop деградирует -> маршрутов нет -> INTERCOOP_NO_ACTIVE_ROUTE (503)
    await graphRepo.upsertIfNewer(
      makeStateItem(
        CHAIN_2,
        'regcoop',
        [
          { peer: COOP_LOCAL, peer_chain_id: CHAIN_LOCAL, status: IntercoopLinkStatus.DEGRADED, apps: ['marketplace'] },
          { peer: 'coopb', peer_chain_id: CHAIN_3, status: IntercoopLinkStatus.DEGRADED, apps: ['marketplace'] },
        ],
        '2',
        nowMs,
      ),
    );
    await expect(
      router.selectBestRoute({ target: targetRef, app: 'marketplace', nowMs }),
    ).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_NO_ACTIVE_ROUTE,
      httpStatus: 503,
    });
  });

  it('не считает ребро активным для app, если у соседа нет ни одного активного ребра с этим app', async () => {
    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
    const linkB = makeDirectLink({ peerChain: CHAIN_2, peerAccount: 'coopb' });
    const graphRepo = createGraphStateRepo([
      makeStateItem(
        CHAIN_2,
        'coopb',
        [
          {
            peer: 'othercoop',
            peer_chain_id: CHAIN_3,
            status: IntercoopLinkStatus.ACTIVE,
            apps: ['education'],
          },
        ],
        '1',
        nowMs,
      ),
    ]);
    const linkRepo = {
      findByStatuses: jest.fn().mockResolvedValue([linkB]),
      findAllByCoopname: jest.fn().mockResolvedValue([linkB]),
      findByPeer: jest.fn().mockResolvedValue(null),
    } as unknown as IntercoopLinkRepository;
    const verifier = new IntercoopPeerSignatureVerifier(
      { getRegisteredRpcUrl: jest.fn(), getAccount: jest.fn() } as unknown as MultiChainReadClient,
      { get: jest.fn(), set: jest.fn() } as unknown as PermissionKeyCache,
      linkRepo,
    );
    const router = new GraphRouterService(
      graphRepo,
      linkRepo,
      mockOutbox,
      verifier,
      mockHttpClient,
      mockLogger,
      null,
    );

    const routes = await router.findRoutes({
      target: { chain_id: CHAIN_2, account: 'coopb' },
      app: 'marketplace',
      nowMs,
    });
    expect(routes).toEqual([]);
  });

  it('микробенчмарк NFR3: расчёт маршрута на графе из 60 узлов с циклами выполняется < 50 мс (p95)', async () => {
    const nowMs = Date.parse('2026-12-30T12:00:00.000Z');
    const nodeCount = 60;
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const nodeAccounts = Array.from(
      { length: nodeCount },
      (_, idx) => `coop${letters[Math.floor(idx / 26)]}${letters[idx % 26]}`,
    );

    // Строим граф из 60 узлов с циклами и 4 прямыми соседями локального узла
    const directLinks: IntercoopLinkDomainEntity[] = [];
    for (let i = 0; i < 4; i += 1) {
      directLinks.push(
        makeDirectLink({
          peerChain: CHAIN_2,
          peerAccount: nodeAccounts[i],
          decayedClearingVol: String((i + 1) * 50_000_000),
          decayUpdatedAt: new Date(nowMs - i * 86_400_000).toISOString(),
          inbound: `${(i + 1) * 1000}.0000 RUB`,
          outbound: '500.0000 RUB',
        }),
      );
    }

    const states: IntercoopGraphStateItem[] = [];
    for (let i = 0; i < nodeCount; i += 1) {
      const neighbors: LinkStateNeighbor[] = [];
      if (i < 4) {
        neighbors.push({
          peer: COOP_LOCAL,
          peer_chain_id: CHAIN_LOCAL,
          status: IntercoopLinkStatus.ACTIVE,
          apps: ['marketplace'],
        });
      }
      // Связываем в сетку с циклами и диагональными перемычками (~200 направленных рёбер)
      for (const offset of [1, 4, 7, 11]) {
        const nextIdx = (i + offset) % nodeCount;
        if (nextIdx !== i) {
          neighbors.push({
            peer: nodeAccounts[nextIdx],
            peer_chain_id: CHAIN_2,
            status: IntercoopLinkStatus.ACTIVE,
            apps: ['marketplace'],
          });
        }
      }
      states.push(makeStateItem(CHAIN_2, nodeAccounts[i], neighbors, '1', nowMs));
    }

    const graphRepo = createGraphStateRepo(states);
    const linkRepo = {
      findByStatuses: jest.fn().mockResolvedValue(directLinks),
      findAllByCoopname: jest.fn().mockResolvedValue(directLinks),
      findByPeer: jest.fn().mockResolvedValue(null),
    } as unknown as IntercoopLinkRepository;
    const verifier = new IntercoopPeerSignatureVerifier(
      { getRegisteredRpcUrl: jest.fn(), getAccount: jest.fn() } as unknown as MultiChainReadClient,
      { get: jest.fn(), set: jest.fn() } as unknown as PermissionKeyCache,
      linkRepo,
    );
    const router = new GraphRouterService(
      graphRepo,
      linkRepo,
      mockOutbox,
      verifier,
      mockHttpClient,
      mockLogger,
      null,
    );

    const target = { chain_id: CHAIN_2, account: nodeAccounts[nodeCount - 1] };
    const samplesMs: number[] = [];

    // Прогрев + 20 замеров
    await router.findRoutes({ target, app: 'marketplace', amount: { amount: '5000.0000', unit: 'RUB' }, nowMs });
    for (let i = 0; i < 20; i += 1) {
      const started = performance.now();
      const routes = await router.findRoutes({
        target,
        app: 'marketplace',
        amount: { amount: '5000.0000', unit: 'RUB' },
        nowMs,
      });
      const elapsed = performance.now() - started;
      expect(routes.length).toBeGreaterThan(0);
      expect(routes[0].route_length).toBeLessThanOrEqual(10);
      samplesMs.push(elapsed);
    }

    samplesMs.sort((a, b) => a - b);
    const p95 = samplesMs[Math.floor(samplesMs.length * 0.95)];
    expect(p95).toBeLessThan(50);
  });

  it('refreshLocalLinkState перепубликует LinkStateAnnouncement при наличии рёбер и пропускает при пустом графе', async () => {
    const prevEnabled = config.intercoop.enabled;
    config.intercoop.enabled = true;
    try {
      const graphRepo = createGraphStateRepo();
      const emptyLinkRepo = {
        findAllByCoopname: jest.fn().mockResolvedValue([]),
        findByStatuses: jest.fn().mockResolvedValue([]),
        findByPeer: jest.fn().mockResolvedValue(null),
      } as unknown as IntercoopLinkRepository;
      const verifier = new IntercoopPeerSignatureVerifier(
        { getRegisteredRpcUrl: jest.fn(), getAccount: jest.fn() } as unknown as MultiChainReadClient,
        { get: jest.fn(), set: jest.fn() } as unknown as PermissionKeyCache,
        emptyLinkRepo,
      );
      const routerEmpty = new GraphRouterService(
        graphRepo,
        emptyLinkRepo,
        mockOutbox,
        verifier,
        mockHttpClient,
        mockLogger,
        null,
      );

      await expect(routerEmpty.refreshLocalLinkState()).resolves.toBeNull();
      expect(mockOutbox.publishLocal).not.toHaveBeenCalled();

      const activeLink = makeDirectLink({ peerChain: CHAIN_2, peerAccount: 'syscoop' });
      const activeLinkRepo = {
        findAllByCoopname: jest.fn().mockResolvedValue([activeLink]),
        findByStatuses: jest.fn().mockResolvedValue([activeLink]),
        findByPeer: jest.fn().mockResolvedValue(null),
      } as unknown as IntercoopLinkRepository;
      const routerActive = new GraphRouterService(
        graphRepo,
        activeLinkRepo,
        mockOutbox,
        verifier,
        mockHttpClient,
        mockLogger,
        null,
      );

      const refreshed = await routerActive.refreshLocalLinkState();
      expect(refreshed).not.toBeNull();
      expect(refreshed?.neighbors).toHaveLength(1);
      expect(mockOutbox.publishLocal).toHaveBeenCalledTimes(1);
    } finally {
      config.intercoop.enabled = prevEnabled;
    }
  });
});
