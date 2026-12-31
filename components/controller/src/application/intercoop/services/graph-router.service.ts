import { Inject, Injectable, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import {
  assertNoPersonalData,
  edgeKeyOf,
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
  /** Направленные активные рёбра `nodeId -> массив доступных соседей`. */
  edges: Map<string, IntercoopNodeRef[]>;
  /** Прямые активные рёбра локального узла, проиндексированные по `nodeId` соседа. */
  directLinksByNodeId: Map<string, IntercoopLinkDomainEntity>;
}

/**
 * Карта графа федерации (`intercoop_graph_state`) и математический маршрутизатор
 * (`FR15`, `FR19`, `FR20`, `NFR3 < 50 мс`, `NFR16`).
 *
 * Возможности:
 * 1. Публикация подписанных `LinkStateAnnouncement` при изменении состава рёбер,
 *    статусов (`active`/`degraded`/`paused`/`suspended`) и подключённых приложений
 *    через `intercoop_changelog` (мгновенный flooding поверх SSE).
 * 2. Криптографическая проверка и идемпотентное сохранение входящих объявлений
 *    (`WHERE stored.seq < incoming.seq`).
 * 3. Фильтрация подграфа по `active`-рёбрам с аттестованным целевым приложением `app`
 *    с автоматическим исключением `paused`/`degraded`/`suspended` с любой стороны ребра.
 * 4. Поиск всех кратчайших маршрутов BFS в пределах `max_hops` (10) и ранжирование по
 *    `Score(e, A) = W_clear(e, t) + α · Δ_net(e, A)` с точным Q32-полураспадом.
 * 5. Перебор следующего доступного маршрута через `excludedEdges`/`excludedNodes`.
 */
@Injectable()
export class GraphRouterService {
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

  /**
   * Формирует, подписывает, сохраняет в `intercoop_graph_state` и публикует в
   * `intercoop_changelog` актуальное объявление топологии `LinkStateAnnouncement`
   * текущего узла (FR15, FR20).
   */
  async publishLocalLinkState(nowMs = Date.now()): Promise<LinkStateAnnouncement> {
    const localChainId = config.blockchain.id.toLowerCase();
    const localCoop = config.coopname.toLowerCase();
    const links = await this.linkRepo.findAllByCoopname(config.coopname);

    const neighbors: LinkStateNeighbor[] = links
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

    const existing = await this.graphStateRepo.findNode(localChainId, localCoop);
    const storedSeq = existing ? BigInt(existing.seq) : 0n;
    const baseSeq = storedSeq > this.lastLocalSeq ? storedSeq : this.lastLocalSeq;
    const nextSeq = baseSeq + 1n;
    this.lastLocalSeq = nextSeq;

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
   * Возвращает `true`, если состояние графа обновлено.
   */
  async applyAnnouncement(
    rawAnnouncement: unknown,
    options?: { rpcUrlHint?: string; nowMs?: number },
  ): Promise<boolean> {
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
    const nodeChainId = normalizeChainId(announcement.chain_id);
    const nodeAccount = normalizeCoopAccount(announcement.coop);
    const nowMs = options?.nowMs ?? Date.now();
    const announcedMs = Date.parse(announcement.timestamp);
    if (!Number.isFinite(announcedMs)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'Invalid LinkStateAnnouncement timestamp',
        { retryable: false },
      );
    }

    const maxFutureSkewMs = config.intercoop.auth_window_sec * 1000;
    if (announcedMs - nowMs > maxFutureSkewMs) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_SIGNATURE_EXPIRED,
        'LinkStateAnnouncement timestamp is too far in the future',
        { retryable: false },
      );
    }

    // Не перезаписываем собственное состояние узла чужим входящим пакетом.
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
    });

    const announcedAt = new Date(announcedMs);
    const expiresAt = new Date(Math.max(announcedMs, nowMs) + GRAPH_STATE_TTL_MS);

    return this.graphStateRepo.upsertIfNewer({
      node_chain_id: nodeChainId,
      node_account: nodeAccount,
      seq: announcement.seq,
      neighbors: announcement.neighbors,
      signature: announcement.sig,
      announced_at: announcedAt,
      expires_at: expiresAt,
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

    const localRef: IntercoopNodeRef = {
      chain_id: config.blockchain.id.toLowerCase(),
      account: config.coopname.toLowerCase(),
    };
    const targetRef: IntercoopNodeRef = {
      chain_id: normalizeChainId(input.target.chain_id),
      account: normalizeCoopAccount(input.target.account),
    };
    const localId = formatNodeId(localRef.chain_id, localRef.account);
    const targetId = formatNodeId(targetRef.chain_id, targetRef.account);

    if (localId === targetId) return [];
    if (input.excludedNodes?.has(targetId)) return [];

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

    const halfLifeSec = BigInt(config.intercoop.clearing_half_life_days) * 86_400n;
    const alpha = config.intercoop.clearing_alpha;

    const ranked: RankedRoute[] = [];
    for (const nodeIds of rawPaths) {
      const firstHopId = nodeIds[1];
      const firstLink = adjacency.directLinksByNodeId.get(firstHopId);
      if (!firstLink || !firstLink.edge_key) continue;

      const scoreData = computeEdgeScore({
        link: firstLink,
        amount: input.amount,
        alpha,
        halfLifeSec,
        nowMs,
      });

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

    ranked.sort((a, b) => {
      if (a.score_scaled !== b.score_scaled) return b.score_scaled > a.score_scaled ? 1 : -1;
      if (a.w_clear !== b.w_clear) return b.w_clear > a.w_clear ? 1 : -1;
      if (a.first_edge_key !== b.first_edge_key) {
        return a.first_edge_key.localeCompare(b.first_edge_key);
      }
      return this.routeKey(a.route_nodes).localeCompare(this.routeKey(b.route_nodes));
    });

    return ranked;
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

  /** Плановая очистка просроченных записей `intercoop_graph_state`. */
  @Cron('30 3 * * *')
  async cleanupExpiredAnnouncements(): Promise<number> {
    if (!config.intercoop.enabled) return 0;
    return this.graphStateRepo.deleteExpired();
  }

  private async notifyAppsAboutLinkStateChange(event: IntercoopLinkChangedEvent): Promise<void> {
    if (!this.hooksDispatcher || !event.edge_key || !event.status || !event.previous_status) return;
    const link = await this.linkRepo.findByEdgeKey(event.edge_key);
    if (!link?.peer_chain_id || !link.peer_account) return;

    const apps = event.enabled_apps ?? link.enabled_apps ?? [];
    for (const app of apps) {
      try {
        await this.hooksDispatcher.dispatchClearingEvent(app, {
          kind: 'linkStateChanged',
          edge_key: event.edge_key,
          peer: {
            chain_id: link.peer_chain_id,
            account: link.peer_account,
          },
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
      const id = formatNodeId(state.node_chain_id, state.node_account);
      stateByNodeId.set(id, state);
    }

    const edges = new Map<string, IntercoopNodeRef[]>();
    const directLinksByNodeId = new Map<string, IntercoopLinkDomainEntity>();

    // 1. Исходящие рёбра локального узла берём авторитетно из `intercoop_links` (статус ACTIVE + app),
    // дополнительно сверяя обратное объявление соседа в `intercoop_graph_state` (если сосед в paused/degraded/suspended).
    const localNeighbors: IntercoopNodeRef[] = [];
    for (const link of params.activeLinks) {
      if (link.present === false || link.status !== IntercoopLinkStatus.ACTIVE) continue;
      if (!link.peer_chain_id || !link.peer_account || !link.edge_key) continue;
      if (!(link.enabled_apps ?? []).includes(params.app)) continue;

      const peerRef: IntercoopNodeRef = {
        chain_id: link.peer_chain_id.toLowerCase(),
        account: link.peer_account.toLowerCase(),
      };
      const peerId = formatNodeId(peerRef.chain_id, peerRef.account);
      const edgeKey = link.edge_key.toLowerCase();

      if (params.excludedNodes?.has(peerId)) continue;
      if (this.isEdgeExcluded(params.localId, peerId, edgeKey, params.excludedEdges)) continue;
      if (this.isBlockedByPeerAnnouncement(peerId, params.localId, params.app, stateByNodeId)) continue;

      directLinksByNodeId.set(peerId, link);
      localNeighbors.push(peerRef);
    }
    edges.set(params.localId, localNeighbors);

    // 2. Транзитные и удалённые рёбра графа берём из актуальных подписанных `LinkStateAnnouncement`.
    for (const [nodeId, state] of stateByNodeId.entries()) {
      if (nodeId === params.localId) continue;
      if (params.excludedNodes?.has(nodeId)) continue;

      const activeNeighbors: IntercoopNodeRef[] = [];
      for (const neighbor of state.neighbors) {
        if (neighbor.status !== IntercoopLinkStatus.ACTIVE) continue;
        if (!neighbor.apps.includes(params.app)) continue;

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

      if (activeNeighbors.length > 0) {
        edges.set(nodeId, activeNeighbors);
      }
    }

    return { edges, directLinksByNodeId };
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

  /**
   * Исключает направленное ребро `fromId -> peerId`, если сам узел `peerId` в своём
   * актуальном `LinkStateAnnouncement` сообщил, что ребро обратно к `fromId` находится в
   * `paused`/`degraded`/`suspended`/`closed` либо не поддерживает `app`, а также если
   * весь узел `peerId` поставил все свои рёбра на паузу или выход (FR20).
   */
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
      if (reverseEdge.status !== IntercoopLinkStatus.ACTIVE) return true;
      if (!reverseEdge.apps.includes(app)) return true;
      return false;
    }

    if (
      peerState.neighbors.length > 0 &&
      peerState.neighbors.every((item) => item.status !== IntercoopLinkStatus.ACTIVE)
    ) {
      return true;
    }
    return false;
  }

  /** Поуровневый BFS: собирает все кратчайшие простые пути длины `d_min <= maxHops`. */
  private bfsShortestPaths(
    startId: string,
    targetId: string,
    adjacency: Map<string, IntercoopNodeRef[]>,
    maxHops: number,
  ): string[][] {
    const dist = new Map<string, number>([[startId, 0]]);
    const parents = new Map<string, string[]>();

    let frontier: string[] = [startId];
    let depth = 0;
    let foundDepth: number | null = null;

    while (frontier.length > 0 && depth < maxHops && foundDepth === null) {
      const nextDepth = depth + 1;
      const nextFrontierSet = new Set<string>();

      for (const current of frontier) {
        const neighbors = adjacency.get(current);
        if (!neighbors) continue;

        for (const neighbor of neighbors) {
          const nextId = formatNodeId(neighbor.chain_id, neighbor.account);
          const knownDist = dist.get(nextId);

          if (knownDist === undefined) {
            dist.set(nextId, nextDepth);
            parents.set(nextId, [current]);
            nextFrontierSet.add(nextId);
            if (nextId === targetId) {
              foundDepth = nextDepth;
            }
          } else if (knownDist === nextDepth) {
            const list = parents.get(nextId);
            if (list && !list.includes(current)) {
              list.push(current);
            }
          }
        }
      }

      frontier = [...nextFrontierSet];
      depth = nextDepth;
    }

    if (foundDepth === null) return [];

    const results: string[][] = [];
    const stack: string[] = [targetId];

    const backtrack = (nodeId: string): void => {
      if (results.length >= MAX_SHORTEST_PATHS_COLLECTED) return;
      if (nodeId === startId) {
        results.push([...stack].reverse());
        return;
      }
      const preds = parents.get(nodeId) ?? [];
      for (const pred of preds) {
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
