import { PrivateKey } from '@wharfkit/antelope';
import {
  edgeKeyOf,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type FxQuote,
  type HoldTicket,
  type IIntercoopHooksDispatcher,
  type IntercoopNodeRef,
  type IntercoopRouteHookPayload,
  type IntercoopRouteHookResult,
} from '@coopenomics/intercoop';
import type { INotificationPort } from '@coopenomics/innercoop';
import { Workflows } from '@coopenomics/notifications';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { FederationRoutePortAdapter } from '~/application/intercoop/adapters/federation-route.adapter';
import { IntercoopRouteController } from '~/application/intercoop/controllers/intercoop-route.controller';
import type {
  AuthenticatedIntercoopPeer,
  IntercoopAuthenticatedRequest,
} from '~/application/intercoop/guards/intercoop-auth.guard';
import type { DiscoveryAttestationService } from '~/application/intercoop/services/discovery-attestation.service';
import type { DocumentBundleService } from '~/application/intercoop/services/document-bundle.service';
import type { GraphRouterService, RankedRoute } from '~/application/intercoop/services/graph-router.service';
import {
  INTERCOOP_HOLD_SAFETY_MARGIN_SEC,
  INTERCOOP_HOP_RESERVE_TIMEOUT_MS,
  TwoPhaseReserveService,
} from '~/application/intercoop/services/two-phase-reserve.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { IntercoopHoldRole, IntercoopHoldStatus } from '~/domain/intercoop/enums/intercoop.enums';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type {
  IntercoopHoldItem,
  IntercoopHoldRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { IntercoopPeerSignatureVerifier } from '~/infrastructure/intercoop/crypto/intercoop-peer-signature.verifier';
import type { IntercoopHttpClient, IntercoopHttpRequestOptions } from '~/infrastructure/intercoop/http/intercoop-http.client';
import {
  INTERCOOP_DOS_ABUSE_THRESHOLD,
  IntercoopRateLimitStore,
  type PermissionKeyCache,
} from '~/infrastructure/intercoop/redis/intercoop-redis.stores';
import type { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';

const CHAIN_1 = '1'.repeat(64);
const CHAIN_2 = '2'.repeat(64);
const DOC_1110_HASH = 'd'.repeat(64);

const NODE_A: IntercoopNodeRef = { chain_id: CHAIN_1, account: 'coopa' };
const NODE_C: IntercoopNodeRef = { chain_id: CHAIN_1, account: 'coopc' };
const NODE_C2: IntercoopNodeRef = { chain_id: CHAIN_1, account: 'coopc2' };
const NODE_B: IntercoopNodeRef = { chain_id: CHAIN_2, account: 'coopb' };

const KEY_A = PrivateKey.generate('K1');
const KEY_C = PrivateKey.generate('K1');
const KEY_C2 = PrivateKey.generate('K1');
const KEY_B = PrivateKey.generate('K1');

const WIFS: Record<string, string> = {
  [`${NODE_A.chain_id}:${NODE_A.account}`]: KEY_A.toWif(),
  [`${NODE_C.chain_id}:${NODE_C.account}`]: KEY_C.toWif(),
  [`${NODE_C2.chain_id}:${NODE_C2.account}`]: KEY_C2.toWif(),
  [`${NODE_B.chain_id}:${NODE_B.account}`]: KEY_B.toWif(),
};

const PUBKEYS: Record<string, string[]> = {
  [`${NODE_A.chain_id}:${NODE_A.account}`]: [KEY_A.toPublic().toString()],
  [`${NODE_C.chain_id}:${NODE_C.account}`]: [KEY_C.toPublic().toString()],
  [`${NODE_C2.chain_id}:${NODE_C2.account}`]: [KEY_C2.toPublic().toString()],
  [`${NODE_B.chain_id}:${NODE_B.account}`]: [KEY_B.toPublic().toString()],
};

const ORIG_COOPNAME = config.coopname;
const ORIG_CHAIN_ID = config.blockchain.id;

function setActiveNode(node: IntercoopNodeRef): void {
  (config as unknown as { coopname: string }).coopname = node.account;
  (config.blockchain as unknown as { id: string }).id = node.chain_id;
}

function makeLink(params: {
  owner: IntercoopNodeRef;
  peer: IntercoopNodeRef;
  endpointUrl?: string;
  status?: IntercoopLinkStatus;
  enabledApps?: string[];
  outbound?: string;
  inbound?: string;
  limit?: string;
}): IntercoopLinkDomainEntity {
  return new IntercoopLinkDomainEntity(
    {
      _id: `link-${params.owner.account}-${params.peer.account}`,
      status: params.status ?? IntercoopLinkStatus.ACTIVE,
      present: true,
      endpoint_url: params.endpointUrl ?? `https://${params.peer.account}.coop.test`,
      peer_rpc_url: `https://rpc.${params.peer.account}.coop.test`,
    },
    {
      link_id: '1',
      coopname: params.owner.account,
      edge_key: edgeKeyOf(params.peer.chain_id, params.peer.account),
      peer_chain_id: params.peer.chain_id,
      peer_account: params.peer.account,
      blockchain_status: 1,
      manifest_mode: IntercoopManifestMode.ANO_SIGNED,
      manifest_hash: 'a'.repeat(64),
      protocol_min: 1,
      protocol_max: 1,
      outbound_balance: params.outbound ?? '0.0000 RUB',
      inbound_balance: params.inbound ?? '0.0000 RUB',
      open_balance_limit: params.limit ?? '10000.0000 RUB',
      decayed_clearing_vol: '0',
      decay_updated_at: null,
      ledger_chain_hash: '0'.repeat(64),
      ledger_seq: '0',
      last_reconcile_hash: '0'.repeat(64),
      last_reconcile_at: null,
      enabled_apps: params.enabledApps ?? ['marketplace'],
    },
  );
}

/** In-memory Redis Sorted Set fake для тестирования точного скользящего окна `IntercoopRateLimitStore`. */
function createInMemoryRedisZSet() {
  const zsets = new Map<string, Array<{ score: number; member: string }>>();

  const publisher = {
    async zremrangebyscore(key: string, _min: string, max: number): Promise<number> {
      const list = zsets.get(key) ?? [];
      const kept = list.filter((entry) => entry.score > max);
      zsets.set(key, kept);
      return list.length - kept.length;
    },
    async zcard(key: string): Promise<number> {
      return (zsets.get(key) ?? []).length;
    },
    async zadd(key: string, score: number, member: string): Promise<number> {
      const list = zsets.get(key) ?? [];
      const filtered = list.filter((entry) => entry.member !== member);
      filtered.push({ score, member });
      zsets.set(key, filtered);
      return 1;
    },
    async pexpire(_key: string, _ms: number): Promise<number> {
      return 1;
    },
    /** Эмуляция атомарных Lua-сценариев `IntercoopRateLimitStore` (ZCARD+ZADD без гонки). */
    async eval(
      _script: string,
      _numKeys: number,
      key: string,
      ...rest: Array<string | number>
    ): Promise<unknown> {
      if (rest.length === 5) {
        const [now, windowStart, limit, member, _ttl] = rest;
        await publisher.zremrangebyscore(key, '-inf', Number(windowStart));
        const count = await publisher.zcard(key);
        if (count >= Number(limit)) return [0, count + 1];
        await publisher.zadd(key, Number(now), String(member));
        return [1, count + 1];
      }
      const [now, windowStart, member, _ttl] = rest;
      await publisher.zremrangebyscore(key, '-inf', Number(windowStart));
      await publisher.zadd(key, Number(now), String(member));
      return publisher.zcard(key);
    },
  };

  return { publisher };
}

function createInMemoryHoldRepo(): IntercoopHoldRepository & { items: Map<string, IntercoopHoldItem> } {
  const items = new Map<string, IntercoopHoldItem>();
  return {
    items,
    async findById(holdId) {
      return items.get(holdId) ?? null;
    },
    async countActiveByEdge(edgeKey) {
      const now = Date.now();
      const norm = edgeKey.toLowerCase();
      return [...items.values()].filter(
        (h) => h.edge_key === norm && h.status === IntercoopHoldStatus.RESERVED && h.expires_at.getTime() > now,
      ).length;
    },
    async countActiveTotal() {
      const now = Date.now();
      return [...items.values()].filter(
        (h) => h.status === IntercoopHoldStatus.RESERVED && h.expires_at.getTime() > now,
      ).length;
    },
    async countActiveIncomingByEdge(edgeKey, now = new Date()) {
      const norm = edgeKey.toLowerCase();
      return [...items.values()].filter(
        (h) =>
          h.edge_key === norm &&
          (h.role === IntercoopHoldRole.TRANSIT || h.role === IntercoopHoldRole.TARGET) &&
          h.status === IntercoopHoldStatus.RESERVED &&
          h.expires_at.getTime() > now.getTime(),
      ).length;
    },
    async findActiveForEdge(edgeKey, now = new Date()) {
      const norm = edgeKey.toLowerCase();
      return [...items.values()].filter(
        (h) =>
          h.status === IntercoopHoldStatus.RESERVED &&
          h.expires_at.getTime() > now.getTime() &&
          (h.edge_key === norm || h.amounts_by_edge.some((e) => e.edge.toLowerCase() === norm)),
      );
    },
    async create(item) {
      if (items.has(item.hold_id)) {
        throw new Error(`Duplicate hold_id ${item.hold_id}`);
      }
      const now = new Date();
      const stored: IntercoopHoldItem = {
        ...item,
        edge_key: item.edge_key ? item.edge_key.toLowerCase() : null,
        created_at: now,
        updated_at: now,
      };
      items.set(item.hold_id, stored);
      return stored;
    },
    async updateHoldDetails(holdId, patch) {
      const existing = items.get(holdId);
      if (!existing) return false;
      items.set(holdId, {
        ...existing,
        ...patch,
        updated_at: new Date(),
      });
      return true;
    },
    async transitionStatus(holdId, expectedStatus, nextStatus, patch) {
      const existing = items.get(holdId);
      if (!existing || existing.status !== expectedStatus) return false;
      items.set(holdId, {
        ...existing,
        status: nextStatus,
        ...(patch?.ticket_json !== undefined ? { ticket_json: patch.ticket_json } : {}),
        ...(patch?.proof_json !== undefined ? { proof_json: patch.proof_json } : {}),
        updated_at: new Date(),
      });
      return true;
    },
    async deleteById(holdId, expectedStatus = IntercoopHoldStatus.RESERVED) {
      const existing = items.get(holdId);
      if (!existing || existing.status !== expectedStatus) return false;
      return items.delete(holdId);
    },
    async findExpired(now = new Date(), limit = 100) {
      return [...items.values()]
        .filter((h) => h.status === IntercoopHoldStatus.RESERVED && h.expires_at.getTime() <= now.getTime())
        .sort((a, b) => a.expires_at.getTime() - b.expires_at.getTime())
        .slice(0, limit);
    },
  };
}

interface NodeHarness {
  node: IntercoopNodeRef;
  endpointUrl: string;
  holdRepo: ReturnType<typeof createInMemoryHoldRepo>;
  links: Map<string, IntercoopLinkDomainEntity>;
  rateLimitStore: IntercoopRateLimitStore;
  service: TwoPhaseReserveService;
  controller: IntercoopRouteController;
  adapter: FederationRoutePortAdapter;
  hooksCalls: IntercoopRouteHookPayload[];
  countersignMock: jest.Mock;
  markLinkDegradedMock: jest.Mock;
  notifyUserMock: jest.Mock;
  httpRequests: IntercoopHttpRequestOptions[];
}

function createNodeHarness(params: {
  node: IntercoopNodeRef;
  links: IntercoopLinkDomainEntity[];
  findRoutes?: (input: Parameters<GraphRouterService['findRoutes']>[0]) => Promise<RankedRoute[]>;
  onRouteHook?: (payload: IntercoopRouteHookPayload) => Promise<IntercoopRouteHookResult>;
  requestRouter: (sender: IntercoopNodeRef, options: IntercoopHttpRequestOptions) => Promise<unknown>;
}): NodeHarness {
  const endpointUrl = `https://${params.node.account}.coop.test`;
  const holdRepo = createInMemoryHoldRepo();
  const linksMap = new Map<string, IntercoopLinkDomainEntity>();
  for (const link of params.links) {
    if (link.edge_key) linksMap.set(link.edge_key.toLowerCase(), link);
  }

  const linkRepo: Partial<IntercoopLinkRepository> = {
    findByEdgeKey: jest.fn(async (edgeKey: string) => linksMap.get(edgeKey.toLowerCase()) ?? null),
    findByPeer: jest.fn(async (chainId: string, account: string) =>
      linksMap.get(edgeKeyOf(chainId, account)) ?? null,
    ),
  };

  const keyCache: Partial<PermissionKeyCache> = {
    get: jest.fn(async (chainId: string, coop: string) => PUBKEYS[`${chainId.toLowerCase()}:${coop.toLowerCase()}`] ?? null),
    set: jest.fn(async () => undefined),
  };
  const multiChainClient: Partial<MultiChainReadClient> = {
    getRegisteredRpcUrl: jest.fn(() => null),
    getAccount: jest.fn(async () => null),
  };
  const signatureVerifier = new IntercoopPeerSignatureVerifier(
    multiChainClient as MultiChainReadClient,
    keyCache as PermissionKeyCache,
    linkRepo as IntercoopLinkRepository,
  );

  const redisFake = createInMemoryRedisZSet();
  const rateLimitStore = new IntercoopRateLimitStore(redisFake as unknown as never);

  const httpRequests: IntercoopHttpRequestOptions[] = [];
  const httpClient: Pick<IntercoopHttpClient, 'resolveSigningWif' | 'requestJson'> = {
    resolveSigningWif: jest.fn(async () => WIFS[`${params.node.chain_id}:${params.node.account}`]),
    requestJson: jest.fn(async (options: IntercoopHttpRequestOptions) => {
      httpRequests.push(options);
      return params.requestRouter(params.node, options);
    }) as unknown as IntercoopHttpClient['requestJson'],
  };

  const findRoutesFn =
    params.findRoutes ??
    (async () => []);
  const graphRouter: Pick<GraphRouterService, 'findRoutes' | 'selectBestRoute'> = {
    findRoutes: jest.fn(findRoutesFn),
    selectBestRoute: jest.fn(async (input) => {
      const list = await findRoutesFn(input);
      if (list.length === 0) {
        throw new IntercoopError(IntercoopErrorCode.INTERCOOP_NO_ACTIVE_ROUTE, 'No active route', {
          httpStatus: 503,
          retryable: true,
        });
      }
      return list[0];
    }),
  };

  const countersignMock = jest.fn(async (docHash: string) => ({
    doc_hash: docHash.toLowerCase(),
    signer: params.node.account,
    public_key: PUBKEYS[`${params.node.chain_id}:${params.node.account}`][0],
    signature: 'SIG_K1_mock1110signature',
    signed_at: '2026-12-31T05:00:00',
    signed_hash: 'e'.repeat(64),
  }));
  const documentBundleService: Pick<DocumentBundleService, 'countersignAsCoop'> = {
    countersignAsCoop: countersignMock,
  };

  const markLinkDegradedMock = jest.fn(async (link: IntercoopLinkDomainEntity, reasonCode: IntercoopErrorCode) => {
    link.status = IntercoopLinkStatus.DEGRADED;
    link.degraded_reason = reasonCode;
    return {
      edge_key: String(link.edge_key).toLowerCase(),
      previous_status: IntercoopLinkStatus.ACTIVE,
      next_status: IntercoopLinkStatus.DEGRADED,
      changed: true,
      reason_code: reasonCode,
    };
  });
  const discoveryAttestation: Pick<DiscoveryAttestationService, 'markLinkDegraded'> = {
    markLinkDegraded: markLinkDegradedMock,
  };

  const hooksCalls: IntercoopRouteHookPayload[] = [];
  const hooksDispatcher: IIntercoopHooksDispatcher = {
    dispatchSync: jest.fn(async () => ({ applied: true })),
    dispatchRoute: jest.fn(async (_app, payload) => {
      hooksCalls.push(payload);
      if (params.onRouteHook) return params.onRouteHook(payload);
      return { ok: true };
    }),
    dispatchClearingEvent: jest.fn(async () => ({ acknowledged: true })),
  };

  const notifyUserMock = jest.fn(async () => ({ acknowledged: true, outboxIds: ['outbox-1'] }));
  const notifications: Pick<INotificationPort, 'notifyUser'> = {
    notifyUser: notifyUserMock as unknown as INotificationPort['notifyUser'],
  };

  const logger = new WinstonLoggerService();
  const service = new TwoPhaseReserveService(
    holdRepo,
    linkRepo as IntercoopLinkRepository,
    graphRouter as GraphRouterService,
    rateLimitStore,
    httpClient as IntercoopHttpClient,
    signatureVerifier,
    documentBundleService as DocumentBundleService,
    discoveryAttestation as DiscoveryAttestationService,
    logger,
    hooksDispatcher,
    notifications as INotificationPort,
  );

  return {
    node: params.node,
    endpointUrl,
    holdRepo,
    links: linksMap,
    rateLimitStore,
    service,
    controller: new IntercoopRouteController(service),
    adapter: new FederationRoutePortAdapter(service),
    hooksCalls,
    countersignMock,
    markLinkDegradedMock,
    notifyUserMock,
    httpRequests,
  };
}

function makeAuthReq(peerNode: IntercoopNodeRef): IntercoopAuthenticatedRequest {
  const peer: AuthenticatedIntercoopPeer = {
    chain_id: peerNode.chain_id,
    account: peerNode.account,
    edge_key: edgeKeyOf(peerNode.chain_id, peerNode.account),
    public_key: PUBKEYS[`${peerNode.chain_id}:${peerNode.account}`][0],
  };
  return { intercoopPeer: peer } as unknown as IntercoopAuthenticatedRequest;
}

describe('TwoPhaseReserveService, IntercoopRouteController & DoS Protection (99D-7)', () => {
  afterEach(() => {
    (config as unknown as { coopname: string }).coopname = ORIG_COOPNAME;
    (config.blockchain as unknown as { id: string }).id = ORIG_CHAIN_ID;
    jest.restoreAllMocks();
  });

  function buildThreeNodeMesh(options?: {
    targetHook?: (payload: IntercoopRouteHookPayload) => Promise<IntercoopRouteHookResult>;
    transitHook?: (payload: IntercoopRouteHookPayload) => Promise<IntercoopRouteHookResult>;
    transit2Hook?: (payload: IntercoopRouteHookPayload) => Promise<IntercoopRouteHookResult>;
    includeAlternativeRoute?: boolean;
    limitAC?: string;
    limitCB?: string;
    limitAC2?: string;
    limitC2B?: string;
    overrideTransport?: (
      sender: IntercoopNodeRef,
      targetEndpoint: string,
      path: string,
      body: unknown,
    ) => Promise<{ handled: true; result: unknown } | { handled: false }>;
  }) {
    const nodes = new Map<string, NodeHarness>();

    const dispatchHttp = async (sender: IntercoopNodeRef, req: IntercoopHttpRequestOptions): Promise<unknown> => {
      if (options?.overrideTransport) {
        const intercepted = await options.overrideTransport(sender, req.baseUrl, req.path, req.body);
        if (intercepted.handled) return intercepted.result;
      }

      const targetHarness = nodes.get(req.baseUrl);
      if (!targetHarness) {
        throw new IntercoopError(IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE, `Unknown peer ${req.baseUrl}`, {
          retryable: true,
        });
      }

      const prevNode: IntercoopNodeRef = { chain_id: config.blockchain.id, account: config.coopname };
      setActiveNode(targetHarness.node);
      try {
        const authReq = makeAuthReq(sender);
        switch (req.path) {
          case '/intercoop/route/reserve':
            return await targetHarness.controller.reserve(authReq, req.body);
          case '/intercoop/route/commit':
            return await targetHarness.controller.commit(authReq, req.body);
          case '/intercoop/route/release':
            return await targetHarness.controller.release(authReq, req.body);
          case '/intercoop/route/compensate':
            return await targetHarness.controller.compensate(authReq, req.body);
          case '/intercoop/route/command':
            return await targetHarness.controller.command(authReq, req.body);
          default:
            throw new Error(`Unexpected path ${req.path}`);
        }
      } finally {
        setActiveNode(prevNode);
      }
    };

    const routeViaC: RankedRoute = {
      route_nodes: [NODE_A, NODE_C, NODE_B],
      route_length: 2,
      first_edge_key: edgeKeyOf(NODE_C.chain_id, NODE_C.account),
      w_clear: 500_000n,
      delta_net: 0n,
      score: 500_000n,
      score_scaled: 5_000_000_000n,
    };
    const routeViaC2: RankedRoute = {
      route_nodes: [NODE_A, NODE_C2, NODE_B],
      route_length: 2,
      first_edge_key: edgeKeyOf(NODE_C2.chain_id, NODE_C2.account),
      w_clear: 100_000n,
      delta_net: 0n,
      score: 100_000n,
      score_scaled: 1_000_000_000n,
    };

    const linksA = [makeLink({ owner: NODE_A, peer: NODE_C, limit: options?.limitAC })];
    if (options?.includeAlternativeRoute) {
      linksA.push(makeLink({ owner: NODE_A, peer: NODE_C2, limit: options?.limitAC2 }));
    }

    const nodeA = createNodeHarness({
      node: NODE_A,
      links: linksA,
      requestRouter: dispatchHttp,
      findRoutes: async (input) => {
        const excluded = input.excludedEdges ?? new Set<string>();
        const candidates = options?.includeAlternativeRoute ? [routeViaC, routeViaC2] : [routeViaC];
        return candidates.filter((route) => {
          const edge0 = route.first_edge_key;
          const hop01 = `${route.route_nodes[0].chain_id}:${route.route_nodes[0].account}->${route.route_nodes[1].chain_id}:${route.route_nodes[1].account}`;
          const hop12 = `${route.route_nodes[1].chain_id}:${route.route_nodes[1].account}->${route.route_nodes[2].chain_id}:${route.route_nodes[2].account}`;
          return !excluded.has(edge0) && !excluded.has(hop01) && !excluded.has(hop12);
        });
      },
    });

    const nodeC = createNodeHarness({
      node: NODE_C,
      links: [
        makeLink({ owner: NODE_C, peer: NODE_A, limit: options?.limitAC }),
        makeLink({ owner: NODE_C, peer: NODE_B, limit: options?.limitCB }),
      ],
      requestRouter: dispatchHttp,
      onRouteHook:
        options?.transitHook ??
        (async (payload) => {
          if (payload.kind === 'transitCommit') {
            return { ok: true, data: { transit_order_id: 'tr-c-1', soviet_robot_decision: 'approved' } };
          }
          return { ok: true };
        }),
    });

    const nodeB = createNodeHarness({
      node: NODE_B,
      links: [
        makeLink({ owner: NODE_B, peer: NODE_C, limit: options?.limitCB }),
        ...(options?.includeAlternativeRoute
          ? [makeLink({ owner: NODE_B, peer: NODE_C2, limit: options?.limitC2B })]
          : []),
      ],
      requestRouter: dispatchHttp,
      onRouteHook:
        options?.targetHook ??
        (async (payload) => {
          if (payload.kind === 'commit') {
            return { ok: true, data: { target_order_id: 'ord-b-1' } };
          }
          if (payload.kind === 'command') {
            return { ok: true, data: { status_code: 'shipped', command_echo: payload.command_type } };
          }
          return { ok: true };
        }),
    });

    nodes.set(nodeA.endpointUrl, nodeA);
    nodes.set(nodeC.endpointUrl, nodeC);
    nodes.set(nodeB.endpointUrl, nodeB);

    let nodeC2: NodeHarness | null = null;
    if (options?.includeAlternativeRoute) {
      nodeC2 = createNodeHarness({
        node: NODE_C2,
        links: [
          makeLink({ owner: NODE_C2, peer: NODE_A, limit: options?.limitAC2 }),
          makeLink({ owner: NODE_C2, peer: NODE_B, limit: options?.limitC2B }),
        ],
        requestRouter: dispatchHttp,
        onRouteHook:
          options?.transit2Hook ??
          (async (payload) => {
            if (payload.kind === 'transitCommit') {
              return { ok: true, data: { transit_order_id: 'tr-c2-1' } };
            }
            return { ok: true };
          }),
      });
      nodes.set(nodeC2.endpointUrl, nodeC2);
    }

    return { nodeA, nodeC, nodeC2, nodeB };
  }

  it('выполняет полный 3-узловой каскад A → C → B: Reserve → HoldTicket (подписи 3 узлов, fx_quotes) → Commit (1110 + transitCommit + commit)', async () => {
    const { nodeA, nodeC, nodeB } = buildThreeNodeMesh();
    setActiveNode(NODE_A);

    const fxQuotes: FxQuote[] = [
      {
        from_unit: 'RUB',
        to_unit: 'RUB',
        rate: '1',
        quoted_at: '2026-12-31T05:00:00.000Z',
        valid_until: '2026-12-31T06:00:00.000Z',
        oracle_source: 'identity',
      },
    ];

    const ticket = await nodeA.adapter.reserve({
      hold_id: 'hold-3node-01',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-butter-1',
      qty: '2',
      amount: { amount: '1500.0000', unit: 'RUB' },
      metadata: { fx_quotes: fxQuotes },
    });

    // Проверяем HoldTicket: маршрут, длина, суммы по рёбрам, fx_quotes и цепочка подписей всех 3 узлов.
    expect(ticket.hold_id).toBe('hold-3node-01');
    expect(ticket.route_nodes).toEqual([NODE_A, NODE_C, NODE_B]);
    expect(ticket.route_length).toBe(2);
    expect(ticket.amounts_by_edge).toHaveLength(2);
    expect(ticket.fx_quotes).toEqual(fxQuotes);
    expect(ticket.signatures.map((s) => s.account)).toEqual(['coopb', 'coopc', 'coopa']);

    // Проверяем сетевые таймауты (700 мс на переход): A→C (2 перехода = 1400 мс), C→B (1 переход = 700 мс).
    expect(nodeA.httpRequests[0].timeoutMs).toBe(2 * INTERCOOP_HOP_RESERVE_TIMEOUT_MS);
    expect(nodeC.httpRequests[0].timeoutMs).toBe(1 * INTERCOOP_HOP_RESERVE_TIMEOUT_MS);

    // Фаза 2: Commit с автоподписью Заявления 1110 через DocumentBundleService.countersignAsCoop.
    const commitResult = await nodeA.adapter.commit({
      hold_id: 'hold-3node-01',
      app: 'marketplace',
      proof: { local_tx_id: 'tx-a-100' },
      document_hash: DOC_1110_HASH,
    });

    expect(commitResult.committed).toBe(true);
    expect(commitResult.route_nodes).toEqual([NODE_A, NODE_C, NODE_B]);
    expect(commitResult.route_length).toBe(2);
    expect(commitResult.target_result).toEqual({ target_order_id: 'ord-b-1' });
    expect(nodeA.countersignMock).toHaveBeenCalledTimes(1);
    expect(nodeA.countersignMock).toHaveBeenCalledWith(
      DOC_1110_HASH,
      expect.objectContaining({
        meta: expect.objectContaining({ hold_id: 'hold-3node-01', document_type: 'statement_1110' }),
      }),
    );

    // На транзитном C вызван onRoute('transitCommit'), на целевом B — onRoute('commit') с контекстом маршрута и 1110.
    const transitCommitCall = nodeC.hooksCalls.find((c) => c.kind === 'transitCommit');
    expect(transitCommitCall).toBeDefined();
    expect(transitCommitCall && transitCommitCall.kind === 'transitCommit' && transitCommitCall.document_hash).toBe(
      DOC_1110_HASH,
    );
    const targetCommitCall = nodeB.hooksCalls.find((c) => c.kind === 'commit');
    expect(targetCommitCall).toBeDefined();
    expect(targetCommitCall && targetCommitCall.kind === 'commit' && targetCommitCall.route_length).toBe(2);
    expect(targetCommitCall && targetCommitCall.kind === 'commit' && targetCommitCall.proof).toEqual(
      expect.objectContaining({
        local_tx_id: 'tx-a-100',
        statement_1110: expect.objectContaining({ doc_hash: DOC_1110_HASH, signer: 'coopa' }),
        transit_proof: expect.objectContaining({ soviet_robot_decision: 'approved' }),
      }),
    );

    // Все 3 узла перевели запись intercoop_holds в COMMITTED.
    expect(nodeA.holdRepo.items.get('hold-3node-01')?.status).toBe(IntercoopHoldStatus.COMMITTED);
    expect(nodeC.holdRepo.items.get('hold-3node-01')?.status).toBe(IntercoopHoldStatus.COMMITTED);
    expect(nodeB.holdRepo.items.get('hold-3node-01')?.status).toBe(IntercoopHoldStatus.COMMITTED);
  });

  it('конкурентная гонка на остаток 1: ровно один HoldTicket, второй отказ INTERCOOP_RESOURCE_UNAVAILABLE с мгновенным откатом промежуточных резервов', async () => {
    let stock = 1;
    const { nodeA, nodeC, nodeB } = buildThreeNodeMesh({
      targetHook: async (payload) => {
        if (payload.kind === 'reserve') {
          if (stock < Number(payload.qty)) {
            return {
              ok: false,
              code: IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE,
              message: 'Out of stock',
            };
          }
          stock -= Number(payload.qty);
          return { ok: true };
        }
        return { ok: true };
      },
    });
    setActiveNode(NODE_A);

    const [first, second] = await Promise.allSettled([
      nodeA.adapter.reserve({
        hold_id: 'race-1',
        target: NODE_B,
        app: 'marketplace',
        resource_key: 'last-item',
        qty: '1',
        amount: { amount: '3000.0000', unit: 'RUB' },
      }),
      nodeA.adapter.reserve({
        hold_id: 'race-2',
        target: NODE_B,
        app: 'marketplace',
        resource_key: 'last-item',
        qty: '1',
        amount: { amount: '3000.0000', unit: 'RUB' },
      }),
    ]);

    const fulfilled = [first, second].filter((r): r is PromiseFulfilledResult<HoldTicket> => r.status === 'fulfilled');
    const rejected = [first, second].filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(IntercoopError);
    expect((rejected[0].reason as IntercoopError).code).toBe(IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE);

    // Проигравший резерв немедленно откатан на всех узлах — в intercoop_holds осталась ровно 1 запись.
    expect(nodeA.holdRepo.items.size).toBe(1);
    expect(nodeC.holdRepo.items.size).toBe(1);
    expect(nodeB.holdRepo.items.size).toBe(1);
    expect(stock).toBe(0);
  });

  it('автоперебор альтернативного маршрута (FR20): при отказе C по лимиту сальдо мгновенно откатывает и переходит на A → C2 → B', async () => {
    const { nodeA, nodeC, nodeC2, nodeB } = buildThreeNodeMesh({
      includeAlternativeRoute: true,
      limitAC: '10000.0000 RUB',
      limitCB: '500.0000 RUB', // Узкое горлышко на C → B: резерв 1000 RUB не пройдёт
      limitAC2: '10000.0000 RUB',
      limitC2B: '10000.0000 RUB',
    });
    setActiveNode(NODE_A);

    const ticket = await nodeA.adapter.reserve({
      hold_id: 'hold-fallback-01',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-fallback',
      qty: '1',
      amount: { amount: '1000.0000', unit: 'RUB' },
    });

    // Основной путь через C отклонён по INTERCOOP_EDGE_LIMIT_EXCEEDED на C→B, резерв прошёл через C2!
    expect(ticket.route_nodes).toEqual([NODE_A, NODE_C2, NODE_B]);
    expect(ticket.signatures.map((s) => s.account)).toEqual(['coopb', 'coopc2', 'coopa']);
    // На отклонённом C не осталось висящих резервов!
    expect(nodeC.holdRepo.items.size).toBe(0);
    expect(nodeC2?.holdRepo.items.get('hold-fallback-01')?.status).toBe(IntercoopHoldStatus.RESERVED);
    expect(nodeB.holdRepo.items.get('hold-fallback-01')?.status).toBe(IntercoopHoldStatus.RESERVED);
  });

  it('автоперебор альтернативного маршрута при сетевом таймауте на C: шлёт best-effort release на C и резервирует через C2', async () => {
    const releaseCallsToC: unknown[] = [];
    const { nodeA, nodeC2 } = buildThreeNodeMesh({
      includeAlternativeRoute: true,
      overrideTransport: async (_sender, baseUrl, path, body) => {
        if (baseUrl === 'https://coopc.coop.test' && path === '/intercoop/route/reserve') {
          throw new IntercoopError(IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE, 'Timeout calling coopc', {
            retryable: true,
          });
        }
        if (baseUrl === 'https://coopc.coop.test' && path === '/intercoop/route/release') {
          releaseCallsToC.push(body);
          return { handled: true, result: { hold_id: 'hold-timeout-fallback', committed: false } };
        }
        return { handled: false };
      },
    });
    setActiveNode(NODE_A);

    const ticket = await nodeA.adapter.reserve({
      hold_id: 'hold-timeout-fallback',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-timeout',
      qty: '1',
      amount: { amount: '800.0000', unit: 'RUB' },
    });

    expect(ticket.route_nodes).toEqual([NODE_A, NODE_C2, NODE_B]);
    expect(releaseCallsToC).toHaveLength(1);
    expect(nodeC2?.holdRepo.items.get('hold-timeout-fallback')?.status).toBe(IntercoopHoldStatus.RESERVED);
  });

  it('идемпотентность повторных Reserve, Commit, Release и Compensate по hold_id', async () => {
    const { nodeA, nodeB } = buildThreeNodeMesh();
    setActiveNode(NODE_A);

    const reserveInput = {
      hold_id: 'hold-idemp-01',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-idemp',
      qty: '1',
      amount: { amount: '400.0000', unit: 'RUB' },
    };

    const ticket1 = await nodeA.adapter.reserve(reserveInput);
    const ticket2 = await nodeA.adapter.reserve(reserveInput);
    expect(ticket2).toEqual(ticket1);
    expect(nodeB.hooksCalls.filter((c) => c.kind === 'reserve')).toHaveLength(1);

    const commit1 = await nodeA.adapter.commit({
      hold_id: 'hold-idemp-01',
      app: 'marketplace',
      proof: { order_id: 'o-1' },
      document_hash: DOC_1110_HASH,
    });
    const commit2 = await nodeA.adapter.commit({
      hold_id: 'hold-idemp-01',
      app: 'marketplace',
      proof: { order_id: 'o-1' },
      document_hash: DOC_1110_HASH,
    });
    expect(commit2).toEqual(commit1);
    expect(nodeA.countersignMock).toHaveBeenCalledTimes(1);
    expect(nodeB.hooksCalls.filter((c) => c.kind === 'commit')).toHaveLength(1);

    // Попытка освободить уже зафиксированный резерв отклоняется INTERCOOP_HOLD_ALREADY_FINALIZED.
    await expect(nodeA.adapter.release({ hold_id: 'hold-idemp-01', app: 'marketplace' })).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_HOLD_ALREADY_FINALIZED,
    });

    // Повторный Release на активном резерве идемпотентен и вызывает onRoute('release') на цели ровно 1 раз.
    await nodeA.adapter.reserve({
      hold_id: 'hold-idemp-release',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-rel',
      qty: '1',
      amount: { amount: '200.0000', unit: 'RUB' },
    });
    const rel1 = await nodeA.adapter.release({ hold_id: 'hold-idemp-release', app: 'marketplace', reason: 'cancelled' });
    const rel2 = await nodeA.adapter.release({ hold_id: 'hold-idemp-release', app: 'marketplace', reason: 'cancelled' });
    expect(rel1).toEqual({ hold_id: 'hold-idemp-release', released: true });
    expect(rel2).toEqual({ hold_id: 'hold-idemp-release', released: true });
    expect(nodeB.hooksCalls.filter((c) => c.kind === 'release')).toHaveLength(1);
  });

  it('cron очистки просроченных резервов (TTL) переводит записи в EXPIRED и вызывает onRoute(release) на цели', async () => {
    const { nodeA, nodeC, nodeB } = buildThreeNodeMesh();
    setActiveNode(NODE_A);

    const ticket = await nodeA.service.reserve({
      hold_id: 'hold-ttl-01',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-ttl',
      qty: '1',
      amount: { amount: '500.0000', unit: 'RUB' },
    });

    // Через минуту после фактического expires_at (> TTL 10 мин) очистка на целевом узле B должна освободить резерв.
    const afterTtl = new Date(Date.parse(ticket.expires_at) + 60_000);
    setActiveNode(NODE_B);
    const cleanedB = await nodeB.service.cleanupExpiredHolds(afterTtl);
    expect(cleanedB).toBe(1);
    expect(nodeB.holdRepo.items.get('hold-ttl-01')?.status).toBe(IntercoopHoldStatus.EXPIRED);
    expect(nodeB.hooksCalls.find((c) => c.kind === 'release' && c.hold_id === 'hold-ttl-01')).toBeDefined();

    // На транзитном C и инициаторе A cron тоже очищает просроченные записи без ошибок.
    setActiveNode(NODE_C);
    expect(await nodeC.service.cleanupExpiredHolds(afterTtl)).toBe(1);
    setActiveNode(NODE_A);
    expect(await nodeA.service.cleanupExpiredHolds(afterTtl)).toBe(1);
  });

  it('компенсация вперёд при INTERCOOP_HOLD_EXPIRED: отменяет заказ на инициаторе/транзите и уведомляет пайщика через NOTIFICATION_PORT', async () => {
    const { nodeA, nodeC, nodeB } = buildThreeNodeMesh();
    setActiveNode(NODE_A);

    await nodeA.service.reserve({
      hold_id: 'hold-comp-target-exp',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-comp-1',
      qty: '1',
      amount: { amount: '900.0000', unit: 'RUB' },
    });

    // Имитируем, что на целевом B резерв уже истёк к моменту прихода Commit (разрыв связи после локальной фиксации на A).
    const holdB = nodeB.holdRepo.items.get('hold-comp-target-exp');
    expect(holdB).toBeDefined();
    if (holdB) holdB.expires_at = new Date(Date.now() - 5_000);

    await expect(
      nodeA.service.commit({
        hold_id: 'hold-comp-target-exp',
        app: 'marketplace',
        proof: { order_id: 'ord-a-77', username: 'memberivan' },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED });

    // Инициатор A и транзитный C выполнили компенсацию вперёд, пайщик получил уведомление через NOTIFICATION_PORT.
    expect(nodeA.holdRepo.items.get('hold-comp-target-exp')?.status).toBe(IntercoopHoldStatus.COMPENSATED);
    expect(nodeC.holdRepo.items.get('hold-comp-target-exp')?.status).toBe(IntercoopHoldStatus.COMPENSATED);
    expect(nodeB.holdRepo.items.get('hold-comp-target-exp')?.status).toBe(IntercoopHoldStatus.COMPENSATED);
    expect(nodeA.hooksCalls.find((c) => c.kind === 'compensate' && c.hold_id === 'hold-comp-target-exp')).toBeDefined();
    expect(nodeC.hooksCalls.find((c) => c.kind === 'compensate' && c.hold_id === 'hold-comp-target-exp')).toBeDefined();
    expect(nodeB.hooksCalls.find((c) => c.kind === 'compensate' && c.hold_id === 'hold-comp-target-exp')).toBeDefined();
    expect(nodeA.notifyUserMock).toHaveBeenCalledWith(
      'memberivan',
      Workflows.InformationalMailing.id,
      expect.objectContaining({ occasion: 'intercoop-compensate:hold-comp-target-exp' }),
    );

    // Также проверяем срабатывание safety_margin (30 с до expires_at) на инициаторе.
    await nodeA.service.reserve({
      hold_id: 'hold-comp-safety',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-comp-2',
      qty: '1',
      amount: { amount: '500.0000', unit: 'RUB' },
    });
    const holdSafety = nodeA.holdRepo.items.get('hold-comp-safety')!;
    const insideSafetyMarginMs = holdSafety.expires_at.getTime() - (INTERCOOP_HOLD_SAFETY_MARGIN_SEC - 5) * 1000;

    await expect(
      nodeA.service.commit(
        {
          hold_id: 'hold-comp-safety',
          app: 'marketplace',
          proof: { participant: 'memberelena' },
        },
        insideSafetyMarginMs,
      ),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED });

    expect(nodeA.holdRepo.items.get('hold-comp-safety')?.status).toBe(IntercoopHoldStatus.COMPENSATED);
    expect(nodeA.notifyUserMock).toHaveBeenCalledWith(
      'memberelena',
      Workflows.InformationalMailing.id,
      expect.objectContaining({ occasion: 'intercoop-compensate:hold-comp-safety' }),
    );
  });

  it('адресная предметная команда sendCommand ↔ onRoute(command) возвращает криптографически подписанный ответ и отклоняет подделку', async () => {
    const { nodeA, nodeB } = buildThreeNodeMesh();
    setActiveNode(NODE_A);

    const res = await nodeA.adapter.sendCommand({
      command_id: 'cmd-3node-01',
      target: NODE_B,
      app: 'marketplace',
      command_type: 'order.status',
      payload: { order_hash: 'f'.repeat(64) },
    });

    expect(res.command_id).toBe('cmd-3node-01');
    expect(res.accepted).toBe(true);
    expect(res.route_nodes).toEqual([NODE_A, NODE_C, NODE_B]);
    expect(res.route_length).toBe(2);
    expect(res.response).toEqual(
      expect.objectContaining({
        status_code: 'shipped',
        command_echo: 'order.status',
        _signature: expect.objectContaining({ account: 'coopb', chain_id: CHAIN_2 }),
      }),
    );

    // Подделка данных ответа по пути должна провалить проверку подписи целевого узла.
    const { nodeA: tamperedA } = buildThreeNodeMesh({
      overrideTransport: async (_sender, _baseUrl, path) => {
        if (path === '/intercoop/route/command') {
          return {
            handled: true,
            result: {
              command_id: 'cmd-tampered',
              accepted: true,
              response: {
                status_code: 'tampered',
                _signature: (res.response as Record<string, unknown>)._signature,
              },
            },
          };
        }
        return { handled: false };
      },
    });
    setActiveNode(NODE_A);
    await expect(
      tamperedA.adapter.sendCommand({
        command_id: 'cmd-tampered',
        target: NODE_B,
        app: 'marketplace',
        command_type: 'order.status',
        payload: { order_hash: 'f'.repeat(64) },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE });
  });

  it('Redis DoS-защита Reserve: 60/мин (429), 50 активных HoldTicket (429) и 5 нарушений за скользящие 10 мин → degraded + уведомление председателя', async () => {
    const { nodeB } = buildThreeNodeMesh({ limitCB: '9999999.0000 RUB' });
    setActiveNode(NODE_B);
    const peerC = makeAuthReq(NODE_C).intercoopPeer!;
    const baseMs = Date.UTC(2026, 11, 31, 7, 0, 0);

    const makeReserveBody = (idx: number) => ({
      hold_id: `dos-hold-${idx}`,
      app: 'marketplace',
      initiator: NODE_A,
      target: NODE_B,
      route_nodes: [NODE_A, NODE_C, NODE_B],
      route_length: 2,
      hop_index: 2,
      resource_key: `offer-${idx}`,
      qty: '1',
      amount: { amount: '10.0000', unit: 'RUB' },
    });

    // 1. Заполняем 50 активных HoldTicket (INTERCOOP_MAX_ACTIVE_HOLDS = 50).
    for (let i = 1; i <= 50; i += 1) {
      await nodeB.service.handleIncomingReserve(peerC, makeReserveBody(i), baseMs + i * 10);
    }
    expect(nodeB.holdRepo.items.size).toBe(50);

    // 2. 51-й..54-й запросы получают 429 INTERCOOP_RATE_LIMIT_EXCEEDED (превышен лимит 50 активных), degraded ещё нет.
    for (let i = 51; i <= 54; i += 1) {
      await expect(
        nodeB.service.handleIncomingReserve(peerC, makeReserveBody(i), baseMs + i * 10),
      ).rejects.toMatchObject({
        code: IntercoopErrorCode.INTERCOOP_RATE_LIMIT_EXCEEDED,
        httpStatus: 429,
      });
    }
    expect(nodeB.markLinkDegradedMock).not.toHaveBeenCalled();

    // 3. 5-е нарушение (INTERCOOP_DOS_ABUSE_THRESHOLD = 5) в скользящем окне 10 мин → автоперевод ребра в degraded!
    await expect(
      nodeB.service.handleIncomingReserve(peerC, makeReserveBody(55), baseMs + 55 * 10),
    ).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_RATE_LIMIT_EXCEEDED,
      httpStatus: 429,
    });
    expect(nodeB.markLinkDegradedMock).toHaveBeenCalledTimes(1);
    expect(nodeB.markLinkDegradedMock).toHaveBeenCalledWith(
      expect.objectContaining({ edge_key: peerC.edge_key }),
      IntercoopErrorCode.INTERCOOP_RATE_LIMIT_EXCEEDED,
      baseMs + 55 * 10,
    );

    // 4. Отдельно проверяем sliding-window rate limit 60 запросов/мин на IntercoopRateLimitStore.
    const redisFake = createInMemoryRedisZSet();
    const store = new IntercoopRateLimitStore(redisFake as unknown as never);
    const edge = 'b'.repeat(64);
    for (let i = 0; i < 60; i += 1) {
      const res = await store.recordReserveAttempt(edge, 60, baseMs + i * 500);
      expect(res.allowed).toBe(true);
    }
    const denied = await store.recordReserveAttempt(edge, 60, baseMs + 30_000);
    expect(denied.allowed).toBe(false);

    // После сдвига скользящего окна старше 60 с попытка снова разрешается.
    const recovered = await store.recordReserveAttempt(edge, 60, baseMs + 61_000);
    expect(recovered.allowed).toBe(true);

    // Нарушения старше 10 мин выпадают из скользящего окна злоупотреблений.
    for (let i = 0; i < INTERCOOP_DOS_ABUSE_THRESHOLD - 1; i += 1) {
      expect(await store.recordAbuseViolation(edge, baseMs + i * 1_000)).toBe(i + 1);
    }
    expect(await store.recordAbuseViolation(edge, baseMs + 11 * 60 * 1000)).toBe(1);
  });

  it('жёсткий бюджет 500 мс на onRoute(reserve), строгая .strict() Zod-валидация и отсечение анкетных ПДн (NFR2, NFR10)', async () => {
    const { nodeB } = buildThreeNodeMesh({
      targetHook: async (payload) => {
        if (payload.kind === 'reserve') {
          await new Promise((resolve) => {
            // timing: timeout — имитация зависшего обработчика приложения для проверки бюджета 500 мс
            setTimeout(resolve, 750);
          });
        }
        return { ok: true };
      },
    });
    setActiveNode(NODE_B);
    const peerC = makeAuthReq(NODE_C);

    // 1. Зависший onRoute('reserve') отбивается локальным таймаутом 500 мс (INTERCOOP_HOOK_TIMEOUT).
    const startedAt = Date.now();
    await expect(
      nodeB.controller.reserve(peerC, {
        hold_id: 'hold-slow-hook',
        app: 'marketplace',
        initiator: NODE_A,
        target: NODE_B,
        route_nodes: [NODE_A, NODE_C, NODE_B],
        route_length: 2,
        hop_index: 2,
        resource_key: 'offer-slow',
        qty: '1',
        amount: { amount: '100.0000', unit: 'RUB' },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT });
    expect(Date.now() - startedAt).toBeLessThan(700);

    // 2. Анкетные ПДн (passport_number, phone) отсекаются assertNoPersonalData до обработки.
    await expect(
      nodeB.controller.reserve(peerC, {
        hold_id: 'hold-pii',
        app: 'marketplace',
        initiator: NODE_A,
        target: NODE_B,
        route_nodes: [NODE_A, NODE_C, NODE_B],
        route_length: 2,
        hop_index: 2,
        resource_key: 'offer-pii',
        qty: '1',
        amount: { amount: '100.0000', unit: 'RUB' },
        metadata: { buyer: { passport_number: '123456', phone: '+79990001122' } },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN });

    // 3. Лишние поля вне схемы .strict() отклоняются INTERCOOP_INVALID_PAYLOAD.
    await expect(
      nodeB.controller.reserve(peerC, {
        hold_id: 'hold-strict',
        app: 'marketplace',
        initiator: NODE_A,
        target: NODE_B,
        route_nodes: [NODE_A, NODE_C, NODE_B],
        route_length: 2,
        hop_index: 2,
        resource_key: 'offer-strict',
        qty: '1',
        amount: { amount: '100.0000', unit: 'RUB' },
        unexpected_extra_field: true,
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD });
  });

  it('защищает инициаторский и зафиксированный резерв от подмены маршрута и несанкционированного Release/Compensate', async () => {
    const { nodeA, nodeB } = buildThreeNodeMesh();
    setActiveNode(NODE_A);
    const peerC = makeAuthReq(NODE_C).intercoopPeer!;

    await nodeA.adapter.reserve({
      hold_id: 'hold-authz-01',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-authz',
      qty: '1',
      amount: { amount: '250.0000', unit: 'RUB' },
    });

    // Сосед C не может отменить инициаторский резерв A напрямую.
    await expect(
      nodeA.service.handleIncomingRelease(peerC, { hold_id: 'hold-authz-01', app: 'marketplace' }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_PEER });
    expect(nodeA.holdRepo.items.get('hold-authz-01')?.status).toBe(IntercoopHoldStatus.RESERVED);

    // Подменённый Commit с укороченным маршрутом на цели отклоняется до вызова хука.
    setActiveNode(NODE_B);
    const hooksBefore = nodeB.hooksCalls.length;
    await expect(
      nodeB.service.handleIncomingCommit(peerC, {
        hold_id: 'hold-authz-01',
        app: 'marketplace',
        route_nodes: [NODE_C, NODE_B],
        route_length: 1,
        hop_index: 1,
        proof: { forged: true },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD });
    expect(nodeB.hooksCalls.length).toBe(hooksBefore);
    expect(nodeB.holdRepo.items.get('hold-authz-01')?.status).toBe(IntercoopHoldStatus.RESERVED);

    // После успешного Commit компенсация зафиксированного резерва запрещена.
    setActiveNode(NODE_A);
    await nodeA.adapter.commit({
      hold_id: 'hold-authz-01',
      app: 'marketplace',
      proof: { order_id: 'ord-authz' },
    });
    setActiveNode(NODE_B);
    await expect(
      nodeB.service.handleIncomingCompensate(peerC, {
        hold_id: 'hold-authz-01',
        app: 'marketplace',
        reason_code: IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED,
        message: 'late compensate',
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_HOLD_ALREADY_FINALIZED });
    expect(nodeB.holdRepo.items.get('hold-authz-01')?.status).toBe(IntercoopHoldStatus.COMMITTED);
  });

  it('не оставляет висящий промежуточный резерв при ошибке валидации и идемпотентно отвечает на параллельный Reserve того же hold_id', async () => {
    const { nodeA, nodeB } = buildThreeNodeMesh();
    setActiveNode(NODE_A);

    await expect(
      nodeA.adapter.reserve({
        hold_id: 'hold-bad-fx',
        target: NODE_B,
        app: 'marketplace',
        resource_key: 'offer-bad-fx',
        qty: '1',
        amount: { amount: '100.0000', unit: 'RUB' },
        metadata: { fx_quotes: [{ from_unit: 'RUB' }] },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD });
    expect(nodeA.holdRepo.items.size).toBe(0);

    const input = {
      hold_id: 'hold-parallel-same',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-parallel',
      qty: '1',
      amount: { amount: '120.0000', unit: 'RUB' },
    };
    const [first, second] = await Promise.all([nodeA.adapter.reserve(input), nodeA.adapter.reserve(input)]);
    expect(second).toEqual(first);
    expect(nodeB.hooksCalls.filter((c) => c.kind === 'reserve' && c.hold_id === 'hold-parallel-same')).toHaveLength(1);
  });

  it('отклоняет подмену подписей и fx_quotes в HoldTicket, валидирует ответ Commit и переиспользует подпись 1110 при ретрае', async () => {
    const fxQuotes: FxQuote[] = [
      {
        from_unit: 'RUB',
        to_unit: 'RUB',
        rate: '1',
        quoted_at: '2026-12-31T05:00:00.000Z',
        valid_until: '2026-12-31T06:00:00.000Z',
        oracle_source: 'identity',
      },
    ];

    // 1. Вредоносный сосед вставляет заранее поддельную подпись инициатора A в HoldTicket → INTERCOOP_INVALID_SIGNATURE.
    let legitTicket: HoldTicket | null = null;
    const { nodeA: cleanA } = buildThreeNodeMesh();
    setActiveNode(NODE_A);
    legitTicket = await cleanA.adapter.reserve({
      hold_id: 'hold-sig-inject',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-sig',
      qty: '1',
      amount: { amount: '100.0000', unit: 'RUB' },
      metadata: { fx_quotes: fxQuotes },
    });

    const { nodeA: sigInjectA } = buildThreeNodeMesh({
      overrideTransport: async (_sender, _baseUrl, path) => {
        if (path === '/intercoop/route/reserve' && legitTicket) {
          const downstreamSigs = legitTicket.signatures.filter((s) => s.account !== 'coopa');
          return {
            handled: true,
            result: {
              ...legitTicket,
              signatures: [
                ...downstreamSigs,
                {
                  chain_id: NODE_A.chain_id,
                  account: NODE_A.account,
                  signature: 'SIG_K1_forged_initiator_sig',
                  signed_at: '2026-12-31T05:00:00.000Z',
                },
              ],
            },
          };
        }
        return { handled: false };
      },
    });
    setActiveNode(NODE_A);
    await expect(
      sigInjectA.adapter.reserve({
        hold_id: 'hold-sig-inject',
        target: NODE_B,
        app: 'marketplace',
        resource_key: 'offer-sig',
        qty: '1',
        amount: { amount: '100.0000', unit: 'RUB' },
        metadata: { fx_quotes: fxQuotes },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE });

    // 2. Подмена fx_quotes в возвращённом HoldTicket отклоняется INTERCOOP_INVALID_PAYLOAD.
    const { nodeA: fxTamperA } = buildThreeNodeMesh({
      overrideTransport: async (_sender, _baseUrl, path) => {
        if (path === '/intercoop/route/reserve' && legitTicket) {
          return {
            handled: true,
            result: {
              ...legitTicket,
              fx_quotes: [],
              signatures: legitTicket.signatures.filter((s) => s.account !== 'coopa'),
            },
          };
        }
        return { handled: false };
      },
    });
    setActiveNode(NODE_A);
    await expect(
      fxTamperA.adapter.reserve({
        hold_id: 'hold-sig-inject',
        target: NODE_B,
        app: 'marketplace',
        resource_key: 'offer-sig',
        qty: '1',
        amount: { amount: '100.0000', unit: 'RUB' },
        metadata: { fx_quotes: fxQuotes },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD });

    // 3. Ответ Commit с committed: false отклоняется и не переводит резерв в COMMITTED;
    // при повторном Commit после сетевого сбоя countersignAsCoop не вызывается повторно.
    let failNextCommit = true;
    const { nodeA: retryA } = buildThreeNodeMesh({
      overrideTransport: async (_sender, _baseUrl, path) => {
        if (path === '/intercoop/route/commit' && failNextCommit) {
          failNextCommit = false;
          return { handled: true, result: { hold_id: 'hold-commit-retry', committed: false } };
        }
        return { handled: false };
      },
    });
    setActiveNode(NODE_A);
    await retryA.adapter.reserve({
      hold_id: 'hold-commit-retry',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-retry',
      qty: '0.00001',
      amount: { amount: '100.0000', unit: 'RUB' },
    });
    await expect(
      retryA.adapter.commit({
        hold_id: 'hold-commit-retry',
        app: 'marketplace',
        proof: { tx: 'tx-1' },
        document_hash: DOC_1110_HASH,
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_TRANSIT_COMMIT_FAILED });
    expect(retryA.holdRepo.items.get('hold-commit-retry')?.status).toBe(IntercoopHoldStatus.RESERVED);
    expect(retryA.countersignMock).toHaveBeenCalledTimes(1);

    const committed = await retryA.adapter.commit({
      hold_id: 'hold-commit-retry',
      app: 'marketplace',
      proof: { tx: 'tx-1' },
      document_hash: DOC_1110_HASH,
    });
    expect(committed.committed).toBe(true);
    expect(retryA.countersignMock).toHaveBeenCalledTimes(1);
  });

  it('освобождает резерв в приложении при таймауте onRoute(reserve) и позволяет fallback с тем же hold_id после каскадного отката', async () => {
    // 1. Таймаут 500 мс на onRoute('reserve') шлёт release в приложение (не оставляя висящий остаток).
    const { nodeB: timeoutB } = buildThreeNodeMesh({
      targetHook: async (payload) => {
        if (payload.kind === 'reserve') {
          await new Promise((resolve) => {
            // timing: timeout — имитация медленного хука для проверки компенсационного release
            setTimeout(resolve, 560);
          });
        }
        return { ok: true };
      },
    });
    setActiveNode(NODE_B);
    await expect(
      timeoutB.controller.reserve(makeAuthReq(NODE_C), {
        hold_id: 'hold-timeout-cleanup',
        app: 'marketplace',
        initiator: NODE_A,
        target: NODE_B,
        route_nodes: [NODE_A, NODE_C, NODE_B],
        route_length: 2,
        hop_index: 2,
        resource_key: 'offer-timeout-cleanup',
        qty: '1',
        amount: { amount: '100.0000', unit: 'RUB' },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT });
    expect(timeoutB.holdRepo.items.size).toBe(0);
    expect(timeoutB.hooksCalls.some((c) => c.kind === 'release' && c.hold_id === 'hold-timeout-cleanup')).toBe(true);
    await new Promise((resolve) => {
      // timing: timeout — дожидаемся завершения позднего ответа хука, чтобы не оставлять открытый таймер в Jest
      setTimeout(resolve, 100);
    });

    // 2. Fallback на альтернативный маршрут A → C2 → B с тем же hold_id работает даже если B
    // успел создать резерв на отклонённой ветке A → C → B и получил reserve_cascade_rollback.
    let dropFirstCResponse = true;
    const { nodeA, nodeC, nodeC2, nodeB } = buildThreeNodeMesh({
      includeAlternativeRoute: true,
      overrideTransport: async (sender, baseUrl, path, body) => {
        if (
          dropFirstCResponse &&
          sender.account === 'coopa' &&
          baseUrl === 'https://coopc.coop.test' &&
          path === '/intercoop/route/reserve'
        ) {
          dropFirstCResponse = false;
          // Выполняем реальный reserve на C→B, затем имитируем потерю ответа к A (таймаут).
          const prevNode: IntercoopNodeRef = { chain_id: config.blockchain.id, account: config.coopname };
          setActiveNode(NODE_C);
          try {
            await nodeC.controller.reserve(makeAuthReq(NODE_A), body);
          } finally {
            setActiveNode(prevNode);
          }
          throw new IntercoopError(IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE, 'Response lost after reserve', {
            retryable: true,
          });
        }
        return { handled: false };
      },
    });
    setActiveNode(NODE_A);
    const ticket = await nodeA.adapter.reserve({
      hold_id: 'hold-same-id-fallback',
      target: NODE_B,
      app: 'marketplace',
      resource_key: 'offer-same-id',
      qty: '1',
      amount: { amount: '300.0000', unit: 'RUB' },
    });
    expect(ticket.route_nodes).toEqual([NODE_A, NODE_C2, NODE_B]);
    expect(nodeC.holdRepo.items.size).toBe(0);
    expect(nodeC2?.holdRepo.items.get('hold-same-id-fallback')?.status).toBe(IntercoopHoldStatus.RESERVED);
    expect(nodeB.holdRepo.items.get('hold-same-id-fallback')?.edge_key).toBe(
      edgeKeyOf(NODE_C2.chain_id, NODE_C2.account),
    );
    expect(nodeB.hooksCalls.some((c) => c.kind === 'release' && c.hold_id === 'hold-same-id-fallback')).toBe(true);
  });
});
