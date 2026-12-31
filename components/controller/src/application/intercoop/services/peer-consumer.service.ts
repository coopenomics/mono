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
  abortController: AbortController;
  consecutiveErrors: number;
  lastError: string | null;
  lastSyncAtMs: number | null;
}

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;
const POLL_PAGE_LIMIT = 200;
const MAX_SSE_BUFFER_BYTES = 2 * 1024 * 1024;
const WORKER_RECONCILE_INTERVAL_MS = 30_000;

/**
 * Потребитель журналов репликации активных прямых соседей (`FR16`, `FR17`, `FR18`,
 * `NFR1`, `NFR4`, `NFR5`, `NFR15`, `NFR16`).
 *
 * Особенности:
 * - SSE-подписка `/intercoop/changes/stream` как основной транспорт (`< 1 с`/переход)
 *   с поллинг-страховкой `/intercoop/changes` и экспоненциальным backoff (без проглоченных ошибок);
 * - курсоры `intercoop_peer_cursors` разбираются и сравниваются строго через `BigInt`;
 * - защита от петель и дублей: `hop_count < max_hops` (`10`) и `UNIQUE (origin_chain_id, origin_coop, origin_seq)`;
 * - идемпотентная передача в приложение через `IntercoopAppHooksDispatcher` (`onSync('change' | 'snapshot')`)
 *   до продвижения курсора (at-least-once, 0 потерь) и равная ретрансляция с `hop_count + 1`
 *   и сохранением `origin_sig` без асимметричного сокрытия;
 * - полное восстановление по `/intercoop/snapshot` при `410 Gone`;
 * - полная изоляция сбоев партнёров от локальных операций узла (`NFR5`) и `O(direct edges)` памяти (`NFR15`).
 */
@Injectable()
export class PeerConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly workers = new Map<string, PeerWorkerHandle>();
  private readonly lastSyncByEdge = new Map<string, number>();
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
      const activeKeys = new Set<string>();

      for (const link of activeLinks) {
        if (link.present === false || !link.edge_key || !link.endpoint_url) continue;
        const edgeKey = link.edge_key.toLowerCase();
        activeKeys.add(edgeKey);
        if (!this.workers.has(edgeKey)) {
          this.startPeerWorker(edgeKey);
        }
      }

      for (const [edgeKey, handle] of this.workers.entries()) {
        if (!activeKeys.has(edgeKey)) {
          handle.abortController.abort();
          this.workers.delete(edgeKey);
        }
      }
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
      const query = new URLSearchParams({
        since: sinceSeq.toString(),
        apps: subscribedApps.join(','),
        limit: String(POLL_PAGE_LIMIT),
      });

      let rawPage: unknown;
      try {
        rawPage = await this.httpClient.requestJson({
          baseUrl,
          path: `/intercoop/changes?${query.toString()}`,
          method: 'GET',
          signed: true,
        });
      } catch (error: unknown) {
        if (
          error instanceof IntercoopError &&
          error.code === IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED
        ) {
          const recovery = await this.recoverFromSnapshot(link, subscribedApps);
          return processedCount + recovery.items_applied;
        }
        throw error;
      }

      const parsed = changesResponseSchema.safeParse(rawPage);
      if (!parsed.success) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
          `Invalid /intercoop/changes response from ${link.peer_account}: ${parsed.error.issues[0]?.message ?? 'schema error'}`,
          { retryable: false },
        );
      }

      for (const envelope of parsed.data.items) {
        const outcome = await this.processIncomingEnvelope(link, envelope);
        if (outcome.outcome === EnvelopeProcessOutcome.APPLIED) {
          processedCount += 1;
        }
      }

      const nextSeq = BigInt(parsed.data.next_seq);
      if (nextSeq > sinceSeq) {
        await this.advanceAllAppCursors(edgeKey, subscribedApps, nextSeq);
      }
      this.markEdgeSynced(edgeKey);

      if (!parsed.data.has_more || parsed.data.items.length === 0) {
        break;
      }
    }

    return processedCount;
  }

  /**
   * Открывает SSE-поток `/intercoop/changes/stream` к соседу и потоково обрабатывает события
   * без накопления истории в памяти (`NFR15`). При `410 Gone` переключается на `/intercoop/snapshot`.
   */
  async streamPeerOnce(link: IntercoopLinkDomainEntity, signal?: AbortSignal): Promise<void> {
    const { edgeKey, baseUrl, subscribedApps } = this.requireActiveEndpoint(link);
    const sinceSeq = await this.computeMinCursorSeq(edgeKey, subscribedApps);
    const query = new URLSearchParams({
      since: sinceSeq.toString(),
      apps: subscribedApps.join(','),
    });

    let response: globalThis.Response;
    try {
      response = await this.httpClient.openEventStream({
        baseUrl,
        path: `/intercoop/changes/stream?${query.toString()}`,
        signal,
      });
    } catch (error: unknown) {
      if (
        error instanceof IntercoopError &&
        error.code === IntercoopErrorCode.INTERCOOP_CURSOR_EXPIRED
      ) {
        await this.recoverFromSnapshot(link, subscribedApps);
        return;
      }
      throw error;
    }

    const body = response.body;
    if (!body) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `Empty SSE stream body from ${link.peer_account}`,
        { retryable: true },
      );
    }

    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    try {
      while (!signal?.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;

        buffer += decoder.decode(value, { stream: true });
        if (Buffer.byteLength(buffer, 'utf8') > MAX_SSE_BUFFER_BYTES) {
          throw new IntercoopError(
            IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
            `SSE frame buffer exceeded ${MAX_SSE_BUFFER_BYTES} bytes from ${link.peer_account}`,
            { retryable: true },
          );
        }

        let boundary = this.findSseEventBoundary(buffer);
        while (boundary !== null) {
          const frame = buffer.slice(0, boundary.index);
          buffer = buffer.slice(boundary.index + boundary.length);
          await this.handleSseFrame(link, edgeKey, frame);
          boundary = this.findSseEventBoundary(buffer);
        }
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
        // Поток уже закрыт
      }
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

    const snapshot = parsed.data;
    const snapshotSeq = BigInt(snapshot.seq);
    const peerRef: IntercoopNodeRef = {
      chain_id: String(link.peer_chain_id).toLowerCase(),
      account: String(link.peer_account).toLowerCase(),
    };

    if (snapshot.link_state) {
      await this.graphRouter.applyAnnouncement(snapshot.link_state, {
        rpcUrlHint: link.peer_rpc_url ?? undefined,
      });
    }

    const groupedByApp = new Map<string, ChangelogEnvelope[]>();
    const localChainId = config.blockchain.id.toLowerCase();
    const localCoop = config.coopname.toLowerCase();

    let itemsApplied = 0;
    let itemsRelayed = 0;

    for (const envelope of snapshot.items) {
      const effectiveMaxHops = Math.min(envelope.max_hops, config.intercoop.max_hops);
      if (envelope.hop_count >= effectiveMaxHops) continue;

      this.verifyEnvelopeContent(envelope);
      await this.verifyEnvelopeOriginSignature(link, envelope);

      if (
        envelope.origin_chain_id.toLowerCase() === localChainId &&
        envelope.origin_coop.toLowerCase() === localCoop
      ) {
        continue;
      }

      if (
        envelope.app === INTERCOOP_SYSTEM_APP &&
        envelope.entity_type === INTERCOOP_LINK_STATE_ENTITY_TYPE
      ) {
        const updated = await this.graphRouter.applyAnnouncement(envelope.payload, {
          rpcUrlHint:
            envelope.origin_chain_id.toLowerCase() === peerRef.chain_id
              ? (link.peer_rpc_url ?? undefined)
              : undefined,
        });
        if (updated) itemsApplied += 1;

        const relayed = await this.changelogOutbox.appendRelayedWithCursor(envelope, {
          edgeKey,
          app: envelope.app,
          lastSeq: snapshotSeq,
        });
        if (relayed) itemsRelayed += 1;
        continue;
      }

      const list = groupedByApp.get(envelope.app) ?? [];
      list.push(envelope);
      groupedByApp.set(envelope.app, list);
    }

    const appsRecovered: string[] = [];
    for (const [app, appItems] of groupedByApp.entries()) {
      if (this.hooksDispatcher) {
        const hookResult = await this.hooksDispatcher.dispatchSync(app, {
          kind: 'snapshot',
          app,
          peer: peerRef,
          seq: snapshot.seq,
          items: appItems,
        });
        itemsApplied += hookResult.applied_count ?? (hookResult.applied ? appItems.length : 0);
      }
      appsRecovered.push(app);

      for (const envelope of appItems) {
        const relayed = await this.changelogOutbox.appendRelayedWithCursor(envelope, {
          edgeKey,
          app,
          lastSeq: snapshotSeq,
        });
        if (relayed) itemsRelayed += 1;
      }
    }

    await this.advanceAllAppCursors(edgeKey, targetApps, snapshotSeq);
    this.markEdgeSynced(edgeKey);

    this.logger.log(
      `Recovered edge ${edgeKey} (${peerRef.account}) from snapshot seq=${snapshot.seq} (applied=${itemsApplied}, relayed=${itemsRelayed})`,
    );

    return {
      seq: snapshot.seq,
      apps_recovered: appsRecovered,
      items_applied: itemsApplied,
      items_relayed: itemsRelayed,
    };
  }

  /**
   * Идемпотентная обработка одного входящего конверта `ChangelogEnvelope` от соседа:
   * проверка схемы, ПДн, `payload_hash`, `origin_sig`, `hop_count < max_hops`,
   * дедупликация `(origin_chain_id, origin_coop, origin_seq)`, вызов `onSync('change')`
   * или `GraphRouterService.applyAnnouncement`, атомарная ретрансляция (`hop_count + 1`)
   * и продвижение курсора `BigInt`.
   */
  async processIncomingEnvelope(
    link: IntercoopLinkDomainEntity,
    rawEnvelope: unknown,
  ): Promise<ProcessEnvelopeResult> {
    const parsed = changelogEnvelopeSchema.safeParse(rawEnvelope);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid ChangelogEnvelope: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
        { retryable: false },
      );
    }

    const envelope = parsed.data;
    const edgeKey = String(link.edge_key).toLowerCase();
    const incomingSeq = BigInt(envelope.seq);

    // 1. Сравнение курсора строго через BigInt (без потери точности > 2^53).
    const existingCursor = await this.cursorRepo.find(edgeKey, envelope.app);
    const currentCursorSeq = existingCursor ? BigInt(existingCursor.last_seq) : 0n;
    if (incomingSeq <= currentCursorSeq) {
      return { outcome: EnvelopeProcessOutcome.STALE_CURSOR_SKIPPED };
    }

    // 2. Защита от зацикливания по глубине `hop_count < max_hops`.
    const effectiveMaxHops = Math.min(envelope.max_hops, config.intercoop.max_hops);
    if (envelope.hop_count >= effectiveMaxHops) {
      await this.cursorRepo.upsert(edgeKey, envelope.app, incomingSeq);
      this.markEdgeSynced(edgeKey);
      return { outcome: EnvelopeProcessOutcome.HOP_LIMIT_DROPPED };
    }

    // 3. Собственная запись, вернувшаяся по циклу графа — немедленно отбрасываем.
    const originChainId = envelope.origin_chain_id.toLowerCase();
    const originCoop = envelope.origin_coop.toLowerCase();
    const originSeq = BigInt(envelope.origin_seq);
    if (
      originChainId === config.blockchain.id.toLowerCase() &&
      originCoop === config.coopname.toLowerCase()
    ) {
      await this.cursorRepo.upsert(edgeKey, envelope.app, incomingSeq);
      this.markEdgeSynced(edgeKey);
      return { outcome: EnvelopeProcessOutcome.LOOP_DROPPED };
    }

    // 4. Проверка ПДн, хэша payload и подписи автора `origin_sig`.
    this.verifyEnvelopeContent(envelope);
    await this.verifyEnvelopeOriginSignature(link, envelope);

    // 5. Проверка дубля по `UNIQUE (origin_chain_id, origin_coop, origin_seq)`.
    const alreadySeen = await this.changelogOutbox.hasOrigin(originChainId, originCoop, originSeq);
    if (alreadySeen) {
      await this.cursorRepo.upsert(edgeKey, envelope.app, incomingSeq);
      this.markEdgeSynced(edgeKey);
      return { outcome: EnvelopeProcessOutcome.DUPLICATE };
    }

    // 6. Доставка обработчику ДО фиксации курсора и outbox (гарантия at-least-once, NFR4).
    if (
      envelope.app === INTERCOOP_SYSTEM_APP &&
      envelope.entity_type === INTERCOOP_LINK_STATE_ENTITY_TYPE
    ) {
      await this.graphRouter.applyAnnouncement(envelope.payload, {
        rpcUrlHint:
          originChainId === String(link.peer_chain_id ?? '').toLowerCase()
            ? (link.peer_rpc_url ?? undefined)
            : undefined,
      });
    } else if (this.hooksDispatcher) {
      await this.hooksDispatcher.dispatchSync(envelope.app, {
        kind: 'change',
        envelope,
      });
    }

    // 7. Атомарная ретрансляция в локальный outbox (`hop_count + 1`, сохранение `origin_sig`)
    // и монотонное продвижение курсора внутри `inTransaction(db, ...)`.
    const relayed = await this.changelogOutbox.appendRelayedWithCursor(envelope, {
      edgeKey,
      app: envelope.app,
      lastSeq: incomingSeq,
    });
    this.markEdgeSynced(edgeKey);

    if (!relayed) {
      return { outcome: EnvelopeProcessOutcome.DUPLICATE };
    }

    return {
      outcome: EnvelopeProcessOutcome.APPLIED,
      relayed_seq: relayed.seq,
    };
  }

  private startPeerWorker(edgeKey: string): void {
    const handle: PeerWorkerHandle = {
      edgeKey,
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
        const link = await this.linkRepo.findByEdgeKey(handle.edgeKey);
        if (!link || link.present === false || link.status !== IntercoopLinkStatus.ACTIVE || !link.endpoint_url) {
          this.workers.delete(handle.edgeKey);
          return;
        }

        // Страховочный поллинг догоняет пропущенный backlog (включая 410 Gone → снимок),
        // затем открываем живой SSE-поток для доставки < 1 с.
        await this.pollPeerOnce(link);
        handle.consecutiveErrors = 0;
        handle.lastError = null;
        handle.lastSyncAtMs = Date.now();

        if (signal.aborted || this.shuttingDown) return;
        await this.streamPeerOnce(link, signal);
        handle.consecutiveErrors = 0;
      } catch (error: unknown) {
        if (signal.aborted || this.shuttingDown) return;
        handle.consecutiveErrors += 1;
        const message = error instanceof Error ? error.message : String(error);
        handle.lastError = message;
        const delayMs = this.computeBackoffMs(handle.consecutiveErrors);
        this.logger.warn(
          `PeerConsumer error on edge ${handle.edgeKey} (attempt=${handle.consecutiveErrors}, backoff=${delayMs}ms): ${message}`,
        );
        await this.waitBackoff(delayMs, signal);
      }
    }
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
    rawFrame: string,
  ): Promise<void> {
    const lines = rawFrame.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line) continue;
      if (line.startsWith(':')) {
        // Heartbeat-комментарий подтверждает живость соединения.
        this.markEdgeSynced(edgeKey);
        continue;
      }
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    const parsedJson = JSON.parse(rawData) as unknown;

    // enum-literal: стандартное имя SSE-события ошибки протокола intercoop v1
    if (eventName === 'error') {
      const errObj = parsedJson as { code?: string; message?: string; retryable?: boolean };
      const code =
        errObj.code && Object.values(IntercoopErrorCode).includes(errObj.code as IntercoopErrorCode)
          ? (errObj.code as IntercoopErrorCode)
          : IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE;
      throw new IntercoopError(code, errObj.message ?? `SSE stream error (${code})`, {
        retryable: errObj.retryable ?? true,
      });
    }

    await this.processIncomingEnvelope(link, parsedJson);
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
    const isDirectOrigin =
      originChainId === String(link.peer_chain_id ?? '').toLowerCase() &&
      originCoop === String(link.peer_account ?? '').toLowerCase();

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
      rpcUrlHint: isDirectOrigin ? (link.peer_rpc_url ?? undefined) : undefined,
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
