import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  assertNoPersonalData,
  canonicalJcs,
  INTERCOOP_HOOKS_DISPATCHER,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  type ChangelogEnvelope,
  type IIntercoopHooksDispatcher,
  type IntercoopNodeRef,
} from '@coopenomics/intercoop';
import {
  changelogEnvelopeSchema,
  changesResponseSchema,
  snapshotResponseSchema,
} from '@coopenomics/intercoop/schemas';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import {
  INTERCOOP_LINK_CHANGED_EVENT,
  INTERCOOP_LINK_STATE_ENTITY_TYPE,
  INTERCOOP_SYSTEM_APP,
  type IntercoopLinkChangedEvent,
} from '~/domain/intercoop/events/intercoop.events';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_PEER_CURSOR_REPOSITORY,
  type IntercoopPeerCursorRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { IntercoopPeerSignatureVerifier } from '~/infrastructure/intercoop/crypto/intercoop-peer-signature.verifier';
import {
  buildChangelogOriginJcs,
  fastSha256Hex,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import { ChangelogOutboxService } from './changelog-outbox.service';
import { GraphRouterService } from './graph-router.service';

export enum EnvelopeProcessOutcome {
  APPLIED = 'applied',
  DUPLICATE = 'duplicate',
  LOOP_DROPPED = 'loop_dropped',
  HOP_LIMIT_DROPPED = 'hop_limit_dropped',
  STALE_CURSOR_SKIPPED = 'stale_cursor_skipped',
}

export interface ProcessEnvelopeResult {
  outcome: EnvelopeProcessOutcome;
  seq?: string;
  relayed_seq?: string;
}

export interface SnapshotRecoveryResult {
  seq: string;
  apps_recovered: string[];
  items_applied: number;
  items_relayed: number;
}

interface PeerWorkerHandle {
  edgeKey: string;
  signature: string;
  abortController: AbortController;
  consecutiveErrors: number;
  lastError: string | null;
  lastSyncAtMs: number | null;
}

interface SnapshotPartitionResult {
  groupedByApp: Map<string, ChangelogEnvelope[]>;
  systemApplied: number;
  systemRelayed: number;
}

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;
const POLL_PAGE_LIMIT = 200;
const MAX_SSE_BUFFER_BYTES = 2 * 1024 * 1024;
const WORKER_RECONCILE_INTERVAL_MS = 30_000;

/**
 * Потребитель журналов репликации активных прямых соседей (`FR16`, `FR17`, `FR18`,
 * `NFR1`, `NFR4`, `NFR5`, `NFR15`, `NFR16`).
 */
@Injectable()
export class PeerConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly workers = new Map<string, PeerWorkerHandle>();
  private readonly lastSyncByEdge = new Map<string, number>();
  // Ограниченный набор «в полёте» по ключу (origin_chain_id, origin_coop, origin_seq):
  // не даёт двум соседям в цикле одновременно доставить одно и то же событие приложению.
  private readonly inflightOrigins = new Map<string, Promise<void>>();
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private shuttingDown = false;

  constructor(
    @Inject(INTERCOOP_LINK_REPOSITORY)
    private readonly linkRepo: IntercoopLinkRepository,
    @Inject(INTERCOOP_PEER_CURSOR_REPOSITORY)
    private readonly cursorRepo: IntercoopPeerCursorRepository,
    private readonly changelogOutbox: ChangelogOutboxService,
    private readonly graphRouter: GraphRouterService,
    private readonly httpClient: IntercoopHttpClient,
    private readonly signatureVerifier: IntercoopPeerSignatureVerifier,
    private readonly logger: WinstonLoggerService,
    @Optional()
    @Inject(INTERCOOP_HOOKS_DISPATCHER)
    private readonly hooksDispatcher: IIntercoopHooksDispatcher | null = null,
  ) {
    this.logger.setContext(PeerConsumerService.name);
  }

  async onModuleInit(): Promise<void> {
    if (!config.intercoop.enabled) return;
    await this.reconcilePeerWorkers();
    // timing: schedule — периодическая сверка активных соседей для запуска/остановки SSE-потребителей
    this.reconcileTimer = setInterval(() => {
      void this.reconcilePeerWorkers();
    }, WORKER_RECONCILE_INTERVAL_MS);
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    for (const handle of this.workers.values()) {
      handle.abortController.abort();
    }
    this.workers.clear();
  }

  @OnEvent(INTERCOOP_LINK_CHANGED_EVENT)
  async handleLinkChanged(_event: IntercoopLinkChangedEvent): Promise<void> {
    if (!config.intercoop.enabled || this.shuttingDown) return;
    await this.reconcilePeerWorkers();
  }

  /** Вычисляет задержку экспоненциального backoff (1 с → 2 с → … → 60 с). */
  computeBackoffMs(attempt: number): number {
    if (attempt <= 0) return BACKOFF_BASE_MS;
    const exponent = Math.min(attempt - 1, 10);
    return Math.min(BACKOFF_BASE_MS * 2 ** exponent, BACKOFF_MAX_MS);
  }

  /** Возвращает известную задержку синхронизации по ребру в секундах (для `listPeers`). */
  getPeerLagSeconds(edgeKey: string, nowMs = Date.now()): number | undefined {
    const lastMs = this.lastSyncByEdge.get(edgeKey.toLowerCase());
    if (lastMs === undefined) return undefined;
    return Math.max(0, Math.floor((nowMs - lastMs) / 1000));
  }

  /** Запускает потребителей для всех активных рёбер и останавливает для неактивных. */
  async reconcilePeerWorkers(): Promise<void> {
    if (this.shuttingDown) return;
    try {
      const activeLinks = await this.linkRepo.findByStatuses(config.coopname, [
        IntercoopLinkStatus.ACTIVE,
      ]);
      const activeKeys = this.startMissingWorkers(activeLinks);
      this.stopInactiveWorkers(activeKeys);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to reconcile peer consumer workers: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Выполняет один полный цикл поллинга `/intercoop/changes` у соседа до исчерпания backlog.
   * При `410 Gone` (`INTERCOOP_CURSOR_EXPIRED`) автоматически восстанавливается по `/intercoop/snapshot`.
   */
  async pollPeerOnce(link: IntercoopLinkDomainEntity): Promise<number> {
    const { edgeKey, baseUrl, subscribedApps } = this.requireActiveEndpoint(link);
    let processedCount = 0;

    while (true) {
      const sinceSeq = await this.computeMinCursorSeq(edgeKey, subscribedApps);
      const page = await this.fetchChangesPageOrRecover(link, baseUrl, subscribedApps, sinceSeq);
      if ('recoveredCount' in page) {
        return processedCount + page.recoveredCount;
      }

      const nextSeq = BigInt(page.next_seq);
      if (page.has_more && nextSeq <= sinceSeq) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
          `Pagination cursor did not advance for edge ${edgeKey}: since=${sinceSeq.toString()}, next_seq=${page.next_seq}`,
          { retryable: false },
        );
      }

      processedCount += await this.applyChangesPage(link, edgeKey, subscribedApps, sinceSeq, page);
      if (!page.has_more || page.items.length === 0) {
        return processedCount;
      }
    }
  }

  /**
   * Открывает SSE-поток `/intercoop/changes/stream` к соседу и потоково обрабатывает события
   * без накопления истории в памяти (`NFR15`). При `410 Gone` переключается на `/intercoop/snapshot`.
   */
  async streamPeerOnce(link: IntercoopLinkDomainEntity, signal?: AbortSignal): Promise<void> {
    const { edgeKey, baseUrl, subscribedApps } = this.requireActiveEndpoint(link);
    const sinceSeq = await this.computeMinCursorSeq(edgeKey, subscribedApps);

    // Собственный контроллер на одно SSE-соединение + отвязка слушателя от
    // долгоживущего signal рабочего цикла: иначе каждая переподписка копила бы
    // слушателей на одном AbortSignal (утечка на длинной истории переподключений).
    const streamController = new AbortController();
    const onParentAbort = () => streamController.abort(signal?.reason);
    if (signal?.aborted) {
      streamController.abort(signal.reason);
    } else if (signal) {
      signal.addEventListener('abort', onParentAbort, { once: true });
    }

    try {
      const response = await this.openPeerStreamOrRecover(
        link,
        baseUrl,
        subscribedApps,
        sinceSeq,
        streamController.signal,
      );
      if (!response) return;

      if (!response.body) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
          `Empty SSE stream body from ${link.peer_account}`,
          { retryable: true },
        );
      }

      await this.readSseStreamBody(
        link,
        edgeKey,
        subscribedApps,
        response.body,
        streamController.signal,
      );
    } finally {
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  /**
   * Полное восстановление после `410 Gone` (`INTERCOOP_CURSOR_EXPIRED`, `NFR4`):
   * загружает `/intercoop/snapshot`, применяет `link_state`, доставляет снимки приложениям
   * через `onSync('snapshot')`, ретранслирует новые записи с `hop_count + 1` и обновляет
   * курсоры до `BigInt(snapshot.seq)`.
   */
  async recoverFromSnapshot(
    link: IntercoopLinkDomainEntity,
    apps?: string[],
  ): Promise<SnapshotRecoveryResult> {
    const { edgeKey, baseUrl, subscribedApps } = this.requireActiveEndpoint(link);
    const targetApps = apps && apps.length > 0 ? apps : subscribedApps;
    const snapshot = await this.fetchAndParseSnapshot(link, baseUrl, targetApps);
    const snapshotSeq = BigInt(snapshot.seq);
    const peerRef: IntercoopNodeRef = {
      chain_id: String(link.peer_chain_id).toLowerCase(),
      account: String(link.peer_account).toLowerCase(),
    };

    if (snapshot.link_state) {
      await this.applyPeerSnapshotLinkState(link, peerRef, snapshot.link_state);
    }

    const allowedApps = new Set(targetApps);
    const partitioned = await this.partitionSnapshotItems(
      link,
      peerRef,
      snapshot.items,
      allowedApps,
    );
    const appCounts = await this.dispatchRecoveredApps(
      peerRef,
      snapshot.seq,
      partitioned.groupedByApp,
      targetApps,
    );

    await this.advanceAllAppCursors(edgeKey, targetApps, snapshotSeq);
    this.markEdgeSynced(edgeKey);

    const itemsApplied = partitioned.systemApplied + appCounts.applied;
    const itemsRelayed = partitioned.systemRelayed + appCounts.relayed;
    this.logger.log(
      `Recovered edge ${edgeKey} (${peerRef.account}) from snapshot seq=${snapshot.seq} (applied=${itemsApplied}, relayed=${itemsRelayed})`,
    );

    return {
      seq: snapshot.seq,
      apps_recovered: appCounts.appsRecovered,
      items_applied: itemsApplied,
      items_relayed: itemsRelayed,
    };
  }

  /**
   * Идемпотентная обработка одного входящего конверта `ChangelogEnvelope` от соседа.
   */
  async processIncomingEnvelope(
    link: IntercoopLinkDomainEntity,
    rawEnvelope: unknown,
  ): Promise<ProcessEnvelopeResult> {
    const envelope = this.parseEnvelopeOrThrow(rawEnvelope);
    const edgeKey = String(link.edge_key).toLowerCase();
    const incomingSeq = BigInt(envelope.seq);

    const skipOutcome = await this.checkEnvelopePreconditions(edgeKey, envelope, incomingSeq);
    if (skipOutcome) return { outcome: skipOutcome, seq: envelope.seq };

    this.verifyEnvelopeContent(envelope);
    await this.verifyEnvelopeOriginSignature(link, envelope);

    const originChainId = envelope.origin_chain_id.toLowerCase();
    const originCoop = envelope.origin_coop.toLowerCase();
    const originSeq = BigInt(envelope.origin_seq);
    const originKey = `${originChainId}:${originCoop}:${originSeq.toString()}`;

    return this.withInflightOrigin(originKey, async () => {
      if (await this.changelogOutbox.hasOrigin(originChainId, originCoop, originSeq)) {
        await this.cursorRepo.upsert(edgeKey, envelope.app, incomingSeq);
        this.markEdgeSynced(edgeKey);
        return { outcome: EnvelopeProcessOutcome.DUPLICATE, seq: envelope.seq };
      }

      await this.deliverEnvelopeToTarget(link, envelope, originChainId);

      const relayed = await this.changelogOutbox.appendRelayedWithCursor(envelope, {
        edgeKey,
        app: envelope.app,
        lastSeq: incomingSeq,
      });
      this.markEdgeSynced(edgeKey);

      return relayed
        ? { outcome: EnvelopeProcessOutcome.APPLIED, seq: envelope.seq, relayed_seq: relayed.seq }
        : { outcome: EnvelopeProcessOutcome.DUPLICATE, seq: envelope.seq };
    });
  }

  private async withInflightOrigin<T>(originKey: string, fn: () => Promise<T>): Promise<T> {
    while (true) {
      const pending = this.inflightOrigins.get(originKey);
      if (!pending) {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        this.inflightOrigins.set(originKey, gate);
        try {
          return await fn();
        } finally {
          this.inflightOrigins.delete(originKey);
          release();
        }
      }
      await pending;
    }
  }

  private computeWorkerSignature(link: IntercoopLinkDomainEntity): string {
    const endpoint = String(link.endpoint_url ?? '').trim().replace(/\/+$/, '');
    const apps = [...new Set((link.enabled_apps ?? []).map((a) => a.toLowerCase()))].sort().join(',');
    return `${endpoint}|${apps}`;
  }

  private startMissingWorkers(activeLinks: IntercoopLinkDomainEntity[]): Set<string> {
    const activeKeys = new Set<string>();
    for (const link of activeLinks) {
      if (link.present === false || !link.edge_key || !link.endpoint_url) continue;
      const edgeKey = link.edge_key.toLowerCase();
      const signature = this.computeWorkerSignature(link);
      activeKeys.add(edgeKey);
      const existing = this.workers.get(edgeKey);
      if (!existing) {
        this.startPeerWorker(edgeKey, signature);
      } else if (existing.signature !== signature) {
        // При подключении нового приложения (enableapp) или смене endpoint_url
        // перезапускаем SSE-подписку с обновлённым списком apps.
        existing.abortController.abort();
        this.workers.delete(edgeKey);
        this.startPeerWorker(edgeKey, signature);
      }
    }
    return activeKeys;
  }

  private stopInactiveWorkers(activeKeys: Set<string>): void {
    for (const [edgeKey, handle] of this.workers.entries()) {
      if (!activeKeys.has(edgeKey)) {
        handle.abortController.abort();
        this.workers.delete(edgeKey);
      }
    }
  }

  private async fetchChangesPageOrRecover(
    link: IntercoopLinkDomainEntity,
    baseUrl: string,
    subscribedApps: string[],
    sinceSeq: bigint,
  ): Promise<
    | { recoveredCount: number }
    | { items: ChangelogEnvelope[]; next_seq: string; has_more: boolean }
  > {
    const query = new URLSearchParams({
      since: sinceSeq.toString(),
      apps: subscribedApps.join(','),
      limit: String(POLL_PAGE_LIMIT),
    });

    try {
      const rawPage = await this.httpClient.requestJson({
        baseUrl,
        path: `/intercoop/changes?${query.toString()}`,
        method: 'GET',
        signed: true,
      });
      const parsed = changesResponseSchema.safeParse(rawPage);
      if (!parsed.success) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
          `Invalid /intercoop/changes response from ${link.peer_account}: ${parsed.error.issues[0]?.message ?? 'schema error'}`,
          { retryable: false },
        );
      }
      return parsed.data;
    } catch (error: unknown) {
      if (error instanceof IntercoopError && error.code === IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED) {
        const recovery = await this.recoverFromSnapshot(link, subscribedApps);
        return { recoveredCount: recovery.items_applied };
      }
      throw error;
    }
  }

  private async applyChangesPage(
    link: IntercoopLinkDomainEntity,
    edgeKey: string,
    subscribedApps: string[],
    sinceSeq: bigint,
    page: { items: ChangelogEnvelope[]; next_seq: string },
  ): Promise<number> {
    let applied = 0;
    for (const envelope of page.items) {
      const result = await this.processIncomingEnvelope(link, envelope);
      if (result.outcome === EnvelopeProcessOutcome.APPLIED) {
        applied += 1;
      }
    }
    const nextSeq = BigInt(page.next_seq);
    if (nextSeq > sinceSeq) {
      await this.advanceAllAppCursors(edgeKey, subscribedApps, nextSeq);
    }
    this.markEdgeSynced(edgeKey);
    return applied;
  }

  private async openPeerStreamOrRecover(
    link: IntercoopLinkDomainEntity,
    baseUrl: string,
    subscribedApps: string[],
    sinceSeq: bigint,
    signal?: AbortSignal,
  ): Promise<globalThis.Response | null> {
    const query = new URLSearchParams({
      since: sinceSeq.toString(),
      apps: subscribedApps.join(','),
    });

    try {
      return await this.httpClient.openEventStream({
        baseUrl,
        path: `/intercoop/changes/stream?${query.toString()}`,
        signal,
      });
    } catch (error: unknown) {
      if (error instanceof IntercoopError && error.code === IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED) {
        await this.recoverFromSnapshot(link, subscribedApps);
        return null;
      }
      throw error;
    }
  }

  private async readSseStreamBody(
    link: IntercoopLinkDomainEntity,
    edgeKey: string,
    subscribedApps: readonly string[],
    body: ReadableStream<Uint8Array>,
    signal?: AbortSignal,
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
      while (!signal?.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;

        buffer += decoder.decode(value, { stream: true });
        this.assertSseBufferWithinLimit(buffer, link.peer_account ?? edgeKey);
        buffer = await this.consumeCompleteSseFrames(link, edgeKey, subscribedApps, buffer);
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
        // Поток уже закрыт
      }
    }
  }

  private assertSseBufferWithinLimit(buffer: string, peerLabel: string): void {
    if (Buffer.byteLength(buffer, 'utf8') > MAX_SSE_BUFFER_BYTES) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `SSE frame buffer exceeded ${MAX_SSE_BUFFER_BYTES} bytes from ${peerLabel}`,
        { retryable: true },
      );
    }
  }

  private async consumeCompleteSseFrames(
    link: IntercoopLinkDomainEntity,
    edgeKey: string,
    subscribedApps: readonly string[],
    initialBuffer: string,
  ): Promise<string> {
    let buffer = initialBuffer;
    let boundary = this.findSseEventBoundary(buffer);
    while (boundary !== null) {
      const frame = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary.length);
      await this.handleSseFrame(link, edgeKey, subscribedApps, frame);
      boundary = this.findSseEventBoundary(buffer);
    }
    return buffer;
  }

  private async fetchAndParseSnapshot(
    link: IntercoopLinkDomainEntity,
    baseUrl: string,
    targetApps: string[],
  ) {
    const query = new URLSearchParams({ apps: targetApps.join(',') });
    const rawSnapshot = await this.httpClient.requestJson({
      baseUrl,
      path: `/intercoop/snapshot?${query.toString()}`,
      method: 'GET',
      signed: true,
    });
    const parsed = snapshotResponseSchema.safeParse(rawSnapshot);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid /intercoop/snapshot response from ${link.peer_account}: ${parsed.error.issues[0]?.message ?? 'schema error'}`,
        { retryable: false },
      );
    }
    return parsed.data;
  }

  private async applyPeerSnapshotLinkState(
    link: IntercoopLinkDomainEntity,
    peerRef: IntercoopNodeRef,
    linkState: { chain_id: string; coop: string },
  ): Promise<void> {
    const samePeer =
      linkState.chain_id.toLowerCase() === peerRef.chain_id &&
      linkState.coop.toLowerCase() === peerRef.account;
    if (!samePeer) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Snapshot link_state identity ${linkState.chain_id}:${linkState.coop} does not match peer ${peerRef.chain_id}:${peerRef.account}`,
        { retryable: false },
      );
    }
    await this.graphRouter.applyAnnouncement(linkState, {
      rpcUrlHint: link.peer_rpc_url ?? undefined,
      requireCryptographicCheck: true,
    });
  }

  private async partitionSnapshotItems(
    link: IntercoopLinkDomainEntity,
    peerRef: IntercoopNodeRef,
    items: ChangelogEnvelope[],
    allowedApps: ReadonlySet<string>,
  ): Promise<SnapshotPartitionResult> {
    const groupedByApp = new Map<string, ChangelogEnvelope[]>();
    let systemApplied = 0;
    let systemRelayed = 0;

    for (const envelope of items) {
      if (!this.isSnapshotEnvelopeEligible(envelope, allowedApps)) continue;
      if (!(await this.verifySnapshotEnvelope(link, envelope))) continue;

      if (envelope.app === INTERCOOP_SYSTEM_APP) {
        if (!this.isLinkStateEnvelope(envelope)) continue;
        const res = await this.applySnapshotLinkState(link, peerRef, envelope);
        if (res.applied) systemApplied += 1;
        if (res.relayed) systemRelayed += 1;
        continue;
      }

      const list = groupedByApp.get(envelope.app) ?? [];
      list.push(envelope);
      groupedByApp.set(envelope.app, list);
    }

    return { groupedByApp, systemApplied, systemRelayed };
  }

  private isSnapshotEnvelopeEligible(
    envelope: ChangelogEnvelope,
    allowedApps: ReadonlySet<string>,
  ): boolean {
    if (!allowedApps.has(envelope.app)) return false;
    const effectiveMaxHops = Math.min(envelope.max_hops, config.intercoop.max_hops);
    return envelope.hop_count < effectiveMaxHops;
  }

  private async verifySnapshotEnvelope(
    link: IntercoopLinkDomainEntity,
    envelope: ChangelogEnvelope,
  ): Promise<boolean> {
    this.verifyEnvelopeContent(envelope);
    await this.verifyEnvelopeOriginSignature(link, envelope);
    const isLocalOrigin =
      envelope.origin_chain_id.toLowerCase() === config.blockchain.id.toLowerCase() &&
      envelope.origin_coop.toLowerCase() === config.coopname.toLowerCase();
    return !isLocalOrigin;
  }

  private async applySnapshotLinkState(
    link: IntercoopLinkDomainEntity,
    peerRef: IntercoopNodeRef,
    envelope: ChangelogEnvelope,
  ): Promise<{ applied: boolean; relayed: boolean }> {
    const rpcUrlHint =
      envelope.origin_chain_id.toLowerCase() === peerRef.chain_id
        ? (link.peer_rpc_url ?? undefined)
        : undefined;
    const applied = await this.graphRouter.applyAnnouncement(envelope.payload, { rpcUrlHint });
    const relayed = await this.changelogOutbox.appendRelayed(envelope);
    return { applied, relayed: Boolean(relayed) };
  }

  private async dispatchRecoveredApps(
    peerRef: IntercoopNodeRef,
    snapshotSeqStr: string,
    groupedByApp: Map<string, ChangelogEnvelope[]>,
    targetApps: readonly string[],
  ): Promise<{ appsRecovered: string[]; applied: number; relayed: number }> {
    const appsRecovered: string[] = [];
    let applied = 0;
    let relayed = 0;

    // Набор приложений для снимка задаётся подпиской на ребро, а не наличием
    // живых записей: пустой снимок тоже обязан дойти до приложения, иначе оно
    // не узнает, что все его сущности были удалены.
    for (const app of this.collectSnapshotApps(targetApps, groupedByApp)) {
      const appItems = groupedByApp.get(app) ?? [];
      applied += await this.dispatchSnapshotToApp(app, appItems, peerRef, snapshotSeqStr);
      appsRecovered.push(app);
      relayed += await this.relaySnapshotAppItems(appItems);
    }

    return { appsRecovered, applied, relayed };
  }

  private collectSnapshotApps(
    targetApps: readonly string[],
    groupedByApp: Map<string, ChangelogEnvelope[]>,
  ): string[] {
    const apps = new Set<string>();
    for (const app of targetApps) {
      if (app !== INTERCOOP_SYSTEM_APP) apps.add(app);
    }
    for (const app of groupedByApp.keys()) {
      if (app !== INTERCOOP_SYSTEM_APP) apps.add(app);
    }
    return [...apps];
  }

  private async dispatchSnapshotToApp(
    app: string,
    appItems: ChangelogEnvelope[],
    peerRef: IntercoopNodeRef,
    snapshotSeqStr: string,
  ): Promise<number> {
    if (!this.hooksDispatcher) return 0;
    try {
      const hookResult = await this.hooksDispatcher.dispatchSync(app, {
        kind: 'snapshot',
        app,
        peer: peerRef,
        seq: snapshotSeqStr,
        items: appItems,
      });
      return hookResult.applied_count ?? (hookResult.applied ? appItems.length : 0);
    } catch (error: unknown) {
      if (!this.isUnregisteredHookAppError(error, app)) throw error;
      return 0;
    }
  }

  private async relaySnapshotAppItems(appItems: ChangelogEnvelope[]): Promise<number> {
    let count = 0;
    for (const envelope of appItems) {
      const stored = await this.changelogOutbox.appendRelayed(envelope);
      if (stored) count += 1;
    }
    return count;
  }

  private parseEnvelopeOrThrow(rawEnvelope: unknown): ChangelogEnvelope {
    const parsed = changelogEnvelopeSchema.safeParse(rawEnvelope);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid ChangelogEnvelope: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
        { retryable: false },
      );
    }
    return parsed.data;
  }

  private async checkEnvelopePreconditions(
    edgeKey: string,
    envelope: ChangelogEnvelope,
    incomingSeq: bigint,
  ): Promise<EnvelopeProcessOutcome | null> {
    const existingCursor = await this.cursorRepo.find(edgeKey, envelope.app);
    const currentCursorSeq = existingCursor ? BigInt(existingCursor.last_seq) : 0n;
    if (incomingSeq <= currentCursorSeq) {
      return EnvelopeProcessOutcome.STALE_CURSOR_SKIPPED;
    }

    const effectiveMaxHops = Math.min(envelope.max_hops, config.intercoop.max_hops);
    if (envelope.hop_count >= effectiveMaxHops) {
      await this.cursorRepo.upsert(edgeKey, envelope.app, incomingSeq);
      this.markEdgeSynced(edgeKey);
      return EnvelopeProcessOutcome.HOP_LIMIT_DROPPED;
    }

    if (
      envelope.origin_chain_id.toLowerCase() === config.blockchain.id.toLowerCase() &&
      envelope.origin_coop.toLowerCase() === config.coopname.toLowerCase()
    ) {
      await this.cursorRepo.upsert(edgeKey, envelope.app, incomingSeq);
      this.markEdgeSynced(edgeKey);
      return EnvelopeProcessOutcome.LOOP_DROPPED;
    }

    return null;
  }

  private async deliverEnvelopeToTarget(
    link: IntercoopLinkDomainEntity,
    envelope: ChangelogEnvelope,
    originChainId: string,
  ): Promise<void> {
    if (envelope.app === INTERCOOP_SYSTEM_APP) {
      if (!this.isLinkStateEnvelope(envelope)) return;
      const rpcUrlHint =
        originChainId === String(link.peer_chain_id ?? '').toLowerCase()
          ? (link.peer_rpc_url ?? undefined)
          : undefined;
      await this.graphRouter.applyAnnouncement(envelope.payload, { rpcUrlHint });
      return;
    }
    if (this.hooksDispatcher) {
      try {
        await this.hooksDispatcher.dispatchSync(envelope.app, {
          kind: 'change',
          envelope,
        });
      } catch (error: unknown) {
        if (!this.isUnregisteredHookAppError(error, envelope.app)) throw error;
      }
    }
  }

  private isUnregisteredHookAppError(error: unknown, app: string): boolean {
    if (
      error instanceof IntercoopError &&
      error.code === IntercoopErrorCode.INTERCOOP_APP_NOT_REGISTERED
    ) {
      this.logger.warn(
        `Federation app "${app}" is not registered on this node; skipping onSync delivery while keeping replication`,
      );
      return true;
    }
    return false;
  }

  private isLinkStateEnvelope(envelope: ChangelogEnvelope): boolean {
    return (
      envelope.app === INTERCOOP_SYSTEM_APP &&
      envelope.entity_type === INTERCOOP_LINK_STATE_ENTITY_TYPE
    );
  }

  private startPeerWorker(edgeKey: string, signature: string): void {
    const handle: PeerWorkerHandle = {
      edgeKey,
      signature,
      abortController: new AbortController(),
      consecutiveErrors: 0,
      lastError: null,
      lastSyncAtMs: null,
    };
    this.workers.set(edgeKey, handle);
    void this.runPeerLoop(handle);
  }

  private async runPeerLoop(handle: PeerWorkerHandle): Promise<void> {
    const { signal } = handle.abortController;

    while (!this.shuttingDown && !signal.aborted) {
      try {
        const shouldContinue = await this.runPeerIteration(handle, signal);
        if (!shouldContinue) return;
      } catch (error: unknown) {
        if (signal.aborted || this.shuttingDown) return;
        await this.handlePeerLoopError(handle, error, signal);
      }
    }
  }

  private async runPeerIteration(handle: PeerWorkerHandle, signal: AbortSignal): Promise<boolean> {
    const link = await this.linkRepo.findByEdgeKey(handle.edgeKey);
    if (!this.isRunnableActiveLink(link)) {
      if (this.workers.get(handle.edgeKey) === handle) {
        this.workers.delete(handle.edgeKey);
      }
      return false;
    }

    await this.pollPeerOnce(link);
    handle.lastSyncAtMs = Date.now();

    if (signal.aborted || this.shuttingDown) return false;
    await this.streamPeerOnce(link, signal);
    // Сбрасываем серию ошибок только после успешного полного цикла (poll + SSE):
    // иначе повторный отказ SSE каждый раз начинал бы backoff с 1 с.
    handle.consecutiveErrors = 0;
    handle.lastError = null;
    return true;
  }

  private isRunnableActiveLink(
    link: IntercoopLinkDomainEntity | null,
  ): link is IntercoopLinkDomainEntity {
    return Boolean(
      link &&
        link.present !== false &&
        link.status === IntercoopLinkStatus.ACTIVE &&
        link.endpoint_url,
    );
  }

  private async handlePeerLoopError(
    handle: PeerWorkerHandle,
    error: unknown,
    signal: AbortSignal,
  ): Promise<void> {
    handle.consecutiveErrors += 1;
    const message = error instanceof Error ? error.message : String(error);
    handle.lastError = message;
    const delayMs = this.computeBackoffMs(handle.consecutiveErrors);
    this.logger.warn(
      `PeerConsumer error on edge ${handle.edgeKey} (attempt=${handle.consecutiveErrors}, backoff=${delayMs}ms): ${message}`,
    );
    await this.waitBackoff(delayMs, signal);
  }

  private async waitBackoff(ms: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    await new Promise<void>((resolve) => {
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      // timing: backoff — экспоненциальная пауза перед повторным подключением к недоступному соседу
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async handleSseFrame(
    link: IntercoopLinkDomainEntity,
    edgeKey: string,
    subscribedApps: readonly string[],
    rawFrame: string,
  ): Promise<void> {
    const parsed = this.extractSseFrame(rawFrame, edgeKey);
    if (!parsed) return;

    const json = JSON.parse(parsed.rawData) as unknown;
    // enum-literal: стандартное имя SSE-события ошибки протокола intercoop v1
    if (parsed.eventName === 'error') {
      this.throwSseErrorPayload(json);
    }

    const result = await this.processIncomingEnvelope(link, json);
    // SSE отдаёт события всех subscribedApps строго в порядке ORDER BY seq ASC,
    // поэтому после обработки `result.seq` можно монотонно продвинуть курсоры
    // остальных подписанных приложений — иначе при реконнекте min(cursor) откатится.
    if (result.seq) {
      await this.advanceAllAppCursors(edgeKey, subscribedApps, BigInt(result.seq));
    }
  }

  private extractSseFrame(
    rawFrame: string,
    edgeKey: string,
  ): { eventName: string; rawData: string } | null {
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of rawFrame.split(/\r?\n/)) {
      if (!line) continue;
      if (line.startsWith(':')) {
        this.markEdgeSynced(edgeKey);
        continue;
      }
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) return null;
    return { eventName, rawData: dataLines.join('\n') };
  }

  private throwSseErrorPayload(raw: unknown): never {
    const errObj = (raw ?? {}) as { code?: string; message?: string; retryable?: boolean };
    const knownCodes = new Set<string>(Object.values(IntercoopErrorCode));
    const code =
      errObj.code && knownCodes.has(errObj.code)
        ? (errObj.code as IntercoopErrorCode)
        : IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE;
    throw new IntercoopError(code, errObj.message ?? `SSE stream error (${code})`, {
      retryable: errObj.retryable ?? true,
    });
  }

  private findSseEventBoundary(buffer: string): { index: number; length: number } | null {
    const lfIdx = buffer.indexOf('\n\n');
    const crlfIdx = buffer.indexOf('\r\n\r\n');
    if (lfIdx === -1 && crlfIdx === -1) return null;
    if (lfIdx !== -1 && (crlfIdx === -1 || lfIdx < crlfIdx)) {
      return { index: lfIdx, length: 2 };
    }
    return { index: crlfIdx, length: 4 };
  }

  private verifyEnvelopeContent(envelope: ChangelogEnvelope): void {
    assertNoPersonalData(envelope.payload, `inbound changelog (${envelope.app})`);
    if (envelope.proof) {
      assertNoPersonalData(envelope.proof, `inbound changelog (${envelope.app}).proof`);
    }
    const expectedHash = fastSha256Hex(canonicalJcs(envelope.payload));
    if (expectedHash !== envelope.payload_hash.toLowerCase()) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Changelog payload_hash mismatch for ${envelope.origin_coop}:${envelope.origin_seq}`,
        { retryable: false },
      );
    }
  }

  private async verifyEnvelopeOriginSignature(
    link: IntercoopLinkDomainEntity,
    envelope: ChangelogEnvelope,
  ): Promise<void> {
    const originChainId = envelope.origin_chain_id.toLowerCase();
    const originCoop = envelope.origin_coop.toLowerCase();
    const sameChainAsPeer = originChainId === String(link.peer_chain_id ?? '').toLowerCase();
    const isDirectOrigin =
      sameChainAsPeer && originCoop === String(link.peer_account ?? '').toLowerCase();

    const canonical = buildChangelogOriginJcs({
      origin_chain_id: originChainId,
      origin_coop: originCoop,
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

    await this.signatureVerifier.verifyNodeMessage({
      chainId: originChainId,
      account: originCoop,
      canonicalMessage: canonical,
      signature: envelope.origin_sig,
      rpcUrlHint: sameChainAsPeer ? (link.peer_rpc_url ?? undefined) : undefined,
      requireCryptographicCheck: isDirectOrigin,
    });
  }

  private requireActiveEndpoint(link: IntercoopLinkDomainEntity): {
    edgeKey: string;
    baseUrl: string;
    subscribedApps: string[];
  } {
    if (!link.edge_key || !link.endpoint_url) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `Peer endpoint_url is not configured for edge ${link.edge_key ?? 'unknown'}`,
        { retryable: false },
      );
    }
    const apps = [INTERCOOP_SYSTEM_APP, ...new Set(link.enabled_apps ?? [])];
    return {
      edgeKey: link.edge_key.toLowerCase(),
      baseUrl: link.endpoint_url,
      subscribedApps: apps,
    };
  }

  private async computeMinCursorSeq(edgeKey: string, apps: readonly string[]): Promise<bigint> {
    const cursors = await this.cursorRepo.findByEdge(edgeKey);
    const byApp = new Map<string, bigint>();
    for (const cursor of cursors) {
      byApp.set(cursor.app, BigInt(cursor.last_seq));
    }

    let minSeq: bigint | null = null;
    for (const app of apps) {
      const seq = byApp.get(app) ?? 0n;
      if (minSeq === null || seq < minSeq) {
        minSeq = seq;
      }
    }
    return minSeq ?? 0n;
  }

  private async advanceAllAppCursors(
    edgeKey: string,
    apps: readonly string[],
    seq: bigint,
  ): Promise<void> {
    const now = new Date();
    for (const app of apps) {
      await this.cursorRepo.upsert(edgeKey, app, seq, now);
    }
  }

  private markEdgeSynced(edgeKey: string): void {
    this.lastSyncByEdge.set(edgeKey.toLowerCase(), Date.now());
  }
}
