import { EventEmitter } from 'node:events';
import { PrivateKey } from '@wharfkit/antelope';
import {
  canonicalJcs,
  edgeKeyOf,
  IntercoopChangeOp,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type LinkStateAnnouncement,
} from '@coopenomics/intercoop';
import {
  changesResponseSchema,
  snapshotResponseSchema,
} from '@coopenomics/intercoop/schemas';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { FederationSyncPortAdapter } from '~/application/intercoop/adapters/federation-sync.adapter';
import {
  INTERCOOP_SSE_HEARTBEAT_MS,
  IntercoopSyncController,
} from '~/application/intercoop/controllers/intercoop-sync.controller';
import type {
  AuthenticatedIntercoopPeer,
  IntercoopAuthenticatedRequest,
} from '~/application/intercoop/guards/intercoop-auth.guard';
import { ChangelogOutboxService } from '~/application/intercoop/services/changelog-outbox.service';
import type { GraphRouterService } from '~/application/intercoop/services/graph-router.service';
import type { PeerConsumerService } from '~/application/intercoop/services/peer-consumer.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { INTERCOOP_CHANGELOG_NOTIFY_CHANNEL } from '~/domain/intercoop/events/intercoop.events';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type {
  IntercoopChangelogInsert,
  IntercoopChangelogItem,
  IntercoopChangelogLocalDraft,
  IntercoopChangelogRepository,
  IntercoopPeerCursorItem,
  IntercoopPeerCursorRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import {
  buildChangelogOriginJcs,
  fastSha256Hex,
  signLinkStateAnnouncement,
  verifyIntercoopMessageSignature,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import type { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import type { IntercoopChangelogWatermarkStore } from '~/infrastructure/intercoop/redis/intercoop-redis.stores';

const PEER_CHAIN = 'b'.repeat(64);
const PEER_ACCOUNT = 'coopbeta';
const PEER_EDGE_KEY = edgeKeyOf(PEER_CHAIN, PEER_ACCOUNT);

function createInMemoryChangelogRepo(): IntercoopChangelogRepository & {
  rows: IntercoopChangelogItem[];
  notifications: Array<{ channel: string; payload: string }>;
} {
  let seqCounter = 0n;
  const rows: IntercoopChangelogItem[] = [];
  const notifications: Array<{ channel: string; payload: string }> = [];

  const repo: IntercoopChangelogRepository & {
    rows: IntercoopChangelogItem[];
    notifications: Array<{ channel: string; payload: string }>;
  } = {
    rows,
    notifications,
    async insert(entry: IntercoopChangelogInsert) {
      const dup = rows.find(
        (r) =>
          r.origin_chain_id === entry.origin_chain_id.toLowerCase() &&
          r.origin_coop === entry.origin_coop.toLowerCase() &&
          r.origin_seq === String(entry.origin_seq),
      );
      if (dup) return null;
      seqCounter += 1n;
      const item: IntercoopChangelogItem = {
        ...entry,
        seq: seqCounter.toString(),
        origin_chain_id: entry.origin_chain_id.toLowerCase(),
        origin_coop: entry.origin_coop.toLowerCase(),
        origin_seq: String(entry.origin_seq),
        payload_hash: entry.payload_hash.toLowerCase(),
        created_at: entry.created_at ?? new Date(),
      };
      rows.push(item);
      return item;
    },
    async insertLocal(draft: IntercoopChangelogLocalDraft, sign: (originSeq: bigint) => string) {
      seqCounter += 1n;
      const originSeq = seqCounter;
      const sig = sign(originSeq);
      const item: IntercoopChangelogItem = {
        ...draft,
        seq: originSeq.toString(),
        origin_chain_id: draft.origin_chain_id.toLowerCase(),
        origin_coop: draft.origin_coop.toLowerCase(),
        origin_seq: originSeq.toString(),
        origin_sig: sig,
        payload_hash: draft.payload_hash.toLowerCase(),
        created_at: draft.created_at ?? new Date(),
      };
      rows.push(item);
      return item;
    },
    async insertRelayedWithCursor(entry) {
      return repo.insert(entry);
    },
    async countByApp() {
      return rows.reduce<Record<string, number>>((acc, r) => {
        acc[r.app] = (acc[r.app] ?? 0) + 1;
        return acc;
      }, {});
    },
    async existsByOrigin(originChainId, originCoop, originSeq) {
      return rows.some(
        (r) =>
          r.origin_chain_id === originChainId.toLowerCase() &&
          r.origin_coop === originCoop.toLowerCase() &&
          r.origin_seq === originSeq.toString(),
      );
    },
    async findSince(sinceSeq, apps, limit = 200, options) {
      return rows
        .filter((r) => BigInt(r.seq) > sinceSeq)
        .filter((r) => (!apps || apps.length === 0 ? true : apps.includes(r.app)))
        .filter((r) => (options?.onlyRelayable ? r.hop_count < r.max_hops : true))
        .sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : 1))
        .slice(0, limit);
    },
    async findLatestSnapshot(apps) {
      const latestMap = new Map<string, IntercoopChangelogItem>();
      const filtered = rows
        .filter((r) => (!apps || apps.length === 0 ? true : apps.includes(r.app)))
        .sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : 1));
      for (const row of filtered) {
        latestMap.set(`${row.app}:${row.entity_type}:${row.entity_key}`, row);
      }
      const items = [...latestMap.values()]
        .filter((r) => r.op === IntercoopChangeOp.UPSERT && r.hop_count < r.max_hops)
        .sort((a, b) => (BigInt(a.seq) < BigInt(b.seq) ? -1 : 1));
      return { seq: seqCounter, items };
    },
    async getMinSeq() {
      if (rows.length === 0) return null;
      return rows.reduce<bigint>(
        (min, r) => (BigInt(r.seq) < min ? BigInt(r.seq) : min),
        BigInt(rows[0].seq),
      );
    },
    async getMaxSeq() {
      return seqCounter;
    },
    async deleteOlderThan(cutoff) {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].created_at.getTime() < cutoff.getTime()) {
          rows.splice(i, 1);
        }
      }
      return before - rows.length;
    },
    async compactOlderThan(cutoff) {
      let maxDeletedSeq: bigint | null = null;
      let deletedCount = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        const candidate = rows[i];
        if (candidate.created_at.getTime() >= cutoff.getTime()) continue;
        const hasNewer = rows.some(
          (other) =>
            other.app === candidate.app &&
            other.entity_type === candidate.entity_type &&
            other.entity_key === candidate.entity_key &&
            BigInt(other.seq) > BigInt(candidate.seq),
        );
        if (candidate.op === IntercoopChangeOp.DELETE || hasNewer) {
          const seq = BigInt(candidate.seq);
          if (maxDeletedSeq === null || seq > maxDeletedSeq) maxDeletedSeq = seq;
          rows.splice(i, 1);
          deletedCount += 1;
        }
      }
      return { deletedCount, maxDeletedSeq };
    },
    async notify(channel, payload) {
      notifications.push({ channel, payload });
    },
  };

  return repo;
}

function makeActiveLink(enabledApps: string[] = ['marketplace']): IntercoopLinkDomainEntity {
  return new IntercoopLinkDomainEntity(
    {
      _id: 'link-1',
      status: IntercoopLinkStatus.ACTIVE,
      endpoint_url: 'https://beta.coop',
      peer_rpc_url: 'https://rpc.beta.coop',
      present: true,
    },
    {
      link_id: '1',
      coopname: config.coopname,
      edge_key: PEER_EDGE_KEY,
      peer_chain_id: PEER_CHAIN,
      peer_account: PEER_ACCOUNT,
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
      enabled_apps: enabledApps,
    },
  );
}

describe('ChangelogOutboxService, IntercoopSyncController & FEDERATION_SYNC_PORT', () => {
  const localPriv = PrivateKey.generate('K1');
  const localWif = localPriv.toWif();
  const localPub = localPriv.toPublic().toString();

  const mockLogger = {
    setContext: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as WinstonLoggerService;

  const mockHttpClient = {
    resolveSigningWif: jest.fn().mockResolvedValue(localWif),
  } as unknown as IntercoopHttpClient;

  beforeEach(() => {
    jest.clearAllMocks();
    (mockHttpClient.resolveSigningWif as jest.Mock).mockResolvedValue(localWif);
  });

  it('publishLocal подписывает origin_sig, проверяет ПДн и шлёт NOTIFY intercoop_changelog после коммита', async () => {
    const repo = createInMemoryChangelogRepo();
    const outbox = new ChangelogOutboxService(repo, mockHttpClient, mockLogger, null, null);

    const envelope = await outbox.publishLocal({
      app: 'marketplace',
      entity_type: 'offer',
      entity_key: 'offer-42',
      op: IntercoopChangeOp.UPSERT,
      dto_version: '1.0',
      payload: { title: 'Масло фермерское', price: { amount: '500.0000', unit: 'RUB' }, qty: '10' },
    });

    expect(envelope.seq).toBe('1');
    expect(envelope.origin_seq).toBe('1');
    expect(envelope.hop_count).toBe(0);
    expect(envelope.payload_hash).toBe(
      fastSha256Hex(canonicalJcs({ title: 'Масло фермерское', price: { amount: '500.0000', unit: 'RUB' }, qty: '10' })),
    );

    const jcs = buildChangelogOriginJcs({
      origin_chain_id: envelope.origin_chain_id,
      origin_coop: envelope.origin_coop,
      origin_seq: envelope.origin_seq,
      max_hops: envelope.max_hops,
      app: envelope.app,
      entity_type: envelope.entity_type,
      entity_key: envelope.entity_key,
      op: envelope.op,
      dto_version: envelope.dto_version,
      payload_hash: envelope.payload_hash,
      proof: envelope.proof,
      created_at: envelope.created_at,
    });
    expect(verifyIntercoopMessageSignature(jcs, envelope.origin_sig, [localPub])).toBe(localPub);
    expect(repo.notifications).toEqual([
      { channel: INTERCOOP_CHANGELOG_NOTIFY_CHANNEL, payload: 'marketplace:1' },
    ]);

    // Запрещённые поля ПДн отклоняются до записи в базу и без NOTIFY.
    await expect(
      outbox.publishLocal({
        app: 'marketplace',
        entity_type: 'offer',
        entity_key: 'offer-pii',
        op: IntercoopChangeOp.UPSERT,
        dto_version: '1.0',
        payload: { title: 'Сыр', supplier: { first_name: 'Иван', passport: '4500 123456' } },
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN });
    expect(repo.rows).toHaveLength(1);
    expect(repo.notifications).toHaveLength(1);
  });

  it('компактизация старше 30 дней сохраняет актуальный снимок и возвращает 410 Gone для устаревшего курсора (NFR4)', async () => {
    const repo = createInMemoryChangelogRepo();
    let watermarkFloor = 0n;
    const watermarkStore = {
      getCompactedFloorSeq: jest.fn(async () => watermarkFloor),
      advanceCompactedFloorSeq: jest.fn(async (seq: bigint) => {
        if (seq > watermarkFloor) watermarkFloor = seq;
        return watermarkFloor;
      }),
    } as unknown as IntercoopChangelogWatermarkStore;

    const outbox = new ChangelogOutboxService(repo, mockHttpClient, mockLogger, watermarkStore, null);

    // 1) Старая версия сущности A (45 дней назад)
    await outbox.publishLocal({
      app: 'marketplace',
      entity_type: 'offer',
      entity_key: 'item-a',
      op: IntercoopChangeOp.UPSERT,
      dto_version: '1.0',
      payload: { qty: '5' },
    });
    // 2) Старая удалённая сущность B (45 дней назад)
    await outbox.publishLocal({
      app: 'marketplace',
      entity_type: 'offer',
      entity_key: 'item-b',
      op: IntercoopChangeOp.DELETE,
      dto_version: '1.0',
      payload: { deleted: true },
    });
    // 3) Старая живая сущность C без обновлений (45 дней назад) — обязана остаться для снимка!
    await outbox.publishLocal({
      app: 'marketplace',
      entity_type: 'offer',
      entity_key: 'item-c',
      op: IntercoopChangeOp.UPSERT,
      dto_version: '1.0',
      payload: { qty: '3' },
    });
    // 4) Свежая версия сущности A (сегодня)
    await outbox.publishLocal({
      app: 'marketplace',
      entity_type: 'offer',
      entity_key: 'item-a',
      op: IntercoopChangeOp.UPSERT,
      dto_version: '1.0',
      payload: { qty: '2' },
    });

    const oldDate = new Date(Date.now() - 45 * 86_400_000);
    repo.rows[0].created_at = oldDate;
    repo.rows[1].created_at = oldDate;
    repo.rows[2].created_at = oldDate;

    const compacted = await outbox.compactOldEntries();
    expect(compacted.deletedCount).toBe(2); // seq 1 (замещена seq 4) и seq 2 (старый delete)
    expect(compacted.maxDeletedSeq).toBe(2n);
    expect(watermarkFloor).toBe(2n);

    // Курсор 0 и 1 устарели -> 410 Gone (INTERCOOP_CURSOR_EXPIRED)
    await expect(outbox.getChanges({ sinceSeq: 0n, apps: ['marketplace'] })).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED,
      httpStatus: 410,
    });
    await expect(outbox.getChanges({ sinceSeq: 1n, apps: ['marketplace'] })).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED,
      httpStatus: 410,
    });

    // Курсор 2 актуален -> отдаёт seq 3 и seq 4
    const page = await outbox.getChanges({ sinceSeq: 2n, apps: ['marketplace'] });
    expect(() => changesResponseSchema.parse(page)).not.toThrow();
    expect(page.items.map((item) => item.seq)).toEqual(['3', '4']);
    expect(page.next_seq).toBe('4');
    expect(page.has_more).toBe(false);

    // Снимок содержит обе живые сущности (item-c и свежую item-a), без удалённой item-b
    const snapshot = await outbox.getSnapshot({ apps: ['marketplace'] });
    expect(() => snapshotResponseSchema.parse(snapshot)).not.toThrow();
    expect(snapshot.seq).toBe('4');
    expect(snapshot.items.map((item) => `${item.entity_key}@${item.seq}`)).toEqual(['item-c@3', 'item-a@4']);
  });

  it('снимок не опускает seq ниже порога компактизации — иначе после 410 восстановление зациклится', async () => {
    const repo = createInMemoryChangelogRepo();
    const watermarkStore = {
      getCompactedFloorSeq: jest.fn(async () => 10n),
      advanceCompactedFloorSeq: jest.fn(async (seq: bigint) => seq),
    } as unknown as IntercoopChangelogWatermarkStore;
    const outbox = new ChangelogOutboxService(repo, mockHttpClient, mockLogger, watermarkStore, null);

    // Например, все записи старше горизонта удалены, а max(seq) таблицы меньше floor
    jest.spyOn(repo, 'findLatestSnapshot').mockResolvedValueOnce({ seq: 0n, items: [] });

    const snapshot = await outbox.getSnapshot({ apps: ['marketplace'] });
    expect(snapshot.seq).toBe('10');
    expect(snapshot.items).toEqual([]);

    // Восстановившийся потребитель с курсором из снимка не получает повторный 410
    await expect(outbox.getChanges({ sinceSeq: BigInt(snapshot.seq), apps: ['marketplace'] })).resolves.toMatchObject({
      items: [],
    });
  });

  it('IntercoopSyncController обслуживает /changes, /changes/stream (SSE + 15 с heartbeat) и /snapshot с проверкой прав приложения', async () => {
    jest.useFakeTimers();
    try {
      const repo = createInMemoryChangelogRepo();
      const outbox = new ChangelogOutboxService(repo, mockHttpClient, mockLogger, null, null);
      const localAnnouncement: LinkStateAnnouncement = signLinkStateAnnouncement(
        {
          coop: config.coopname.toLowerCase(),
          chain_id: config.blockchain.id.toLowerCase(),
          neighbors: [
            {
              peer: PEER_ACCOUNT,
              peer_chain_id: PEER_CHAIN,
              status: IntercoopLinkStatus.ACTIVE,
              apps: ['marketplace'],
            },
          ],
          seq: '1',
          timestamp: new Date().toISOString(),
        },
        localWif,
      );

      const graphRouter = {
        getLocalLinkState: jest.fn().mockResolvedValue(localAnnouncement),
      } as unknown as GraphRouterService;

      const linkRepo = {
        findByEdgeKey: jest.fn().mockResolvedValue(makeActiveLink(['marketplace'])),
      } as unknown as IntercoopLinkRepository;

      const controller = new IntercoopSyncController(outbox, graphRouter, linkRepo);

      const peer: AuthenticatedIntercoopPeer = {
        chain_id: PEER_CHAIN,
        account: PEER_ACCOUNT,
        edge_key: PEER_EDGE_KEY,
        public_key: localPub,
      };
      const makeReq = () => {
        const ee = new EventEmitter();
        return Object.assign(ee, { intercoopPeer: peer }) as unknown as IntercoopAuthenticatedRequest & EventEmitter;
      };

      await outbox.publishLocal({
        app: 'marketplace',
        entity_type: 'offer',
        entity_key: 'o-1',
        op: IntercoopChangeOp.UPSERT,
        dto_version: '1.0',
        payload: { price: '100.0000' },
      });

      // Запрос неаттестованного приложения -> 403 INTERCOOP_APP_NOT_ATTESTED
      await expect(controller.getChanges(makeReq(), '0', 'education', '10')).rejects.toMatchObject({
        code: IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        httpStatus: 403,
      });

      // GET /intercoop/changes с курсором вне диапазона BIGINT -> 400, а не 500 базы
      await expect(
        controller.getChanges(makeReq(), '99999999999999999999999999', 'marketplace', '10'),
      ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD });

      // GET /intercoop/changes
      const page = await controller.getChanges(makeReq(), '0', 'marketplace', '10');
      expect(page.items).toHaveLength(1);
      expect(page.next_seq).toBe('1');

      // GET /intercoop/snapshot с link_state
      const snap = await controller.getSnapshot(makeReq(), 'marketplace');
      expect(() => snapshotResponseSchema.parse(snap)).not.toThrow();
      expect(snap.link_state?.seq).toBe('1');
      expect(snap.items).toHaveLength(1);

      // GET /intercoop/changes/stream (SSE + live event + heartbeat 15s + clean close)
      const req = makeReq();
      const resEmitter = new EventEmitter();
      const chunks: string[] = [];
      const headers: Record<string, string> = {};
      const res = Object.assign(resEmitter, {
        status: jest.fn().mockReturnThis(),
        setHeader: jest.fn((k: string, v: string) => {
          headers[k] = v;
        }),
        flushHeaders: jest.fn(),
        write: jest.fn((chunk: string) => {
          chunks.push(chunk);
          return true;
        }),
        end: jest.fn(),
      });

      await controller.streamChanges(req, res as never, '0', 'marketplace');
      expect(headers['Content-Type']).toContain('text/event-stream');
      expect(chunks.some((c) => c.includes('id: 1') && c.includes('"o-1"'))).toBe(true);

      // Живое событие пробуждает SSE через NOTIFY (даём завершиться async-цепочке drain)
      await outbox.publishLocal({
        app: 'marketplace',
        entity_type: 'offer',
        entity_key: 'o-2',
        op: IntercoopChangeOp.UPSERT,
        dto_version: '1.0',
        payload: { price: '200.0000' },
      });
      for (let i = 0; i < 10; i += 1) {
        await Promise.resolve();
      }
      expect(chunks.some((c) => c.includes('id: 2') && c.includes('"o-2"'))).toBe(true);

      // Heartbeat каждые 15 секунд
      jest.advanceTimersByTime(INTERCOOP_SSE_HEARTBEAT_MS);
      expect(chunks.some((c) => c.startsWith(': heartbeat '))).toBe(true);

      // Закрытие соединения очищает таймер и подписку
      const beforeCloseLen = chunks.length;
      req.emit('close');
      jest.advanceTimersByTime(INTERCOOP_SSE_HEARTBEAT_MS * 3);
      expect(chunks.length).toBe(beforeCloseLen);
    } finally {
      jest.useRealTimers();
    }
  });

  it('FederationSyncPortAdapter реализует publishChange и listPeers с фильтрацией и lag_seconds', async () => {
    const repo = createInMemoryChangelogRepo();
    const outbox = new ChangelogOutboxService(repo, mockHttpClient, mockLogger, null, null);

    const activeLink = makeActiveLink(['marketplace']);
    const pausedLink = new IntercoopLinkDomainEntity(
      {
        _id: 'link-2',
        status: IntercoopLinkStatus.PAUSED,
        present: true,
      },
      {
        link_id: '2',
        coopname: config.coopname,
        edge_key: edgeKeyOf('c'.repeat(64), 'coopgamma'),
        peer_chain_id: 'c'.repeat(64),
        peer_account: 'coopgamma',
        blockchain_status: 3,
        manifest_mode: IntercoopManifestMode.ANO_SIGNED,
        manifest_hash: '1'.repeat(64),
        protocol_min: 1,
        protocol_max: 1,
        outbound_balance: '0.0000 RUB',
        inbound_balance: '0.0000 RUB',
        open_balance_limit: '0.0000 RUB',
        decayed_clearing_vol: '0',
        decay_updated_at: null,
        ledger_chain_hash: '0'.repeat(64),
        ledger_seq: '0',
        last_reconcile_hash: '0'.repeat(64),
        last_reconcile_at: null,
        enabled_apps: ['education'],
      },
    );

    const linkRepo = {
      findAllByCoopname: jest.fn().mockResolvedValue([activeLink, pausedLink]),
      findByStatuses: jest.fn().mockResolvedValue([activeLink]),
    } as unknown as IntercoopLinkRepository;

    const cursorRepo = {
      findAll: jest.fn().mockResolvedValue([
        {
          edge_key: PEER_EDGE_KEY,
          app: 'marketplace',
          last_seq: '10',
          last_sync_at: new Date(Date.now() - 4000),
          updated_at: new Date(),
        } satisfies IntercoopPeerCursorItem,
      ]),
    } as unknown as IntercoopPeerCursorRepository;

    const peerConsumer = {
      getPeerLagSeconds: jest.fn().mockReturnValue(2),
    } as unknown as PeerConsumerService;

    const adapter = new FederationSyncPortAdapter(outbox, linkRepo, cursorRepo, peerConsumer);

    const published = await adapter.publishChange({
      app: 'marketplace',
      entity_type: 'offer',
      entity_key: 'item-1',
      op: IntercoopChangeOp.UPSERT,
      dto_version: '1.0',
      payload: { sku: 'A-1' },
    });
    expect(published.seq).toBe('1');
    expect(published.payload_hash).toHaveLength(64);

    const marketPeers = await adapter.listPeers({
      app: 'marketplace',
      statuses: [IntercoopLinkStatus.ACTIVE],
    });
    expect(marketPeers).toHaveLength(1);
    expect(marketPeers[0]).toMatchObject({
      edge_key: PEER_EDGE_KEY,
      peer: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
      status: IntercoopLinkStatus.ACTIVE,
      enabled_apps: ['marketplace'],
      lag_seconds: 2,
    });

    // Невалидная версия DTO отклоняется с IntercoopError
    await expect(
      adapter.publishChange({
        app: 'marketplace',
        entity_type: 'offer',
        entity_key: 'item-2',
        op: IntercoopChangeOp.UPSERT,
        dto_version: 'bad-version',
        payload: { sku: 'A-2' },
      }),
    ).rejects.toBeInstanceOf(IntercoopError);
  });
});
