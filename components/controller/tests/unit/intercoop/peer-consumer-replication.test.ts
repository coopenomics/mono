import { PrivateKey } from '@wharfkit/antelope';
import {
  canonicalJcs,
  edgeKeyOf,
  IntercoopChangeOp,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type ChangelogEnvelope,
  type IIntercoopHooksDispatcher,
  type LinkStateAnnouncement,
} from '@coopenomics/intercoop';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { ChangelogOutboxService } from '~/application/intercoop/services/changelog-outbox.service';
import type { GraphRouterService } from '~/application/intercoop/services/graph-router.service';
import {
  EnvelopeProcessOutcome,
  PeerConsumerService,
} from '~/application/intercoop/services/peer-consumer.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type {
  IntercoopChangelogItem,
  IntercoopChangelogRepository,
  IntercoopPeerCursorItem,
  IntercoopPeerCursorRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { IntercoopPeerSignatureVerifier } from '~/infrastructure/intercoop/crypto/intercoop-peer-signature.verifier';
import {
  fastSha256Hex,
  signChangelogOrigin,
  signLinkStateAnnouncement,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import type { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import type { PermissionKeyCache } from '~/infrastructure/intercoop/redis/intercoop-redis.stores';
import type { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';

const CHAIN_A = config.blockchain.id.toLowerCase();
const COOP_A = config.coopname.toLowerCase();
const CHAIN_B = 'b'.repeat(64);
const COOP_B = 'coopbeta';
const CHAIN_C = 'c'.repeat(64);
const COOP_C = 'coopgamma';

function buildSignedEnvelope(params: {
  seq: string;
  originChainId: string;
  originCoop: string;
  originSeq: string;
  hopCount: number;
  maxHops?: number;
  app?: string;
  entityType?: string;
  entityKey?: string;
  payload: Record<string, unknown>;
  wif: string;
}): ChangelogEnvelope {
  const app = params.app ?? 'marketplace';
  const entityType = params.entityType ?? 'offer';
  const entityKey = params.entityKey ?? 'offer-1';
  const maxHops = params.maxHops ?? 10;
  const createdAt = '2026-12-30T12:00:00.000Z';
  const payloadHash = fastSha256Hex(canonicalJcs(params.payload));
  const originSig = signChangelogOrigin(
    {
      origin_chain_id: params.originChainId,
      origin_coop: params.originCoop,
      origin_seq: params.originSeq,
      max_hops: maxHops,
      app,
      entity_type: entityType,
      entity_key: entityKey,
      op: IntercoopChangeOp.UPSERT,
      dto_version: '1.0',
      payload_hash: payloadHash,
      proof: null,
      created_at: createdAt,
    },
    params.wif,
  );

  return {
    seq: params.seq,
    origin_chain_id: params.originChainId,
    origin_coop: params.originCoop,
    origin_seq: params.originSeq,
    hop_count: params.hopCount,
    max_hops: maxHops,
    app,
    entity_type: entityType,
    entity_key: entityKey,
    op: IntercoopChangeOp.UPSERT,
    dto_version: '1.0',
    payload: params.payload,
    payload_hash: payloadHash,
    proof: null,
    origin_sig: originSig,
    created_at: createdAt,
  };
}

function makeLink(peerChain: string, peerAccount: string, endpointUrl: string): IntercoopLinkDomainEntity {
  return new IntercoopLinkDomainEntity(
    {
      _id: `link-${peerAccount}`,
      status: IntercoopLinkStatus.ACTIVE,
      endpoint_url: endpointUrl,
      peer_rpc_url: `https://rpc.${peerAccount}.coop`,
      present: true,
    },
    {
      link_id: '1',
      coopname: COOP_A,
      edge_key: edgeKeyOf(peerChain, peerAccount),
      peer_chain_id: peerChain,
      peer_account: peerAccount,
      blockchain_status: 1,
      manifest_mode: IntercoopManifestMode.ANO_SIGNED,
      manifest_hash: '1'.repeat(64),
      protocol_min: 1,
      protocol_max: 1,
      outbound_balance: '0.0000 RUB',
      inbound_balance: '0.0000 RUB',
      open_balance_limit: '100000.0000 RUB',
      decayed_clearing_vol: '0',
      decay_updated_at: null,
      ledger_chain_hash: '0'.repeat(64),
      ledger_seq: '0',
      last_reconcile_hash: '0'.repeat(64),
      last_reconcile_at: null,
      enabled_apps: ['marketplace'],
    },
  );
}

function createMemoryHarness(keysByNode: Map<string, string[]>) {
  const cursors = new Map<string, IntercoopPeerCursorItem>();
  const changelogRows: IntercoopChangelogItem[] = [];
  let localSeq = 0n;

  const cursorRepo: IntercoopPeerCursorRepository = {
    async find(edgeKey, app) {
      return cursors.get(`${edgeKey.toLowerCase()}:${app}`) ?? null;
    },
    async findByEdge(edgeKey) {
      const prefix = `${edgeKey.toLowerCase()}:`;
      return [...cursors.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
    },
    async findAll() {
      return [...cursors.values()];
    },
    async upsert(edgeKey, app, lastSeq, syncedAt = new Date()) {
      const key = `${edgeKey.toLowerCase()}:${app}`;
      const existing = cursors.get(key);
      const nextSeq = existing && BigInt(existing.last_seq) > lastSeq ? BigInt(existing.last_seq) : lastSeq;
      cursors.set(key, {
        edge_key: edgeKey.toLowerCase(),
        app,
        last_seq: nextSeq.toString(),
        last_sync_at: syncedAt,
        updated_at: syncedAt,
      });
    },
  };

  const changelogRepo: IntercoopChangelogRepository = {
    async insert(entry) {
      const exists = changelogRows.some(
        (r) =>
          r.origin_chain_id === entry.origin_chain_id.toLowerCase() &&
          r.origin_coop === entry.origin_coop.toLowerCase() &&
          r.origin_seq === String(entry.origin_seq),
      );
      if (exists) return null;
      localSeq += 1n;
      const item: IntercoopChangelogItem = {
        ...entry,
        seq: localSeq.toString(),
        origin_chain_id: entry.origin_chain_id.toLowerCase(),
        origin_coop: entry.origin_coop.toLowerCase(),
        origin_seq: String(entry.origin_seq),
        payload_hash: entry.payload_hash.toLowerCase(),
        created_at: entry.created_at ?? new Date(),
      };
      changelogRows.push(item);
      return item;
    },
    async insertLocal() {
      throw new Error('not used in test');
    },
    async insertRelayedWithCursor(entry, cursor) {
      const inserted = await changelogRepo.insert(entry);
      await cursorRepo.upsert(cursor.edgeKey, cursor.app, cursor.lastSeq, cursor.syncedAt);
      return inserted;
    },
    async existsByOrigin(originChainId, originCoop, originSeq) {
      return changelogRows.some(
        (r) =>
          r.origin_chain_id === originChainId.toLowerCase() &&
          r.origin_coop === originCoop.toLowerCase() &&
          r.origin_seq === originSeq.toString(),
      );
    },
    async findSince() {
      return [];
    },
    async countByApp() {
      return {};
    },
    async findLatestSnapshot() {
      return { seq: localSeq, items: [] };
    },
    async getMinSeq() {
      return changelogRows.length ? BigInt(changelogRows[0].seq) : null;
    },
    async getMaxSeq() {
      return localSeq;
    },
    async deleteOlderThan() {
      return 0;
    },
    async compactOlderThan() {
      return { deletedCount: 0, maxDeletedSeq: null };
    },
    async notify() {
      return;
    },
  };

  const logger = {
    setContext: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as WinstonLoggerService;

  const httpClient = {
    resolveSigningWif: jest.fn(),
    requestJson: jest.fn(),
    openEventStream: jest.fn(),
  } as unknown as IntercoopHttpClient;

  const keyCache = {
    get: jest.fn(async (chainId: string, account: string) => keysByNode.get(`${chainId}:${account}`) ?? null),
    set: jest.fn(),
  } as unknown as PermissionKeyCache;

  const multiChainClient = {
    getRegisteredRpcUrl: jest.fn().mockReturnValue(null),
    getAccount: jest.fn().mockResolvedValue(null),
  } as unknown as MultiChainReadClient;

  const linkRepo = {
    findByPeer: jest.fn().mockResolvedValue(null),
    findByStatuses: jest.fn().mockResolvedValue([]),
    findByEdgeKey: jest.fn().mockResolvedValue(null),
  } as unknown as IntercoopLinkRepository;

  const verifier = new IntercoopPeerSignatureVerifier(multiChainClient, keyCache, linkRepo);
  const outbox = new ChangelogOutboxService(changelogRepo, httpClient, logger, null, null);
  const graphRouter = {
    applyAnnouncement: jest.fn().mockResolvedValue(true),
  } as unknown as GraphRouterService;

  const hooksDispatcher = {
    dispatchSync: jest.fn().mockResolvedValue({ applied: true, applied_count: 1 }),
    dispatchRoute: jest.fn(),
    dispatchClearingEvent: jest.fn(),
  } as unknown as IIntercoopHooksDispatcher;

  const consumer = new PeerConsumerService(
    linkRepo,
    cursorRepo,
    outbox,
    graphRouter,
    httpClient,
    verifier,
    logger,
    hooksDispatcher,
  );

  return {
    consumer,
    cursors,
    changelogRows,
    cursorRepo,
    linkRepo,
    httpClient,
    graphRouter,
    hooksDispatcher,
    logger,
  };
}

describe('PeerConsumerService — репликация без петель, BigInt, 410 Gone и NFR5', () => {
  const privA = PrivateKey.generate('K1');
  const privB = PrivateKey.generate('K1');
  const privC = PrivateKey.generate('K1');

  const keysByNode = new Map<string, string[]>([
    [`${CHAIN_A}:${COOP_A}`, [privA.toPublic().toString()]],
    [`${CHAIN_B}:${COOP_B}`, [privB.toPublic().toString()]],
    [`${CHAIN_C}:${COOP_C}`, [privC.toPublic().toString()]],
  ]);

  const linkB = makeLink(CHAIN_B, COOP_B, 'https://beta.coop');
  const linkC = makeLink(CHAIN_C, COOP_C, 'https://gamma.coop');

  it('перезапускает SSE-воркер при подключении приложения (enabled_apps) или смене endpoint_url', async () => {
    const h = createMemoryHarness(keysByNode);
    const link = makeLink(CHAIN_B, COOP_B, 'https://beta.coop');
    (h.linkRepo.findByStatuses as jest.Mock).mockResolvedValue([link]);

    const oldAbort = new AbortController();
    (h.consumer as any).workers.set(link.edge_key!, {
      edgeKey: link.edge_key!,
      signature: 'https://beta.coop|marketplace',
      abortController: oldAbort,
      consecutiveErrors: 0,
      lastError: null,
      lastSyncAtMs: null,
    });
    const startSpy = jest
      .spyOn(h.consumer as any, 'startPeerWorker')
      .mockImplementation(() => undefined);

    await h.consumer.reconcilePeerWorkers();
    expect(startSpy).not.toHaveBeenCalled();
    expect(oldAbort.signal.aborted).toBe(false);

    // enableapp добавил приложение interprobe -> подписка SSE должна перезапуститься с новым списком apps
    link.enabled_apps = ['marketplace', 'interprobe'];
    await h.consumer.reconcilePeerWorkers();
    expect(oldAbort.signal.aborted).toBe(true);
    expect(startSpy).toHaveBeenCalledWith(link.edge_key, 'https://beta.coop|interprobe,marketplace');

    // смена endpoint_url тоже меняет подпись воркера
    const currentAbort = new AbortController();
    (h.consumer as any).workers.set(link.edge_key!, {
      edgeKey: link.edge_key!,
      signature: 'https://beta.coop|interprobe,marketplace',
      abortController: currentAbort,
      consecutiveErrors: 0,
      lastError: null,
      lastSyncAtMs: null,
    });
    startSpy.mockClear();
    link.endpoint_url = 'https://beta-new.coop/';
    await h.consumer.reconcilePeerWorkers();
    expect(currentAbort.signal.aborted).toBe(true);
    expect(startSpy).toHaveBeenCalledWith(link.edge_key, 'https://beta-new.coop|interprobe,marketplace');
  });

  it('исключает петли в циклическом графе A↔B↔C↔A, ретранслирует с hop_count+1 и сохраняет origin_sig (NFR16)', async () => {
    const h = createMemoryHarness(keysByNode);

    // 1. Запись от B (hop_count=0) поступает напрямую от B -> применяется и ретранслируется с hop_count=1
    const fromB = buildSignedEnvelope({
      seq: '10',
      originChainId: CHAIN_B,
      originCoop: COOP_B,
      originSeq: '10',
      hopCount: 0,
      payload: { sku: 'honey-1', price: '800.0000' },
      wif: privB.toWif(),
    });
    const res1 = await h.consumer.processIncomingEnvelope(linkB, fromB);
    expect(res1.outcome).toBe(EnvelopeProcessOutcome.APPLIED);
    expect(h.hooksDispatcher.dispatchSync).toHaveBeenCalledTimes(1);
    expect(h.changelogRows).toHaveLength(1);
    expect(h.changelogRows[0].hop_count).toBe(1);
    expect(h.changelogRows[0].origin_sig).toBe(fromB.origin_sig);

    // 2. Та же запись от B поступает по второму ребру цикла через C (hop_count=1, другой локальный seq=77 у C)
    //    -> идемпотентный дедуп по UNIQUE (origin_chain_id, origin_coop, origin_seq), onSync НЕ повторяется!
    const fromBviaC: ChangelogEnvelope = { ...fromB, seq: '77', hop_count: 1 };
    const res2 = await h.consumer.processIncomingEnvelope(linkC, fromBviaC);
    expect(res2.outcome).toBe(EnvelopeProcessOutcome.DUPLICATE);
    expect(h.hooksDispatcher.dispatchSync).toHaveBeenCalledTimes(1);
    expect(h.changelogRows).toHaveLength(1);

    // 3. Собственное событие A, вернувшееся по циклу через C -> LOOP_DROPPED, не применяется и не ретранслируется
    const ownReturning = buildSignedEnvelope({
      seq: '78',
      originChainId: CHAIN_A,
      originCoop: COOP_A,
      originSeq: '5',
      hopCount: 2,
      payload: { sku: 'own-item' },
      wif: privA.toWif(),
    });
    const res3 = await h.consumer.processIncomingEnvelope(linkC, ownReturning);
    expect(res3.outcome).toBe(EnvelopeProcessOutcome.LOOP_DROPPED);
    expect(h.hooksDispatcher.dispatchSync).toHaveBeenCalledTimes(1);

    // 4. Запись с hop_count === max_hops (10) -> HOP_LIMIT_DROPPED
    const tooDeep = buildSignedEnvelope({
      seq: '79',
      originChainId: CHAIN_C,
      originCoop: COOP_C,
      originSeq: '99',
      hopCount: 10,
      maxHops: 10,
      payload: { sku: 'deep-item' },
      wif: privC.toWif(),
    });
    const res4 = await h.consumer.processIncomingEnvelope(linkC, tooDeep);
    expect(res4.outcome).toBe(EnvelopeProcessOutcome.HOP_LIMIT_DROPPED);
    expect(h.hooksDispatcher.dispatchSync).toHaveBeenCalledTimes(1);
  });

  it('сравнивает курсоры last_seq строго через BigInt (точность выше Number.MAX_SAFE_INTEGER)', async () => {
    const h = createMemoryHarness(keysByNode);
    const baseSeq = 9007199254740993n; // 2^53 + 1: Number(baseSeq) === Number(baseSeq + 1n)!
    const nextSeq = 9007199254740994n;

    await h.cursorRepo.upsert(linkB.edge_key!, 'marketplace', baseSeq);

    const stale = buildSignedEnvelope({
      seq: baseSeq.toString(),
      originChainId: CHAIN_B,
      originCoop: COOP_B,
      originSeq: baseSeq.toString(),
      hopCount: 0,
      payload: { sku: 'old' },
      wif: privB.toWif(),
    });
    expect((await h.consumer.processIncomingEnvelope(linkB, stale)).outcome).toBe(
      EnvelopeProcessOutcome.STALE_CURSOR_SKIPPED,
    );

    const fresh = buildSignedEnvelope({
      seq: nextSeq.toString(),
      originChainId: CHAIN_B,
      originCoop: COOP_B,
      originSeq: nextSeq.toString(),
      hopCount: 0,
      payload: { sku: 'fresh' },
      wif: privB.toWif(),
    });
    expect((await h.consumer.processIncomingEnvelope(linkB, fresh)).outcome).toBe(
      EnvelopeProcessOutcome.APPLIED,
    );
    const savedCursor = await h.cursorRepo.find(linkB.edge_key!, 'marketplace');
    expect(savedCursor?.last_seq).toBe(nextSeq.toString());
  });

  it('выполняет полное восстановление по /intercoop/snapshot при получении 410 Gone (NFR4)', async () => {
    const h = createMemoryHarness(keysByNode);

    const snapItem = buildSignedEnvelope({
      seq: '500',
      originChainId: CHAIN_B,
      originCoop: COOP_B,
      originSeq: '500',
      hopCount: 0,
      payload: { sku: 'cheese-1', qty: '7' },
      wif: privB.toWif(),
    });
    const peerLinkState: LinkStateAnnouncement = signLinkStateAnnouncement(
      {
        coop: COOP_B,
        chain_id: CHAIN_B,
        neighbors: [
          {
            peer: COOP_A,
            peer_chain_id: CHAIN_A,
            status: IntercoopLinkStatus.ACTIVE,
            apps: ['marketplace'],
          },
        ],
        seq: '12',
        timestamp: '2026-12-30T12:00:00.000Z',
      },
      privB.toWif(),
    );

    (h.httpClient.requestJson as jest.Mock).mockImplementation(async (opts: { path: string }) => {
      if (opts.path.startsWith('/intercoop/changes')) {
        throw new IntercoopError(IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED, 'Cursor expired', {
          httpStatus: 410,
          retryable: false,
        });
      }
      if (opts.path.startsWith('/intercoop/snapshot')) {
        return {
          seq: '500',
          generated_at: '2026-12-30T12:01:00.000Z',
          items: [snapItem],
          link_state: peerLinkState,
        };
      }
      throw new Error(`Unexpected path: ${opts.path}`);
    });

    const applied = await h.consumer.pollPeerOnce(linkB);
    expect(applied).toBe(1);
    expect(h.graphRouter.applyAnnouncement).toHaveBeenCalledWith(peerLinkState, {
      rpcUrlHint: linkB.peer_rpc_url,
      requireCryptographicCheck: true,
    });
    expect(h.hooksDispatcher.dispatchSync).toHaveBeenCalledWith('marketplace', {
      kind: 'snapshot',
      app: 'marketplace',
      peer: { chain_id: CHAIN_B, account: COOP_B },
      seq: '500',
      items: [snapItem],
    });
    // Ретранслировано дальше с hop_count + 1 и курсор обновлён до 500
    expect(h.changelogRows).toHaveLength(1);
    expect(h.changelogRows[0].hop_count).toBe(1);
    expect((await h.cursorRepo.find(linkB.edge_key!, 'marketplace'))?.last_seq).toBe('500');
  });

  it('не доставляет приложению одно событие дважды при одновременном приходе по двум рёбрам цикла', async () => {
    const h = createMemoryHarness(keysByNode);
    const fromB = buildSignedEnvelope({
      seq: '42',
      originChainId: CHAIN_B,
      originCoop: COOP_B,
      originSeq: '42',
      hopCount: 0,
      payload: { sku: 'same-origin' },
      wif: privB.toWif(),
    });

    const [r1, r2] = await Promise.all([
      h.consumer.processIncomingEnvelope(linkB, fromB),
      h.consumer.processIncomingEnvelope(linkC, { ...fromB, seq: '142' }),
    ]);

    expect([r1.outcome, r2.outcome].sort()).toEqual([
      EnvelopeProcessOutcome.APPLIED,
      EnvelopeProcessOutcome.DUPLICATE,
    ]);
    expect(h.hooksDispatcher.dispatchSync).toHaveBeenCalledTimes(1);
    expect(h.changelogRows).toHaveLength(1);
  });

  it('ограничивает max_hops ретранслированной записи локальной настройкой и не пересылает её дальше лимита', async () => {
    const configuredMax = config.intercoop.max_hops;
    if (configuredMax >= 32) return;
    const h = createMemoryHarness(keysByNode);
    const envelope = buildSignedEnvelope({
      seq: '50',
      originChainId: CHAIN_B,
      originCoop: COOP_B,
      originSeq: '50',
      hopCount: configuredMax - 1,
      maxHops: 32,
      payload: { sku: 'near-limit' },
      wif: privB.toWif(),
    });

    const result = await h.consumer.processIncomingEnvelope(linkB, envelope);
    expect(result.outcome).toBe(EnvelopeProcessOutcome.APPLIED);
    expect(h.changelogRows).toHaveLength(1);
    expect(h.changelogRows[0].hop_count).toBe(configuredMax);
    expect(h.changelogRows[0].max_hops).toBe(configuredMax);
  });

  it('передаёт приложению пустой snapshot при 410, чтобы оно очистило удалённые сущности', async () => {
    const h = createMemoryHarness(keysByNode);
    (h.httpClient.requestJson as jest.Mock).mockImplementation(async (opts: { path: string }) => {
      if (opts.path.startsWith('/intercoop/changes')) {
        throw new IntercoopError(IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED, 'Cursor expired', {
          httpStatus: 410,
          retryable: false,
        });
      }
      if (opts.path.startsWith('/intercoop/snapshot')) {
        return { seq: '700', generated_at: '2026-12-30T12:01:00.000Z', items: [] };
      }
      throw new Error(`Unexpected path: ${opts.path}`);
    });

    await h.consumer.pollPeerOnce(linkB);
    expect(h.hooksDispatcher.dispatchSync).toHaveBeenCalledWith('marketplace', {
      kind: 'snapshot',
      app: 'marketplace',
      peer: { chain_id: CHAIN_B, account: COOP_B },
      seq: '700',
      items: [],
    });
    expect((await h.cursorRepo.find(linkB.edge_key!, 'marketplace'))?.last_seq).toBe('700');
    expect((await h.cursorRepo.find(linkB.edge_key!, 'intercoop'))?.last_seq).toBe('700');
  });

  it('потоково читает SSE-события и heartbeat, не продвигает курсор при отказе onSync и изолирует падение партнёра (NFR5)', async () => {
    const h = createMemoryHarness(keysByNode);
    const ev = buildSignedEnvelope({
      seq: '1',
      originChainId: CHAIN_B,
      originCoop: COOP_B,
      originSeq: '1',
      hopCount: 0,
      payload: { sku: 'milk-1' },
      wif: privB.toWif(),
    });

    // Сначала имитируем временный отказ хука приложения -> курсор не двигается (at-least-once)
    (h.hooksDispatcher.dispatchSync as jest.Mock).mockRejectedValueOnce(
      new IntercoopError(IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT, 'Container restarting', {
        retryable: true,
      }),
    );
    await expect(h.consumer.processIncomingEnvelope(linkB, ev)).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT,
    });
    expect(await h.cursorRepo.find(linkB.edge_key!, 'marketplace')).toBeNull();
    expect(h.changelogRows).toHaveLength(0);

    // Затем SSE доставляет heartbeat и то же событие успешно
    const encoder = new TextEncoder();
    const ssePayload = `: heartbeat 2026-12-30T12:00:00.000Z\n\nid: 1\nevent: change\ndata: ${JSON.stringify(ev)}\n\n`;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(ssePayload.slice(0, 45)));
        controller.enqueue(encoder.encode(ssePayload.slice(45)));
        controller.close();
      },
    });
    (h.httpClient.openEventStream as jest.Mock).mockResolvedValue({ body: stream });

    await h.consumer.streamPeerOnce(linkB);
    expect(h.changelogRows).toHaveLength(1);
    expect((await h.cursorRepo.find(linkB.edge_key!, 'marketplace'))?.last_seq).toBe('1');
    // Курсоры остальных подписанных приложений тоже синхронно продвигаются в SSE-потоке
    expect((await h.cursorRepo.find(linkB.edge_key!, 'intercoop'))?.last_seq).toBe('1');

    // Экспоненциальный backoff растёт от 1 с до 60 с
    expect(h.consumer.computeBackoffMs(1)).toBe(1_000);
    expect(h.consumer.computeBackoffMs(2)).toBe(2_000);
    expect(h.consumer.computeBackoffMs(3)).toBe(4_000);
    expect(h.consumer.computeBackoffMs(10)).toBe(60_000);

    // Недоступность партнёра C бросает ошибку для C, но не мешает работе с B (NFR5)
    (h.httpClient.requestJson as jest.Mock).mockImplementation(async (opts: { baseUrl: string }) => {
      if (opts.baseUrl === 'https://gamma.coop') {
        throw new IntercoopError(IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE, 'ECONNREFUSED', {
          retryable: true,
        });
      }
      return { items: [], next_seq: '1', has_more: false };
    });
    await expect(h.consumer.pollPeerOnce(linkC)).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
    });
    await expect(h.consumer.pollPeerOnce(linkB)).resolves.toBe(0);
  });

  it('отклоняет поддельный snapshot.link_state чужого узла и не двигает курсоры при сбое в середине снимка', async () => {
    const h = createMemoryHarness(keysByNode);
    const foreignLinkState: LinkStateAnnouncement = signLinkStateAnnouncement(
      {
        coop: COOP_C,
        chain_id: CHAIN_C,
        neighbors: [],
        seq: '1',
        timestamp: '2026-12-30T12:00:00.000Z',
      },
      privC.toWif(),
    );

    // 1. Сосед B пытается подсунуть link_state от имени чужого узла C
    (h.httpClient.requestJson as jest.Mock).mockResolvedValueOnce({
      seq: '900',
      generated_at: '2026-12-30T12:01:00.000Z',
      items: [],
      link_state: foreignLinkState,
    });
    await expect(h.consumer.recoverFromSnapshot(linkB)).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
    });
    expect(await h.cursorRepo.find(linkB.edge_key!, 'marketplace')).toBeNull();
    expect(await h.cursorRepo.find(linkB.edge_key!, 'intercoop')).toBeNull();

    // 2. Сбой доставки снимка приложению оставляет курсоры всех приложений на прежнем уровне
    const validLinkState = signLinkStateAnnouncement(
      {
        coop: COOP_B,
        chain_id: CHAIN_B,
        neighbors: [],
        seq: '2',
        timestamp: '2026-12-30T12:00:00.000Z',
      },
      privB.toWif(),
    );
    const sysEnv = buildSignedEnvelope({
      seq: '899',
      originChainId: CHAIN_B,
      originCoop: COOP_B,
      originSeq: '899',
      hopCount: 0,
      app: 'intercoop',
      entityType: 'link_state',
      entityKey: `${CHAIN_B}:${COOP_B}`,
      payload: validLinkState as unknown as Record<string, unknown>,
      wif: privB.toWif(),
    });
    const appEnv = buildSignedEnvelope({
      seq: '900',
      originChainId: CHAIN_B,
      originCoop: COOP_B,
      originSeq: '900',
      hopCount: 0,
      app: 'marketplace',
      entityKey: 'offer-snap',
      payload: { sku: 'snap-1' },
      wif: privB.toWif(),
    });

    (h.httpClient.requestJson as jest.Mock).mockResolvedValueOnce({
      seq: '900',
      generated_at: '2026-12-30T12:01:00.000Z',
      items: [sysEnv, appEnv],
      link_state: validLinkState,
    });
    (h.hooksDispatcher.dispatchSync as jest.Mock).mockRejectedValueOnce(
      new IntercoopError(IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT, 'Container restarting', {
        retryable: true,
      }),
    );

    await expect(h.consumer.recoverFromSnapshot(linkB)).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT,
    });
    // Ни системный, ни прикладной курсор не сдвинулись до 900 после сбоя
    expect(await h.cursorRepo.find(linkB.edge_key!, 'intercoop')).toBeNull();
    expect(await h.cursorRepo.find(linkB.edge_key!, 'marketplace')).toBeNull();
  });
});
