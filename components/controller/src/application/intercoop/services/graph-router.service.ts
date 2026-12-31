import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import {
  assertNoPersonalData,
  formatNodeId,
  INTERCOOP_HOOKS_DISPATCHER,
  IntercoopChangeOp,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  normalizeChainId,
  normalizeCoopAccount,
  type IIntercoopHooksDispatcher,
  type IntercoopNodeRef,
  type LinkStateAnnouncement,
  type LinkStateNeighbor,
  type MoneyAmount,
} from '@coopenomics/intercoop';
import { linkStateAnnouncementSchema } from '@coopenomics/intercoop/schemas';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import {
  INTERCOOP_LINK_CHANGED_EVENT,
  INTERCOOP_LINK_STATE_DTO_VERSION,
  INTERCOOP_LINK_STATE_ENTITY_TYPE,
  INTERCOOP_SYSTEM_APP,
  type IntercoopLinkChangedEvent,
} from '~/domain/intercoop/events/intercoop.events';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_GRAPH_STATE_REPOSITORY,
  type IntercoopGraphStateItem,
  type IntercoopGraphStateRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { IntercoopPeerSignatureVerifier } from '~/infrastructure/intercoop/crypto/intercoop-peer-signature.verifier';
import {
  buildLinkStateJcs,
  signLinkStateAnnouncement,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import { computeEdgeScore } from '~/infrastructure/intercoop/math/intercoop-clearing-math.util';
import { ChangelogOutboxService } from './changelog-outbox.service';

export interface FindRouteInput {
  target: IntercoopNodeRef;
  app: string;
  /** Сумма операции для расчёта `Δ_net(e, A)`. */
  amount?: MoneyAmount;
  /** Исключённые рёбра (`edge_key` либо направленная строка `"<fromId>-><toId>"`) при переборе маршрутов. */
  excludedEdges?: ReadonlySet<string>;
  /** Исключённые узлы (`"<chain_id>:<account>"`) при переборе маршрутов. */
  excludedNodes?: ReadonlySet<string>;
  /** Предохранитель глубины BFS (по умолчанию `config.intercoop.max_hops = 10`). */
  maxHops?: number;
  /** Текущее время в мс для расчёта полураспада `W_clear(e, t)`. */
  nowMs?: number;
}

export interface RankedRoute {
  route_nodes: IntercoopNodeRef[];
  route_length: number;
  first_edge_key: string;
  w_clear: bigint;
  delta_net: bigint;
  score: bigint;
  score_scaled: bigint;
}

const ANNOUNCED_LINK_STATUSES: ReadonlySet<IntercoopLinkStatus> = new Set([
  IntercoopLinkStatus.ACTIVE,
  IntercoopLinkStatus.DEGRADED,
  IntercoopLinkStatus.PAUSED,
  IntercoopLinkStatus.SUSPENDED,
]);

const GRAPH_STATE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_SHORTEST_PATHS_COLLECTED = 256;

interface AdjacencyMap {
  edges: Map<string, IntercoopNodeRef[]>;
  directLinksByNodeId: Map<string, IntercoopLinkDomainEntity>;
}

interface BfsState {
  dist: Map<string, number>;
  parents: Map<string, string[]>;
  targetId: string;
}

/**
 * Карта графа федерации (`intercoop_graph_state`) и математический маршрутизатор
 * (`FR15`, `FR19`, `FR20`, `NFR3 < 50 мс`, `NFR16`).
 */
@Injectable()
export class GraphRouterService implements OnModuleInit {
  private lastLocalSeq = 0n;

  constructor(
    @Inject(INTERCOOP_GRAPH_STATE_REPOSITORY)
    private readonly graphStateRepo: IntercoopGraphStateRepository,
    @Inject(INTERCOOP_LINK_REPOSITORY)
    private readonly linkRepo: IntercoopLinkRepository,
    private readonly changelogOutbox: ChangelogOutboxService,
    private readonly signatureVerifier: IntercoopPeerSignatureVerifier,
    private readonly httpClient: IntercoopHttpClient,
    private readonly logger: WinstonLoggerService,
    @Optional()
    @Inject(INTERCOOP_HOOKS_DISPATCHER)
    private readonly hooksDispatcher: IIntercoopHooksDispatcher | null = null,
  ) {
    this.logger.setContext(GraphRouterService.name);
  }

  /** При старте узла публикует начальное объявление топологии, если локальной свежей записи нет. */
  async onModuleInit(): Promise<void> {
    if (!config.intercoop.enabled) return;
    try {
      const localChainId = config.blockchain.id.toLowerCase();
      const localCoop = config.coopname.toLowerCase();
      const stored = await this.graphStateRepo.findNode(localChainId, localCoop);
      if (stored && stored.expires_at.getTime() > Date.now()) return;
      await this.refreshLocalLinkState();
    } catch (error: unknown) {
      this.logger.warn(
        `Initial LinkStateAnnouncement refresh skipped: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Формирует, подписывает, сохраняет в `intercoop_graph_state` и публикует в
   * `intercoop_changelog` актуальное объявление топологии `LinkStateAnnouncement` (FR15, FR20).
   */
  async publishLocalLinkState(nowMs = Date.now()): Promise<LinkStateAnnouncement> {
    const localChainId = config.blockchain.id.toLowerCase();
    const localCoop = config.coopname.toLowerCase();
    const links = await this.linkRepo.findAllByCoopname(config.coopname);
    const neighbors = this.collectAnnouncedNeighbors(links);
    const nextSeq = await this.nextLocalAnnouncementSeq(localChainId, localCoop);

    const announcedAt = new Date(nowMs);
    const expiresAt = new Date(nowMs + GRAPH_STATE_TTL_MS);
    const wif = await this.httpClient.resolveSigningWif();
    const announcement = signLinkStateAnnouncement(
      {
        coop: localCoop,
        chain_id: localChainId,
        neighbors,
        seq: nextSeq.toString(),
        timestamp: announcedAt.toISOString(),
      },
      wif,
    );

    await this.graphStateRepo.upsertIfNewer({
      node_chain_id: localChainId,
      node_account: localCoop,
      seq: announcement.seq,
      neighbors: announcement.neighbors,
      signature: announcement.sig,
      announced_at: announcedAt,
      expires_at: expiresAt,
    });

    await this.changelogOutbox.publishLocal({
      app: INTERCOOP_SYSTEM_APP,
      entity_type: INTERCOOP_LINK_STATE_ENTITY_TYPE,
      entity_key: formatNodeId(localChainId, localCoop),
      op: IntercoopChangeOp.UPSERT,
      dto_version: INTERCOOP_LINK_STATE_DTO_VERSION,
      payload: announcement as unknown as Record<string, unknown>,
      proof: null,
    });

    return announcement;
  }

  /** Возвращает текущее подписанное объявление топологии узла (для `/intercoop/snapshot`). */
  async getLocalLinkState(): Promise<LinkStateAnnouncement | undefined> {
    const localChainId = config.blockchain.id.toLowerCase();
    const localCoop = config.coopname.toLowerCase();
    const stored = await this.graphStateRepo.findNode(localChainId, localCoop);
    if (stored && stored.expires_at.getTime() > Date.now()) {
      return {
        coop: stored.node_account,
        chain_id: stored.node_chain_id,
        neighbors: stored.neighbors,
        seq: stored.seq,
        timestamp: stored.announced_at.toISOString(),
        sig: stored.signature,
      };
    }

    try {
      return await this.publishLocalLinkState();
    } catch (error: unknown) {
      this.logger.warn(
        `Unable to build local LinkStateAnnouncement for snapshot: ${error instanceof Error ? error.message : String(error)}`,
      );
      return undefined;
    }
  }

  /**
   * Принимает и криптографически проверяет входящее `LinkStateAnnouncement` от узла графа,
   * сохраняет в `intercoop_graph_state` строго при монотонном росте `seq` (`BigInt`).
   */
  async applyAnnouncement(
    rawAnnouncement: unknown,
    options?: { rpcUrlHint?: string; nowMs?: number; requireCryptographicCheck?: boolean },
  ): Promise<boolean> {
    const nowMs = options?.nowMs ?? Date.now();
    const { announcement, nodeChainId, nodeAccount, announcedMs } = this.parseAnnouncement(rawAnnouncement, nowMs);

    if (
      nodeChainId === config.blockchain.id.toLowerCase() &&
      nodeAccount === config.coopname.toLowerCase()
    ) {
      return false;
    }

    const existing = await this.graphStateRepo.findNode(nodeChainId, nodeAccount);
    if (existing && BigInt(announcement.seq) <= BigInt(existing.seq)) {
      return false;
    }

    const canonical = buildLinkStateJcs({
      coop: nodeAccount,
      chain_id: nodeChainId,
      neighbors: announcement.neighbors,
      seq: announcement.seq,
      timestamp: announcement.timestamp,
    });

    await this.signatureVerifier.verifyNodeMessage({
      chainId: nodeChainId,
      account: nodeAccount,
      canonicalMessage: canonical,
      signature: announcement.sig,
      rpcUrlHint: options?.rpcUrlHint,
      requireCryptographicCheck: options?.requireCryptographicCheck,
    });

    return this.graphStateRepo.upsertIfNewer({
      node_chain_id: nodeChainId,
      node_account: nodeAccount,
      seq: announcement.seq,
      neighbors: announcement.neighbors,
      signature: announcement.sig,
      announced_at: new Date(announcedMs),
      expires_at: new Date(Math.max(announcedMs, nowMs) + GRAPH_STATE_TTL_MS),
    });
  }

  /**
   * Находит все кратчайшие маршруты длиной `d_min <= maxHops` от текущего узла до `target`
   * по подграфу `active`-рёбер приложения `app` и ранжирует их по убыванию
   * `Score(e, A) = W_clear(e, t) + α · Δ_net(e, A)` (FR19, FR20, NFR3 < 50 мс).
   */
  async findRoutes(input: FindRouteInput): Promise<RankedRoute[]> {
    const nowMs = input.nowMs ?? Date.now();
    const maxHops = Math.max(1, Math.min(input.maxHops ?? config.intercoop.max_hops, 32));
    const localId = formatNodeId(
      config.blockchain.id.toLowerCase(),
      config.coopname.toLowerCase(),
    );
    const targetId = formatNodeId(normalizeChainId(input.target.chain_id), normalizeCoopAccount(input.target.account));

    if (localId === targetId || input.excludedNodes?.has(targetId)) return [];

    const [activeLinks, activeStates] = await Promise.all([
      this.linkRepo.findByStatuses(config.coopname, [IntercoopLinkStatus.ACTIVE]),
      this.graphStateRepo.findAllActive(new Date(nowMs)),
    ]);

    const adjacency = this.buildFilteredAdjacency({
      localId,
      app: input.app,
      activeLinks,
      activeStates,
      excludedEdges: input.excludedEdges,
      excludedNodes: input.excludedNodes,
    });

    const rawPaths = this.bfsShortestPaths(localId, targetId, adjacency.edges, maxHops);
    if (rawPaths.length === 0) return [];

    return this.rankShortestPaths(rawPaths, adjacency.directLinksByNodeId, input.amount, nowMs);
  }

  /** Выбирает лучший маршрут либо бросает `INTERCOOP_NO_ACTIVE_ROUTE` (503). */
  async selectBestRoute(input: FindRouteInput): Promise<RankedRoute> {
    const routes = await this.findRoutes(input);
    if (routes.length === 0) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_NO_ACTIVE_ROUTE,
        `No active route to ${input.target.chain_id}:${input.target.account} for app "${input.app}"`,
        {
          httpStatus: 503,
          retryable: true,
          params: { target: input.target, app: input.app },
        },
      );
    }
    return routes[0];
  }

  /** Реакция на изменение локальных рёбер: перепубликация `LinkStateAnnouncement` и уведомление приложений. */
  @OnEvent(INTERCOOP_LINK_CHANGED_EVENT)
  async handleLocalLinkChanged(event: IntercoopLinkChangedEvent): Promise<void> {
    if (!config.intercoop.enabled) return;
    if (event.coopname.toLowerCase() !== config.coopname.toLowerCase()) return;

    try {
      await this.publishLocalLinkState();
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to publish LinkStateAnnouncement on link change: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (event.edge_key && event.status && event.previous_status && event.status !== event.previous_status) {
      await this.notifyAppsAboutLinkStateChange(event);
    }
  }

  /**
   * Периодическое обновление локального `LinkStateAnnouncement` (раз в 6 ч при TTL 24 ч):
   * не даёт записям в `intercoop_graph_state` соседей протухать в периоды без изменений рёбер.
   */
  @Cron('0 */6 * * *')
  async refreshLocalLinkState(): Promise<LinkStateAnnouncement | null> {
    if (!config.intercoop.enabled) return null;
    try {
      const links = await this.linkRepo.findAllByCoopname(config.coopname);
      if (this.collectAnnouncedNeighbors(links).length === 0) return null;
      return await this.publishLocalLinkState();
    } catch (error: unknown) {
      this.logger.warn(
        `Scheduled LinkStateAnnouncement refresh failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /** Плановая очистка просроченных записей `intercoop_graph_state`. */
  @Cron('30 3 * * *')
  async cleanupExpiredAnnouncements(): Promise<number> {
    if (!config.intercoop.enabled) return 0;
    return this.graphStateRepo.deleteExpired();
  }

  private collectAnnouncedNeighbors(links: IntercoopLinkDomainEntity[]): LinkStateNeighbor[] {
    return links
      .filter(
        (link) =>
          link.present !== false &&
          Boolean(link.peer_chain_id) &&
          Boolean(link.peer_account) &&
          ANNOUNCED_LINK_STATUSES.has(link.status),
      )
      .map((link) => ({
        peer: String(link.peer_account).toLowerCase(),
        peer_chain_id: String(link.peer_chain_id).toLowerCase(),
        status: link.status,
        apps: [...new Set((link.enabled_apps ?? []).map((a) => String(a)))].sort(),
      }))
      .sort((a, b) =>
        a.peer_chain_id === b.peer_chain_id
          ? a.peer.localeCompare(b.peer)
          : a.peer_chain_id.localeCompare(b.peer_chain_id),
      );
  }

  private async nextLocalAnnouncementSeq(localChainId: string, localCoop: string): Promise<bigint> {
    const existing = await this.graphStateRepo.findNode(localChainId, localCoop);
    const storedSeq = existing ? BigInt(existing.seq) : 0n;
    const baseSeq = storedSeq > this.lastLocalSeq ? storedSeq : this.lastLocalSeq;
    const nextSeq = baseSeq + 1n;
    this.lastLocalSeq = nextSeq;
    return nextSeq;
  }

  private parseAnnouncement(
    rawAnnouncement: unknown,
    nowMs: number,
  ): {
    announcement: LinkStateAnnouncement;
    nodeChainId: string;
    nodeAccount: string;
    announcedMs: number;
  } {
    assertNoPersonalData(rawAnnouncement, 'LinkStateAnnouncement');
    const parsed = linkStateAnnouncementSchema.safeParse(rawAnnouncement);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid LinkStateAnnouncement: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
        { retryable: false },
      );
    }

    const announcement = parsed.data;
    const announcedMs = Date.parse(announcement.timestamp);
    if (!Number.isFinite(announcedMs)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'Invalid LinkStateAnnouncement timestamp',
        { retryable: false },
      );
    }
    if (announcedMs - nowMs > config.intercoop.auth_window_sec * 1000) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_SIGNATURE_EXPIRED,
        'LinkStateAnnouncement timestamp is too far in the future',
        { retryable: false },
      );
    }

    return {
      announcement,
      nodeChainId: normalizeChainId(announcement.chain_id),
      nodeAccount: normalizeCoopAccount(announcement.coop),
      announcedMs,
    };
  }

  private rankShortestPaths(
    rawPaths: string[][],
    directLinksByNodeId: Map<string, IntercoopLinkDomainEntity>,
    amount: MoneyAmount | undefined,
    nowMs: number,
  ): RankedRoute[] {
    const halfLifeSec = BigInt(config.intercoop.clearing_half_life_days) * 86_400n;
    const alpha = config.intercoop.clearing_alpha;
    const ranked: RankedRoute[] = [];

    for (const nodeIds of rawPaths) {
      const firstLink = directLinksByNodeId.get(nodeIds[1]);
      if (!firstLink?.edge_key) continue;

      const scoreData = computeEdgeScore({ link: firstLink, amount, alpha, halfLifeSec, nowMs });
      const routeNodes = nodeIds.map((id) => this.parseNodeId(id));
      ranked.push({
        route_nodes: routeNodes,
        route_length: routeNodes.length - 1,
        first_edge_key: firstLink.edge_key.toLowerCase(),
        w_clear: scoreData.w_clear,
        delta_net: scoreData.delta_net,
        score: scoreData.score,
        score_scaled: scoreData.score_scaled,
      });
    }

    return ranked.sort((a, b) => this.compareRankedRoutes(a, b));
  }

  private compareRankedRoutes(a: RankedRoute, b: RankedRoute): number {
    if (a.score_scaled !== b.score_scaled) return b.score_scaled > a.score_scaled ? 1 : -1;
    if (a.w_clear !== b.w_clear) return b.w_clear > a.w_clear ? 1 : -1;
    if (a.first_edge_key !== b.first_edge_key) return a.first_edge_key.localeCompare(b.first_edge_key);
    return this.routeKey(a.route_nodes).localeCompare(this.routeKey(b.route_nodes));
  }

  private async notifyAppsAboutLinkStateChange(event: IntercoopLinkChangedEvent): Promise<void> {
    if (!this.hooksDispatcher || !event.edge_key || !event.status || !event.previous_status) return;
    const link = await this.linkRepo.findByEdgeKey(event.edge_key);
    if (!link?.peer_chain_id || !link.peer_account) return;

    const apps = event.enabled_apps ?? link.enabled_apps ?? [];
    const peer = { chain_id: link.peer_chain_id, account: link.peer_account };
    for (const app of apps) {
      await this.dispatchSingleAppLinkState(app, event, peer, apps);
    }
  }

  private async dispatchSingleAppLinkState(
    app: string,
    event: IntercoopLinkChangedEvent,
    peer: IntercoopNodeRef,
    apps: string[],
  ): Promise<void> {
    if (!this.hooksDispatcher || !event.edge_key || !event.status || !event.previous_status) return;
    try {
      await this.hooksDispatcher.dispatchClearingEvent(app, {
        kind: 'linkStateChanged',
        edge_key: event.edge_key,
        peer,
        previous_status: event.previous_status,
        status: event.status,
        ...(event.reason_code ? { reason_code: event.reason_code } : {}),
        enabled_apps: apps,
        changed_at: event.changed_at,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to dispatch linkStateChanged to app "${app}" for edge ${event.edge_key}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private buildFilteredAdjacency(params: {
    localId: string;
    app: string;
    activeLinks: IntercoopLinkDomainEntity[];
    activeStates: IntercoopGraphStateItem[];
    excludedEdges?: ReadonlySet<string>;
    excludedNodes?: ReadonlySet<string>;
  }): AdjacencyMap {
    const stateByNodeId = new Map<string, IntercoopGraphStateItem>();
    for (const state of params.activeStates) {
      stateByNodeId.set(formatNodeId(state.node_chain_id, state.node_account), state);
    }

    const edges = new Map<string, IntercoopNodeRef[]>();
    const directLinksByNodeId = new Map<string, IntercoopLinkDomainEntity>();
    edges.set(
      params.localId,
      this.collectLocalNeighbors(params, stateByNodeId, directLinksByNodeId),
    );

    for (const [nodeId, state] of stateByNodeId.entries()) {
      if (nodeId === params.localId || params.excludedNodes?.has(nodeId)) continue;
      const activeNeighbors = this.collectRemoteNeighbors(nodeId, state, params, stateByNodeId);
      if (activeNeighbors.length > 0) {
        edges.set(nodeId, activeNeighbors);
      }
    }

    return { edges, directLinksByNodeId };
  }

  private collectLocalNeighbors(
    params: {
      localId: string;
      app: string;
      activeLinks: IntercoopLinkDomainEntity[];
      excludedEdges?: ReadonlySet<string>;
      excludedNodes?: ReadonlySet<string>;
    },
    stateByNodeId: Map<string, IntercoopGraphStateItem>,
    directLinksByNodeId: Map<string, IntercoopLinkDomainEntity>,
  ): IntercoopNodeRef[] {
    const neighbors: IntercoopNodeRef[] = [];
    for (const link of params.activeLinks) {
      const peerRef = this.extractEligibleLocalPeer(link, params, stateByNodeId);
      if (!peerRef) continue;
      directLinksByNodeId.set(formatNodeId(peerRef.chain_id, peerRef.account), link);
      neighbors.push(peerRef);
    }
    return neighbors;
  }

  private extractEligibleLocalPeer(
    link: IntercoopLinkDomainEntity,
    params: {
      localId: string;
      app: string;
      excludedEdges?: ReadonlySet<string>;
      excludedNodes?: ReadonlySet<string>;
    },
    stateByNodeId: Map<string, IntercoopGraphStateItem>,
  ): IntercoopNodeRef | null {
    const active = this.extractActiveAppLinkPeer(link, params.app);
    if (!active) return null;

    const { peerRef, edgeKey } = active;
    const peerId = formatNodeId(peerRef.chain_id, peerRef.account);
    if (params.excludedNodes?.has(peerId)) return null;
    if (this.isEdgeExcluded(params.localId, peerId, edgeKey, params.excludedEdges)) return null;
    if (this.isBlockedByPeerAnnouncement(peerId, params.localId, params.app, stateByNodeId)) {
      return null;
    }
    return peerRef;
  }

  private extractActiveAppLinkPeer(
    link: IntercoopLinkDomainEntity,
    app: string,
  ): { peerRef: IntercoopNodeRef; edgeKey: string } | null {
    if (link.present === false || link.status !== IntercoopLinkStatus.ACTIVE) return null;
    if (!link.peer_chain_id || !link.peer_account || !link.edge_key) return null;
    if (!(link.enabled_apps ?? []).includes(app)) return null;
    return {
      peerRef: {
        chain_id: link.peer_chain_id.toLowerCase(),
        account: link.peer_account.toLowerCase(),
      },
      edgeKey: link.edge_key.toLowerCase(),
    };
  }

  private collectRemoteNeighbors(
    nodeId: string,
    state: IntercoopGraphStateItem,
    params: {
      app: string;
      excludedEdges?: ReadonlySet<string>;
      excludedNodes?: ReadonlySet<string>;
    },
    stateByNodeId: Map<string, IntercoopGraphStateItem>,
  ): IntercoopNodeRef[] {
    const activeNeighbors: IntercoopNodeRef[] = [];
    for (const neighbor of state.neighbors) {
      if (neighbor.status !== IntercoopLinkStatus.ACTIVE || !neighbor.apps.includes(params.app)) {
        continue;
      }
      const targetRef: IntercoopNodeRef = {
        chain_id: neighbor.peer_chain_id.toLowerCase(),
        account: neighbor.peer.toLowerCase(),
      };
      const targetId = formatNodeId(targetRef.chain_id, targetRef.account);
      if (params.excludedNodes?.has(targetId)) continue;
      if (this.isEdgeExcluded(nodeId, targetId, null, params.excludedEdges)) continue;
      if (this.isBlockedByPeerAnnouncement(targetId, nodeId, params.app, stateByNodeId)) continue;
      activeNeighbors.push(targetRef);
    }
    return activeNeighbors;
  }

  private isEdgeExcluded(
    fromId: string,
    toId: string,
    directEdgeKey: string | null,
    excludedEdges?: ReadonlySet<string>,
  ): boolean {
    if (!excludedEdges || excludedEdges.size === 0) return false;
    if (directEdgeKey && excludedEdges.has(directEdgeKey)) return true;
    return excludedEdges.has(`${fromId}->${toId}`) || excludedEdges.has(`${toId}->${fromId}`);
  }

  private isBlockedByPeerAnnouncement(
    peerId: string,
    fromId: string,
    app: string,
    stateByNodeId: Map<string, IntercoopGraphStateItem>,
  ): boolean {
    const peerState = stateByNodeId.get(peerId);
    if (!peerState) return false;

    const reverseEdge = peerState.neighbors.find(
      (item) => formatNodeId(item.peer_chain_id, item.peer) === fromId,
    );
    if (reverseEdge) {
      return reverseEdge.status !== IntercoopLinkStatus.ACTIVE || !reverseEdge.apps.includes(app);
    }

    // Обратного ребра в актуальном объявлении соседа нет — не пропускаем
    // маршрут к соседу, если у него вообще нет ни одного активного ребра с
    // аттестованным приложением app (иначе app-фильтр обходится через чужие
    // приложения соседа).
    return !peerState.neighbors.some(
      (item) => item.status === IntercoopLinkStatus.ACTIVE && item.apps.includes(app),
    );
  }

  /** Поуровневый BFS: собирает все кратчайшие простые пути длины `d_min <= maxHops`. */
  private bfsShortestPaths(
    startId: string,
    targetId: string,
    adjacency: Map<string, IntercoopNodeRef[]>,
    maxHops: number,
  ): string[][] {
    const state: BfsState = {
      dist: new Map<string, number>([[startId, 0]]),
      parents: new Map<string, string[]>(),
      targetId,
    };

    let frontier: string[] = [startId];
    let depth = 0;
    let found = false;

    while (frontier.length > 0 && depth < maxHops && !found) {
      depth += 1;
      const step = this.expandBfsLevel(frontier, depth, adjacency, state);
      frontier = step.nextFrontier;
      found = step.foundTarget;
    }

    if (!found) return [];
    return this.reconstructShortestPaths(startId, targetId, state.parents);
  }

  private expandBfsLevel(
    frontier: string[],
    nextDepth: number,
    adjacency: Map<string, IntercoopNodeRef[]>,
    state: BfsState,
  ): { nextFrontier: string[]; foundTarget: boolean } {
    const nextFrontierSet = new Set<string>();
    let foundTarget = false;

    for (const current of frontier) {
      for (const neighbor of adjacency.get(current) ?? []) {
        const nextId = formatNodeId(neighbor.chain_id, neighbor.account);
        if (this.visitBfsNeighbor(current, nextId, nextDepth, state, nextFrontierSet)) {
          foundTarget = true;
        }
      }
    }

    return { nextFrontier: [...nextFrontierSet], foundTarget };
  }

  private visitBfsNeighbor(
    current: string,
    nextId: string,
    nextDepth: number,
    state: BfsState,
    nextFrontierSet: Set<string>,
  ): boolean {
    const knownDist = state.dist.get(nextId);
    if (knownDist === undefined) {
      state.dist.set(nextId, nextDepth);
      state.parents.set(nextId, [current]);
      nextFrontierSet.add(nextId);
      return nextId === state.targetId;
    }
    if (knownDist === nextDepth) {
      const list = state.parents.get(nextId);
      if (list && !list.includes(current)) {
        list.push(current);
      }
    }
    return false;
  }

  private reconstructShortestPaths(
    startId: string,
    targetId: string,
    parents: Map<string, string[]>,
  ): string[][] {
    const results: string[][] = [];
    const stack: string[] = [targetId];

    const backtrack = (nodeId: string): void => {
      if (results.length >= MAX_SHORTEST_PATHS_COLLECTED) return;
      if (nodeId === startId) {
        results.push([...stack].reverse());
        return;
      }
      for (const pred of parents.get(nodeId) ?? []) {
        stack.push(pred);
        backtrack(pred);
        stack.pop();
      }
    };

    backtrack(targetId);
    return results;
  }

  private parseNodeId(nodeId: string): IntercoopNodeRef {
    const sep = nodeId.indexOf(':');
    return {
      chain_id: nodeId.slice(0, sep),
      account: nodeId.slice(sep + 1),
    };
  }

  private routeKey(nodes: IntercoopNodeRef[]): string {
    return nodes.map((n) => `${n.chain_id}:${n.account}`).join('>');
  }
}
