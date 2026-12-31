import { Inject, Injectable, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { z } from 'zod';
import { NOTIFICATION_PORT, type INotificationPort } from '@coopenomics/innercoop';
import {
  assertNoPersonalData,
  canonicalJcs,
  edgeKeyOf,
  formatNodeId,
  INTERCOOP_HOOKS_DISPATCHER,
  INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
  INTERCOOP_HOOK_RESERVE_TIMEOUT_MS,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  normalizeChainId,
  normalizeCoopAccount,
  type FederationCommitInput,
  type FederationCommitResult,
  type FederationReleaseInput,
  type FederationReleaseResult,
  type FederationReserveInput,
  type FederationSendCommandInput,
  type FederationSendCommandResult,
  type FxQuote,
  type HoldEdgeAmount,
  type HoldSignature,
  type HoldTicket,
  type IIntercoopHooksDispatcher,
  type IntercoopNodeRef,
  type IntercoopRouteHookPayload,
  type IntercoopRouteHookResult,
  type MoneyAmount,
} from '@coopenomics/intercoop';
import {
  decimalStringSchema,
  eosioNameSchema,
  fxQuoteSchema,
  hex64Schema,
  holdSignatureSchema,
  holdTicketSchema,
  intercoopNodeRefSchema,
  moneyAmountSchema,
  routeCommandRequestSchema,
  routeCommandResponseSchema,
  routeCommitRequestSchema,
  routeCommitResponseSchema,
  routeCompensateRequestSchema,
  routeReleaseRequestSchema,
  routeReserveRequestSchema,
} from '@coopenomics/intercoop/schemas';
import { Workflows } from '@coopenomics/notifications';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { IntercoopHoldRole, IntercoopHoldStatus } from '~/domain/intercoop/enums/intercoop.enums';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_HOLD_REPOSITORY,
  type IntercoopHoldItem,
  type IntercoopHoldRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { parseStrictIntercoopPayload } from '~/infrastructure/intercoop/crypto/intercoop-chain.util';
import { IntercoopPeerSignatureVerifier } from '~/infrastructure/intercoop/crypto/intercoop-peer-signature.verifier';
import {
  buildCommandResponseSignatureMessage,
  buildHoldTicketSignatureMessage,
  signCommandResponse,
  signHoldTicket,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import {
  computeNetBalanceAbs,
  extractEdgeBalanceMeta,
  formatMinorUnitsToDecimal,
  parseDecimalToMinorUnits,
} from '~/infrastructure/intercoop/math/intercoop-clearing-math.util';
import {
  INTERCOOP_DOS_ABUSE_THRESHOLD,
  IntercoopRateLimitStore,
} from '~/infrastructure/intercoop/redis/intercoop-redis.stores';
import type { AuthenticatedIntercoopPeer } from '../guards/intercoop-auth.guard';
import { DiscoveryAttestationService } from './discovery-attestation.service';
import { DocumentBundleService } from './document-bundle.service';
import { GraphRouterService, type RankedRoute } from './graph-router.service';
import {
  IntercoopHoldMetricResult,
  IntercoopMetricsService,
  IntercoopVerifyFailureKind,
} from './intercoop-metrics.service';

export type RouteReserveRequest = z.infer<typeof routeReserveRequestSchema>;
export type RouteCommitRequest = z.infer<typeof routeCommitRequestSchema>;
export type RouteCommitResponse = z.infer<typeof routeCommitResponseSchema>;
export type RouteReleaseRequest = z.infer<typeof routeReleaseRequestSchema>;
export type RouteCompensateRequest = z.infer<typeof routeCompensateRequestSchema>;
export type RouteCommandRequest = z.infer<typeof routeCommandRequestSchema>;
export type RouteCommandResponse = z.infer<typeof routeCommandResponseSchema>;

/** Сетевой бюджет одного перехода синхронного каскада Фазы 1 (NFR2: < 3 с на 3 узла). */
export const INTERCOOP_HOP_RESERVE_TIMEOUT_MS = 700;

/** Запас безопасности перед истечением `HoldTicket` при запуске Фазы 2 (`Commit`, FR24). */
export const INTERCOOP_HOLD_SAFETY_MARGIN_SEC = 30;

const MAX_ROUTE_FALLBACK_ATTEMPTS = 8;
const EXPIRED_CLEANUP_BATCH_LIMIT = 100;
const COMMAND_SIGNATURE_FIELD = '_signature' as const;
const RESERVE_CASCADE_ROLLBACK_REASON = 'reserve_cascade_rollback' as const;

const FALLBACK_TRIGGER_CODES: ReadonlySet<IntercoopErrorCode> = new Set([
  IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE,
  IntercoopErrorCode.INTERCOOP_EDGE_LIMIT_EXCEEDED,
  IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
  IntercoopErrorCode.INTERCOOP_PEER_PAUSED,
  IntercoopErrorCode.INTERCOOP_PEER_SUSPENDED,
  IntercoopErrorCode.INTERCOOP_LINK_NOT_ACTIVE,
  IntercoopErrorCode.INTERCOOP_RATE_LIMIT_EXCEEDED,
  IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT,
  IntercoopErrorCode.INTERCOOP_HOOK_UNAVAILABLE,
  IntercoopErrorCode.INTERCOOP_TRANSIT_COMMIT_FAILED,
]);

const ROUTE_COMMAND_ALLOWED_LINK_STATUSES: ReadonlySet<IntercoopLinkStatus> = new Set([
  IntercoopLinkStatus.ACTIVE,
  IntercoopLinkStatus.DEGRADED,
  IntercoopLinkStatus.PAUSED,
  IntercoopLinkStatus.SUSPENDED,
]);

enum EdgeReserveDirection {
  OUTBOUND = 'outbound',
  INBOUND = 'inbound',
}

type HoldCompensationOutcome = 'compensated' | 'already' | 'released' | 'committed' | 'missing' | 'retry';

const COMPENSATION_TERMINAL_OUTCOMES: ReadonlyMap<IntercoopHoldStatus, HoldCompensationOutcome> = new Map([
  [IntercoopHoldStatus.COMPENSATED, 'already'],
  [IntercoopHoldStatus.RELEASED, 'released'],
  [IntercoopHoldStatus.COMMITTED, 'committed'],
]);

const COMPENSABLE_HOLD_STATUSES: ReadonlySet<IntercoopHoldStatus> = new Set([
  IntercoopHoldStatus.RESERVED,
  IntercoopHoldStatus.EXPIRED,
]);

/**
 * Сервис предметно-нейтрального двухфазного каскадного резерва (`Reserve → HoldTicket →
 * Commit / Release / Compensate`), маршрутизации адресных команд и DoS-защиты (FR20–FR25,
 * FR41, NFR2, NFR6, NFR10, NFR13).
 */
@Injectable()
export class TwoPhaseReserveService {
  /**
   * Очередь выполнения операций по ключу в пределах процесса узла: сериализует
   * конкурентные `Reserve`/`Commit`/`Release`/`Compensate` по одному `hold_id`,
   * проверку лимита `HoldTicket` по ребру и атомарный резерв ресурса владельца (FR22, NFR2).
   */
  private readonly keyLocks = new Map<string, Promise<void>>();

  constructor(
    @Inject(INTERCOOP_HOLD_REPOSITORY) private readonly holdRepo: IntercoopHoldRepository,
    @Inject(INTERCOOP_LINK_REPOSITORY) private readonly linkRepo: IntercoopLinkRepository,
    private readonly graphRouter: GraphRouterService,
    private readonly rateLimitStore: IntercoopRateLimitStore,
    private readonly httpClient: IntercoopHttpClient,
    private readonly signatureVerifier: IntercoopPeerSignatureVerifier,
    private readonly documentBundleService: DocumentBundleService,
    private readonly discoveryAttestation: DiscoveryAttestationService,
    private readonly logger: WinstonLoggerService,
    @Optional()
    @Inject(INTERCOOP_HOOKS_DISPATCHER)
    private readonly hooksDispatcher: IIntercoopHooksDispatcher | null = null,
    @Optional()
    @Inject(NOTIFICATION_PORT)
    private readonly notifications: INotificationPort | null = null,
    @Optional()
    @Inject(IntercoopMetricsService)
    private readonly metrics: IntercoopMetricsService | null = null,
  ) {
    this.logger.setContext(TwoPhaseReserveService.name);
  }

  private holdLockKey(holdId: string): string {
    return `hold:${holdId}`;
  }

  private edgeLockKey(edgeKey: string): string {
    return `edge:${edgeKey.toLowerCase()}`;
  }

  private resourceLockKey(app: string, resourceKey: string): string {
    return `resource:${app}:${resourceKey}`;
  }

  /** Выполняет операцию под ключевой очередью; ошибка предыдущей операции не блокирует следующую. */
  private async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.keyLocks.get(key);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous ? previous.then(() => gate, () => gate) : gate;
    this.keyLocks.set(key, tail);
    if (previous) await previous.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.keyLocks.get(key) === tail) {
        this.keyLocks.delete(key);
      }
    }
  }

  /** Захватывает блокировки нескольких рёбер в детерминированном порядке (без взаимоблокировок). */
  private async withEdgeLocks<T>(edgeKeys: readonly string[], fn: () => Promise<T>): Promise<T> {
    const unique = [...new Set(edgeKeys.map((key) => key.toLowerCase()))].sort();
    const run = (idx: number): Promise<T> => {
      if (idx >= unique.length) return fn();
      return this.withLock(this.edgeLockKey(unique[idx]), () => run(idx + 1));
    };
    return run(0);
  }

  // ── Исходящий порт FEDERATION_ROUTE_PORT ───────────────────────────────────

  /**
   * Фаза 1 (`Reserve`): выбирает оптимальный маршрут через `GraphRouterService`,
   * резервирует лимит открытого сальдо на каждом ребре и получает подписанный `HoldTicket`.
   * При отказе любого узла немедленно откатывает промежуточные резервы и пробует
   * следующий доступный маршрут графа (FR20–FR22, NFR2).
   */
  async reserve(input: FederationReserveInput, nowMs = Date.now()): Promise<HoldTicket> {
    const normalized = this.validateReserveInput(input);
    return this.withLock(this.holdLockKey(normalized.hold_id), async () => {
      const idempotent = await this.findIdempotentInitiatorHold(normalized, nowMs);
      if (idempotent) return idempotent;

      return this.executeReserveWithFallback(normalized, nowMs);
    });
  }

  /**
   * Фаза 2 (`Commit`): после локальной фиксации инициатора и автоподписи Заявления 1110
   * (`DocumentBundleService.countersignAsCoop`) проводит подтверждение по маршруту
   * (`onRoute('transitCommit')` → `onRoute('commit')`). При `INTERCOOP_HOLD_EXPIRED`
   * запускает компенсацию вперёд и уведомляет пайщика через `NOTIFICATION_PORT` (FR23, FR24, NFR6).
   */
  async commit(input: FederationCommitInput, nowMs = Date.now()): Promise<FederationCommitResult> {
    const normalized = this.validateCommitInput(input);
    return this.withLock(this.holdLockKey(normalized.hold_id), async () => {
      const hold = await this.requireHoldForRole(normalized.hold_id, normalized.app, IntercoopHoldRole.INITIATOR);
      const idempotent = this.resolveIdempotentCommit(hold);
      if (idempotent) return idempotent;

      if (hold.status === IntercoopHoldStatus.COMPENSATED) {
        throw this.holdExpiredError(hold.hold_id);
      }

      if (hold.status === IntercoopHoldStatus.EXPIRED) {
        const reason = 'HoldTicket expired before commit';
        await this.executeInitiatorCompensation(
          hold,
          IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED,
          reason,
          normalized.proof,
        );
        throw this.holdExpiredError(hold.hold_id);
      }

      if (this.isWithinSafetyMargin(hold, nowMs)) {
        const reason = 'HoldTicket expired or entered 30s safety margin before commit';
        await this.executeInitiatorCompensation(
          hold,
          IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED,
          reason,
          normalized.proof,
        );
        throw this.holdExpiredError(hold.hold_id);
      }

      return this.cascadeInitiatorCommit(hold, normalized);
    });
  }

  /** Досрочно освобождает резерв до фиксации и снимает блокировки вдоль маршрута (FR24). */
  async release(input: FederationReleaseInput): Promise<FederationReleaseResult> {
    assertNoPersonalData(input, 'federation.route.release');
    this.assertNonEmptyHoldId(input.hold_id);
    this.assertValidAppName(input.app);
    if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > 512)) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Invalid release reason', {
        retryable: false,
      });
    }

    return this.withLock(this.holdLockKey(input.hold_id), async () => {
      const hold = await this.holdRepo.findById(input.hold_id);
      if (!hold) return { hold_id: input.hold_id, released: true };
      if (hold.app !== input.app) {
        throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Hold app mismatch', {
          retryable: false,
        });
      }
      if (hold.status === IntercoopHoldStatus.COMMITTED) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_HOLD_ALREADY_FINALIZED,
          `Hold ${hold.hold_id} is already committed`,
          { retryable: false },
        );
      }
      if (hold.status !== IntercoopHoldStatus.RESERVED) {
        return { hold_id: hold.hold_id, released: true };
      }

      const transitioned = await this.holdRepo.transitionStatus(
        hold.hold_id,
        IntercoopHoldStatus.RESERVED,
        IntercoopHoldStatus.RELEASED,
      );
      if (transitioned) {
        this.metrics?.recordHoldOutcome(
          hold.edge_key ?? 'unknown',
          IntercoopHoldMetricResult.RELEASED,
        );
        await this.forwardReleaseDownstream(hold, input.reason);
      }
      return { hold_id: hold.hold_id, released: true };
    });
  }

  /**
   * Отправляет адресную предметную команду целевому кооперативу по оптимальному маршруту
   * графа и проверяет криптографическую подпись целевого узла на ответе (FR25).
   */
  async sendCommand(input: FederationSendCommandInput): Promise<FederationSendCommandResult> {
    const normalized = this.validateSendCommandInput(input);
    const route = await this.graphRouter.selectBestRoute({
      target: normalized.target,
      app: normalized.app,
    });
    const nextNode = route.route_nodes[1];
    const outLink = await this.requireRouteForwardLink(nextNode, normalized.app, false);
    const requestBody: RouteCommandRequest = {
      command_id: normalized.command_id,
      app: normalized.app,
      command_type: normalized.command_type,
      sender: this.localNodeRef(),
      target: normalized.target,
      route_nodes: route.route_nodes,
      route_length: route.route_length,
      hop_index: 1,
      payload: normalized.payload,
    };

    const rawResponse = await this.httpClient.requestJson<unknown>({
      baseUrl: outLink.endpoint_url as string,
      path: '/intercoop/route/command',
      method: 'POST',
      body: requestBody,
      signed: true,
    });
    const response = parseStrictIntercoopPayload(
      routeCommandResponseSchema,
      rawResponse,
      'POST /intercoop/route/command response',
    );
    if (response.command_id !== normalized.command_id) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Command response id ${response.command_id} does not match request ${normalized.command_id}`,
        { retryable: false },
      );
    }
    await this.verifySignedCommandResponse(response, normalized.app, normalized.target, route.route_length === 1);

    return {
      command_id: response.command_id,
      accepted: response.accepted,
      route_nodes: route.route_nodes,
      route_length: route.route_length,
      ...(response.response ? { response: response.response } : {}),
    };
  }

  // ── Входящие HTTP-эндпоинты POST /intercoop/route/* ────────────────────────

  /** Обрабатывает входящий `POST /intercoop/route/reserve` (транзит или владелец ресурса). */
  async handleIncomingReserve(
    peer: AuthenticatedIntercoopPeer,
    rawBody: unknown,
    nowMs = Date.now(),
  ): Promise<HoldTicket> {
    const req = parseStrictIntercoopPayload(routeReserveRequestSchema, rawBody, 'POST /intercoop/route/reserve');
    this.validateRoutePosition(req.route_nodes, req.route_length, req.hop_index, peer);
    this.assertReserveEnvelopeConsistency(req);

    const inLink = await this.requireActivePeerLink(peer.edge_key, req.app);
    await this.enforceReserveRateLimit(inLink, peer.edge_key, nowMs);

    return this.withLock(this.holdLockKey(req.hold_id), async () => {
      const idempotent = await this.findIdempotentIncomingHold(req, peer, nowMs);
      if (idempotent) return idempotent;

      if (req.hop_index === req.route_nodes.length - 1) {
        return this.handleTargetReserve(peer, req, inLink, nowMs);
      }
      return this.handleTransitReserve(peer, req, inLink, nowMs);
    });
  }

  /** Обрабатывает входящий `POST /intercoop/route/commit` (транзит или владелец ресурса). */
  async handleIncomingCommit(
    peer: AuthenticatedIntercoopPeer,
    rawBody: unknown,
    nowMs = Date.now(),
  ): Promise<RouteCommitResponse> {
    const req = parseStrictIntercoopPayload(routeCommitRequestSchema, rawBody, 'POST /intercoop/route/commit');
    this.validateRoutePosition(req.route_nodes, req.route_length, req.hop_index, peer);

    return this.withLock(this.holdLockKey(req.hold_id), async () => {
      const hold = await this.requireIncomingHold(req.hold_id, req.app, peer);
      this.assertCommitRequestMatchesHold(hold, req, peer);
      if (hold.status === IntercoopHoldStatus.COMMITTED) {
        return {
          hold_id: hold.hold_id,
          committed: true,
          ...(hold.proof_json ? { proof: hold.proof_json } : {}),
        };
      }
      if (hold.status === IntercoopHoldStatus.RELEASED) {
        throw new IntercoopError(IntercoopErrorCode.INTERCOOP_HOLD_ALREADY_FINALIZED, 'Hold already released', {
          retryable: false,
        });
      }
      if (hold.status !== IntercoopHoldStatus.RESERVED || nowMs >= hold.expires_at.getTime()) {
        await this.expireHoldIfNeeded(hold);
        throw this.holdExpiredError(hold.hold_id);
      }

      if (req.hop_index === req.route_nodes.length - 1) {
        return this.handleTargetCommit(hold, req);
      }
      return this.handleTransitCommit(hold, req);
    });
  }

  /** Обрабатывает входящий `POST /intercoop/route/release` (идемпотентно по `hold_id`). */
  async handleIncomingRelease(
    peer: AuthenticatedIntercoopPeer,
    rawBody: unknown,
  ): Promise<RouteCommitResponse> {
    const req = parseStrictIntercoopPayload(routeReleaseRequestSchema, rawBody, 'POST /intercoop/route/release');
    return this.withLock(this.holdLockKey(req.hold_id), async () => {
      const hold = await this.holdRepo.findById(req.hold_id);
      if (!hold) return { hold_id: req.hold_id, committed: false };
      this.assertIncomingHoldAccess(hold, req.app, peer);

      if (hold.status === IntercoopHoldStatus.COMMITTED) {
        throw new IntercoopError(IntercoopErrorCode.INTERCOOP_HOLD_ALREADY_FINALIZED, 'Hold already committed', {
          retryable: false,
        });
      }
      if (hold.status !== IntercoopHoldStatus.RESERVED) {
        return { hold_id: hold.hold_id, committed: false };
      }

      const released = await this.holdRepo.transitionStatus(
        hold.hold_id,
        IntercoopHoldStatus.RESERVED,
        IntercoopHoldStatus.RELEASED,
      );
      if (released) {
        await this.releaseHoldResources(hold, req.reason);
        if (req.reason === RESERVE_CASCADE_ROLLBACK_REASON) {
          // Стираем временный откат Фазы 1, чтобы инициатор мог повторить тот же hold_id
          // по альтернативному маршруту графа (FR20) без конфликта PK.
          await this.holdRepo.deleteById(hold.hold_id, IntercoopHoldStatus.RELEASED);
        }
      }
      return { hold_id: hold.hold_id, committed: false };
    });
  }

  /** Обрабатывает входящий `POST /intercoop/route/compensate` (компенсация вперёд, идемпотентно). */
  async handleIncomingCompensate(
    peer: AuthenticatedIntercoopPeer,
    rawBody: unknown,
  ): Promise<RouteCommitResponse> {
    const req = parseStrictIntercoopPayload(
      routeCompensateRequestSchema,
      rawBody,
      'POST /intercoop/route/compensate',
    );
    return this.withLock(this.holdLockKey(req.hold_id), async () => {
      const hold = await this.holdRepo.findById(req.hold_id);
      if (!hold) return { hold_id: req.hold_id, committed: false };
      this.assertIncomingHoldAccess(hold, req.app, peer);

      const outcome = await this.transitionHoldToCompensated(hold);
      if (outcome === 'committed') {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_HOLD_ALREADY_FINALIZED,
          `Hold ${hold.hold_id} is already committed and cannot be compensated`,
          { retryable: false },
        );
      }
      if (outcome === 'compensated') {
        await this.dispatchCompensateHookSafe(hold.app, hold.hold_id, req.reason_code, req.message);
        await this.forwardCompensateDownstream(hold, req.reason_code, req.message);
      } else if (outcome === 'retry') {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE,
          `Hold ${hold.hold_id} changed state concurrently during compensation`,
          { retryable: true, params: { hold_id: hold.hold_id } },
        );
      }
      return { hold_id: hold.hold_id, committed: false };
    });
  }

  /** Обрабатывает входящую адресную команду `POST /intercoop/route/command` (транзит или цель). */
  async handleIncomingCommand(
    peer: AuthenticatedIntercoopPeer,
    rawBody: unknown,
  ): Promise<RouteCommandResponse> {
    const req = parseStrictIntercoopPayload(routeCommandRequestSchema, rawBody, 'POST /intercoop/route/command');
    this.validateRoutePosition(req.route_nodes, req.route_length, req.hop_index, peer);
    this.assertCommandEnvelopeConsistency(req);
    await this.requireCommandPeerLink(peer.edge_key, req.app);

    if (req.hop_index === req.route_nodes.length - 1) {
      return this.handleTargetCommand(req);
    }
    return this.handleTransitCommand(req);
  }

  // ── Фоновый cron очистки просроченных HoldTicket каждые 30 секунд ──────────

  @Cron(CronExpression.EVERY_30_SECONDS)
  async runExpiredHoldsCleanupCron(): Promise<number> {
    if (!config.intercoop.enabled) return 0;
    return this.cleanupExpiredHolds();
  }

  /** Очищает просроченные `reserved`-записи `intercoop_holds` и вызывает `onRoute('release')`. */
  async cleanupExpiredHolds(now = new Date()): Promise<number> {
    const expiredHolds = await this.holdRepo.findExpired(now, EXPIRED_CLEANUP_BATCH_LIMIT);
    let cleaned = 0;
    for (const hold of expiredHolds) {
      const transitioned = await this.withLock(this.holdLockKey(hold.hold_id), async () => {
        const ok = await this.holdRepo.transitionStatus(
          hold.hold_id,
          IntercoopHoldStatus.RESERVED,
          IntercoopHoldStatus.EXPIRED,
        );
        if (ok) {
          this.metrics?.recordHoldOutcome(
            hold.edge_key ?? 'unknown',
            IntercoopHoldMetricResult.EXPIRED,
            IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED,
          );
          await this.releaseHoldResources(hold, 'ttl_expired');
        }
        return ok;
      });
      if (transitioned) cleaned += 1;
    }
    return cleaned;
  }

  // ── Фаза 1: инициатор, транзит, цель и автоперебор маршрутов ───────────────

  private async executeReserveWithFallback(
    input: FederationReserveInput,
    nowMs: number,
  ): Promise<HoldTicket> {
    const excludedEdges = new Set<string>();
    let lastError: IntercoopError | null = null;

    for (let attempt = 0; attempt < MAX_ROUTE_FALLBACK_ATTEMPTS; attempt += 1) {
      const routes = await this.graphRouter.findRoutes({
        target: input.target,
        app: input.app,
        amount: input.amount,
        excludedEdges,
        nowMs,
      });
      if (routes.length === 0) break;

      const route = routes[0];
      try {
        return await this.executeInitiatorReserveAttempt(input, route, nowMs);
      } catch (error: unknown) {
        lastError = this.handleFallbackAttemptError(error, route, excludedEdges);
        if (!lastError) break;
      }
    }

    if (lastError) throw lastError;
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_NO_ACTIVE_ROUTE,
      `No active route to ${input.target.chain_id}:${input.target.account} for app "${input.app}"`,
      { httpStatus: 503, retryable: true, params: { target: input.target, app: input.app } },
    );
  }

  private handleFallbackAttemptError(
    error: unknown,
    route: RankedRoute,
    excludedEdges: Set<string>,
  ): IntercoopError | null {
    if (!(error instanceof IntercoopError) || !FALLBACK_TRIGGER_CODES.has(error.code)) {
      throw error;
    }
    const failedEdge =
      typeof error.params?.failed_edge === 'string' ? error.params.failed_edge : route.first_edge_key;
    const beforeSize = excludedEdges.size;
    excludedEdges.add(failedEdge);
    if (excludedEdges.size === beforeSize) {
      excludedEdges.add(route.first_edge_key);
    }
    if (excludedEdges.size === beforeSize) {
      throw error;
    }
    return error;
  }

  private async executeInitiatorReserveAttempt(
    input: FederationReserveInput,
    route: RankedRoute,
    nowMs: number,
  ): Promise<HoldTicket> {
    const nextNode = route.route_nodes[1];
    const outEdgeKey = edgeKeyOf(nextNode.chain_id, nextNode.account);
    const outLink = await this.requireRouteForwardLink(nextNode, input.app, true);

    await this.withLock(this.edgeLockKey(outEdgeKey), async () => {
      await this.assertEdgeCapacityAvailable(outLink, outEdgeKey, input.amount, EdgeReserveDirection.OUTBOUND, nowMs);
      const provisionalExpiresAt = new Date(nowMs + config.intercoop.hold_ttl_sec * 1000);
      const amountsByEdge = this.buildAmountsByEdge(route.route_nodes, input.amount);
      await this.holdRepo.create({
        hold_id: input.hold_id,
        role: IntercoopHoldRole.INITIATOR,
        status: IntercoopHoldStatus.RESERVED,
        app: input.app,
        edge_key: outEdgeKey,
        resource_key: input.resource_key,
        qty: input.qty,
        route_nodes: route.route_nodes,
        route_length: route.route_length,
        amounts_by_edge: amountsByEdge,
        fx_quotes: [],
        ticket_json: null,
        proof_json: null,
        expires_at: provisionalExpiresAt,
      });
    });

    return this.forwardAndFinalizeInitiatorReserve({
      input,
      route,
      outLink,
      nowMs,
    });
  }

  private async forwardAndFinalizeInitiatorReserve(params: {
    input: FederationReserveInput;
    route: RankedRoute;
    outLink: IntercoopLinkDomainEntity;
    nowMs: number;
  }): Promise<HoldTicket> {
    const { input, route, outLink, nowMs } = params;
    const fxQuotes = this.extractOptionalFxQuotes(input.metadata);
    const requestBody: RouteReserveRequest = {
      hold_id: input.hold_id,
      app: input.app,
      initiator: route.route_nodes[0],
      target: input.target,
      route_nodes: route.route_nodes,
      route_length: route.route_length,
      hop_index: 1,
      resource_key: input.resource_key,
      qty: input.qty,
      amount: input.amount,
      ...(fxQuotes ? { fx_quotes: fxQuotes } : {}),
      ...(input.metadata ? { metadata: input.metadata } : {}),
    };

    try {
      const rawTicket = await this.httpClient.requestJson<unknown>({
        baseUrl: outLink.endpoint_url as string,
        path: '/intercoop/route/reserve',
        method: 'POST',
        body: requestBody,
        signed: true,
        timeoutMs: route.route_length * INTERCOOP_HOP_RESERVE_TIMEOUT_MS,
      });
      const verified = await this.verifyReturnedHoldTicket(rawTicket, requestBody, 0, nowMs);
      const signedTicket = await this.appendLocalTicketSignature(verified, nowMs);
      await this.holdRepo.updateHoldDetails(input.hold_id, {
        ticket_json: signedTicket,
        amounts_by_edge: signedTicket.amounts_by_edge,
        fx_quotes: signedTicket.fx_quotes,
        expires_at: new Date(signedTicket.expires_at),
      });
      this.metrics?.recordHoldOutcome(
        outLink.peer_account ?? outLink.edge_key ?? 'unknown',
        IntercoopHoldMetricResult.RESERVED,
      );
      return signedTicket;
    } catch (error: unknown) {
      const code = error instanceof IntercoopError ? error.code : undefined;
      this.metrics?.recordHoldOutcome(
        outLink.peer_account ?? outLink.edge_key ?? 'unknown',
        IntercoopHoldMetricResult.REJECTED,
        code,
      );
      await this.rollbackLocalAndDownstreamReserve(input.hold_id, input.app, outLink, error);
      throw error;
    }
  }

  private async handleTargetReserve(
    peer: AuthenticatedIntercoopPeer,
    req: RouteReserveRequest,
    inLink: IntercoopLinkDomainEntity,
    nowMs: number,
  ): Promise<HoldTicket> {
    const expiresAt = new Date(nowMs + config.intercoop.hold_ttl_sec * 1000);
    const amountsByEdge = this.buildAmountsByEdge(req.route_nodes, req.amount);
    return this.withLock(this.resourceLockKey(req.app, req.resource_key), async () => {
      await this.createProvisionalTargetHold(peer, req, inLink, amountsByEdge, expiresAt, nowMs);
      return this.runTargetReserveHook(req, amountsByEdge, expiresAt, nowMs);
    });
  }

  /**
   * Занимает слот лимита ребра и создаёт провизиональную запись цели до вызова хука:
   * конкурентные Reserve по одному ребру сериализуются, а `onRoute('reserve')` по одному
   * `resource_key` — внешним `resourceLockKey` (FR22, NFR2).
   */
  private async createProvisionalTargetHold(
    peer: AuthenticatedIntercoopPeer,
    req: RouteReserveRequest,
    inLink: IntercoopLinkDomainEntity,
    amountsByEdge: HoldEdgeAmount[],
    expiresAt: Date,
    nowMs: number,
  ): Promise<void> {
    await this.withLock(this.edgeLockKey(inLink.edge_key ?? peer.edge_key), async () => {
      await this.enforceMaxActiveHoldsLimit(inLink, peer.edge_key, nowMs);
      await this.assertEdgeCapacityAvailable(
        inLink,
        peer.edge_key,
        req.amount,
        EdgeReserveDirection.INBOUND,
        nowMs,
      );
      await this.holdRepo.create({
        hold_id: req.hold_id,
        role: IntercoopHoldRole.TARGET,
        status: IntercoopHoldStatus.RESERVED,
        app: req.app,
        edge_key: peer.edge_key,
        resource_key: req.resource_key,
        qty: req.qty,
        route_nodes: req.route_nodes,
        route_length: req.route_length,
        amounts_by_edge: amountsByEdge,
        fx_quotes: req.fx_quotes ?? [],
        ticket_json: null,
        proof_json: null,
        expires_at: expiresAt,
      });
    });
  }

  private async runTargetReserveHook(
    req: RouteReserveRequest,
    amountsByEdge: HoldEdgeAmount[],
    expiresAt: Date,
    nowMs: number,
  ): Promise<HoldTicket> {
    let hookSucceeded = false;
    const onLateReserveResolve = (res: IntercoopRouteHookResult): void => {
      if (res.ok) {
        void this.dispatchReleaseHookSafe(req.app, req.hold_id, 'late_reserve_timeout_rollback');
      }
    };
    try {
      const hookResult = await this.invokeRouteHook(
        req.app,
        this.buildTargetReserveHookPayload(req, expiresAt),
        INTERCOOP_HOOK_RESERVE_TIMEOUT_MS,
        onLateReserveResolve,
      );
      if (!hookResult.ok) {
        throw new IntercoopError(
          hookResult.code ?? IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE,
          hookResult.message ?? 'Resource unavailable for two-phase reserve',
          { retryable: false, params: { hold_id: req.hold_id, resource_key: req.resource_key } },
        );
      }
      hookSucceeded = true;
      return await this.finalizeTargetHold(req, amountsByEdge, expiresAt, nowMs);
    } catch (error: unknown) {
      await this.holdRepo.deleteById(req.hold_id);
      if (hookSucceeded || this.isAmbiguousReserveFailure(error)) {
        const reason = hookSucceeded ? 'target_hold_finalize_failed' : 'reserve_hook_timeout_rollback';
        await this.dispatchReleaseHookSafe(req.app, req.hold_id, reason);
      }
      throw error;
    }
  }

  private isAmbiguousReserveFailure(error: unknown): boolean {
    return error instanceof IntercoopError && error.code === IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT;
  }

  private buildTargetReserveHookPayload(
    req: RouteReserveRequest,
    expiresAt: Date,
  ): IntercoopRouteHookPayload {
    return {
      kind: 'reserve',
      hold_id: req.hold_id,
      app: req.app,
      initiator: req.initiator,
      route_nodes: req.route_nodes,
      route_length: req.route_length,
      resource_key: req.resource_key,
      qty: req.qty,
      amount: req.amount,
      expires_at: expiresAt.toISOString(),
      ...(req.metadata ? { metadata: req.metadata } : {}),
    };
  }

  private async finalizeTargetHold(
    req: RouteReserveRequest,
    amountsByEdge: HoldEdgeAmount[],
    expiresAt: Date,
    nowMs: number,
  ): Promise<HoldTicket> {
    const ticketBase: Omit<HoldTicket, 'signatures'> = {
      hold_id: req.hold_id,
      app: req.app,
      route_nodes: req.route_nodes,
      route_length: req.route_length,
      resource_key: req.resource_key,
      qty: req.qty,
      amounts_by_edge: amountsByEdge,
      fx_quotes: req.fx_quotes ?? [],
      expires_at: expiresAt.toISOString(),
    };
    const selfSignature = await this.signTicketLocally(ticketBase, nowMs);
    const ticket: HoldTicket = { ...ticketBase, signatures: [selfSignature] };

    const updated = await this.holdRepo.updateHoldDetails(req.hold_id, {
      ticket_json: ticket,
      amounts_by_edge: amountsByEdge,
      fx_quotes: ticket.fx_quotes,
      expires_at: expiresAt,
    });
    if (!updated) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_HOLD_NOT_FOUND,
        `Target hold ${req.hold_id} disappeared before ticket finalization`,
        { retryable: true, params: { hold_id: req.hold_id } },
      );
    }
    return ticket;
  }

  private async handleTransitReserve(
    peer: AuthenticatedIntercoopPeer,
    req: RouteReserveRequest,
    inLink: IntercoopLinkDomainEntity,
    nowMs: number,
  ): Promise<HoldTicket> {
    const nextNode = req.route_nodes[req.hop_index + 1];
    const outEdgeKey = edgeKeyOf(nextNode.chain_id, nextNode.account);
    const outLink = await this.requireRouteForwardLink(nextNode, req.app, true);

    await this.withEdgeLocks([peer.edge_key, outEdgeKey], async () => {
      await this.enforceMaxActiveHoldsLimit(inLink, peer.edge_key, nowMs);
      await this.assertEdgeCapacityAvailable(inLink, peer.edge_key, req.amount, EdgeReserveDirection.INBOUND, nowMs);
      await this.assertEdgeCapacityAvailable(outLink, outEdgeKey, req.amount, EdgeReserveDirection.OUTBOUND, nowMs);

      const provisionalExpiresAt = new Date(nowMs + config.intercoop.hold_ttl_sec * 1000);
      const amountsByEdge = this.buildAmountsByEdge(req.route_nodes, req.amount);
      await this.holdRepo.create({
        hold_id: req.hold_id,
        role: IntercoopHoldRole.TRANSIT,
        status: IntercoopHoldStatus.RESERVED,
        app: req.app,
        edge_key: peer.edge_key,
        resource_key: req.resource_key,
        qty: req.qty,
        route_nodes: req.route_nodes,
        route_length: req.route_length,
        amounts_by_edge: amountsByEdge,
        fx_quotes: req.fx_quotes ?? [],
        ticket_json: null,
        proof_json: null,
        expires_at: provisionalExpiresAt,
      });
    });

    return this.forwardAndFinalizeTransitReserve({ req, outLink, nowMs });
  }

  private async forwardAndFinalizeTransitReserve(params: {
    req: RouteReserveRequest;
    outLink: IntercoopLinkDomainEntity;
    nowMs: number;
  }): Promise<HoldTicket> {
    const { req, outLink, nowMs } = params;
    const nextRequest: RouteReserveRequest = { ...req, hop_index: req.hop_index + 1 };
    const remainingHops = req.route_length - req.hop_index;

    try {
      const rawTicket = await this.httpClient.requestJson<unknown>({
        baseUrl: outLink.endpoint_url as string,
        path: '/intercoop/route/reserve',
        method: 'POST',
        body: nextRequest,
        signed: true,
        timeoutMs: remainingHops * INTERCOOP_HOP_RESERVE_TIMEOUT_MS,
      });
      const verified = await this.verifyReturnedHoldTicket(rawTicket, req, req.hop_index, nowMs);
      const signedTicket = await this.appendLocalTicketSignature(verified, nowMs);
      await this.holdRepo.updateHoldDetails(req.hold_id, {
        ticket_json: signedTicket,
        amounts_by_edge: signedTicket.amounts_by_edge,
        fx_quotes: signedTicket.fx_quotes,
        expires_at: new Date(signedTicket.expires_at),
      });
      return signedTicket;
    } catch (error: unknown) {
      await this.rollbackLocalAndDownstreamReserve(req.hold_id, req.app, outLink, error);
      throw this.attachTransitFailedEdge(error, outLink);
    }
  }

  private attachTransitFailedEdge(error: unknown, outLink: IntercoopLinkDomainEntity): unknown {
    if (
      !(error instanceof IntercoopError) ||
      !FALLBACK_TRIGGER_CODES.has(error.code) ||
      error.code === IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE ||
      typeof error.params?.failed_edge === 'string'
    ) {
      return error;
    }
    const failedEdge = this.formatDirectionalEdge(outLink, EdgeReserveDirection.OUTBOUND) ?? outLink.edge_key;
    if (!failedEdge) return error;
    return new IntercoopError(error.code, error.message, {
      httpStatus: error.httpStatus,
      retryable: error.retryable,
      params: { ...(error.params ?? {}), failed_edge: failedEdge },
    });
  }

  private async rollbackLocalAndDownstreamReserve(
    holdId: string,
    app: string,
    outLink: IntercoopLinkDomainEntity,
    _error: unknown,
  ): Promise<void> {
    await this.holdRepo.deleteById(holdId);
    if (!outLink.endpoint_url) return;

    // Снимаем возможный частичный резерв у соседа при любом отказе Фазы 1 (FR21, FR22):
    // release идемпотентен и для ещё не созданного резерва ничего не меняет.
    await this.sendBestEffortRelease(outLink.endpoint_url, holdId, app, RESERVE_CASCADE_ROLLBACK_REASON);
  }

  // ── Фаза 2: Commit, Statement 1110 countersign и компенсация вперёд ────────

  private async cascadeInitiatorCommit(
    hold: IntercoopHoldItem,
    input: FederationCommitInput,
  ): Promise<FederationCommitResult> {
    const { commitProof, documentHash } = await this.prepareInitiatorCommitDocument(hold, input);
    const nextNode = hold.route_nodes[1];
    const outLink = await this.requireRouteForwardLink(nextNode, hold.app, false);
    const commitRequest: RouteCommitRequest = {
      hold_id: hold.hold_id,
      app: hold.app,
      route_nodes: hold.route_nodes,
      route_length: hold.route_length,
      hop_index: 1,
      proof: commitProof,
      ...(documentHash ? { document_hash: documentHash } : {}),
    };

    try {
      const rawResponse = await this.httpClient.requestJson<unknown>({
        baseUrl: outLink.endpoint_url as string,
        path: '/intercoop/route/commit',
        method: 'POST',
        body: commitRequest,
        signed: true,
        timeoutMs: hold.route_length * INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
      });
      const response = parseStrictIntercoopPayload(
        routeCommitResponseSchema,
        rawResponse,
        'POST /intercoop/route/commit response',
      );
      this.assertCommitResponseAccepted(hold.hold_id, response);
      await this.holdRepo.transitionStatus(hold.hold_id, IntercoopHoldStatus.RESERVED, IntercoopHoldStatus.COMMITTED, {
        proof_json: response.proof ?? null,
      });
      this.metrics?.recordHoldOutcome(
        hold.edge_key ?? 'unknown',
        IntercoopHoldMetricResult.COMMITTED,
      );
      return {
        hold_id: hold.hold_id,
        committed: true,
        route_nodes: hold.route_nodes,
        route_length: hold.route_length,
        ...(response.proof ? { target_result: response.proof } : {}),
      };
    } catch (error: unknown) {
      if (error instanceof IntercoopError && error.code === IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED) {
        await this.executeInitiatorCompensation(hold, error.code, error.message, input.proof);
      }
      throw error;
    }
  }

  private async prepareInitiatorCommitDocument(
    hold: IntercoopHoldItem,
    input: FederationCommitInput,
  ): Promise<{ commitProof: Record<string, unknown>; documentHash?: string }> {
    const commitProof: Record<string, unknown> = { ...input.proof };
    if (!input.document_hash) {
      return { commitProof };
    }
    const cachedStatement = this.extractCachedStatement1110(hold.proof_json, input.document_hash);
    if (cachedStatement) {
      commitProof.statement_1110 = cachedStatement;
      return { commitProof, documentHash: input.document_hash };
    }

    // FR29 / FR34: автоподпись Заявления 1110 ключом кооператива до отправки Commit по маршруту.
    const countersigned = await this.documentBundleService.countersignAsCoop(input.document_hash, {
      meta: {
        hold_id: hold.hold_id,
        app: hold.app,
        document_type: 'statement_1110',
      },
    });
    const statement1110 = {
      doc_hash: countersigned.doc_hash,
      signer: countersigned.signer,
      public_key: countersigned.public_key,
      signed_at: countersigned.signed_at,
      signed_hash: countersigned.signed_hash,
    };
    commitProof.statement_1110 = statement1110;
    await this.holdRepo.updateHoldDetails(hold.hold_id, {
      proof_json: { ...(hold.proof_json ?? {}), statement_1110: statement1110 },
    });
    return { commitProof, documentHash: countersigned.doc_hash };
  }

  private extractCachedStatement1110(
    proofJson: Record<string, unknown> | null,
    expectedDocHash: string,
  ): Record<string, unknown> | null {
    const raw = proofJson?.statement_1110;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const candidate = raw as Record<string, unknown>;
    if (
      typeof candidate.doc_hash !== 'string' ||
      candidate.doc_hash.toLowerCase() !== expectedDocHash.toLowerCase()
    ) {
      return null;
    }
    return candidate;
  }

  private assertCommitResponseAccepted(expectedHoldId: string, response: RouteCommitResponse): void {
    if (response.hold_id !== expectedHoldId) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Commit response hold_id ${response.hold_id} does not match ${expectedHoldId}`,
        { retryable: false },
      );
    }
    if (!response.committed) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_TRANSIT_COMMIT_FAILED,
        `Downstream peer did not confirm commit for hold ${expectedHoldId}`,
        { retryable: false, params: { hold_id: expectedHoldId } },
      );
    }
  }

  private async handleTargetCommit(
    hold: IntercoopHoldItem,
    req: RouteCommitRequest,
  ): Promise<RouteCommitResponse> {
    const amount = this.resolveHopMoneyAmount(hold, req.hop_index - 1);
    const hookResult = await this.invokeRouteHook(
      req.app,
      {
        kind: 'commit',
        hold_id: req.hold_id,
        app: req.app,
        route_nodes: req.route_nodes,
        route_length: req.route_length,
        initiator: req.route_nodes[0],
        amount,
        proof: req.proof,
        ...(req.document_hash ? { document_hash: req.document_hash } : {}),
      },
      INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
    );

    if (!hookResult.ok) {
      throw new IntercoopError(
        hookResult.code ?? IntercoopErrorCode.INTERCOOP_TRANSIT_COMMIT_FAILED,
        hookResult.message ?? 'Target app rejected commit',
        { retryable: false, params: { hold_id: req.hold_id } },
      );
    }

    const resultProof = hookResult.data ?? null;
    if (resultProof) assertNoPersonalData(resultProof, 'onRoute(commit).data');
    await this.holdRepo.transitionStatus(hold.hold_id, IntercoopHoldStatus.RESERVED, IntercoopHoldStatus.COMMITTED, {
      proof_json: resultProof,
    });
    return {
      hold_id: hold.hold_id,
      committed: true,
      ...(resultProof ? { proof: resultProof } : {}),
    };
  }

  private async handleTransitCommit(
    hold: IntercoopHoldItem,
    req: RouteCommitRequest,
  ): Promise<RouteCommitResponse> {
    const fromPeer = req.route_nodes[req.hop_index - 1];
    const toPeer = req.route_nodes[req.hop_index + 1];
    const amount = this.resolveHopMoneyAmount(hold, req.hop_index);
    const transitResult = await this.invokeRouteHook(
      req.app,
      {
        kind: 'transitCommit',
        hold_id: req.hold_id,
        app: req.app,
        route_nodes: req.route_nodes,
        route_length: req.route_length,
        from_peer: fromPeer,
        to_peer: toPeer,
        amount,
        proof: req.proof,
        ...(req.document_hash ? { document_hash: req.document_hash } : {}),
      },
      INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
    );

    if (!transitResult.ok) {
      throw new IntercoopError(
        transitResult.code ?? IntercoopErrorCode.INTERCOOP_TRANSIT_COMMIT_FAILED,
        transitResult.message ?? 'Transit app rejected transitCommit',
        { retryable: false, params: { hold_id: req.hold_id } },
      );
    }

    return this.forwardTransitCommitDownstream(hold, req, toPeer, transitResult);
  }

  private async forwardTransitCommitDownstream(
    hold: IntercoopHoldItem,
    req: RouteCommitRequest,
    toPeer: IntercoopNodeRef,
    transitResult: IntercoopRouteHookResult,
  ): Promise<RouteCommitResponse> {
    if (transitResult.data) assertNoPersonalData(transitResult.data, 'onRoute(transitCommit).data');
    const outLink = await this.requireRouteForwardLink(toPeer, req.app, false);
    const nextProof = this.buildTransitNextProof(req, transitResult.data);
    const nextDocHash = this.resolveForwardedDocumentHash(req.document_hash, transitResult.data);
    const remainingHops = req.route_length - req.hop_index;

    try {
      const rawResponse = await this.httpClient.requestJson<unknown>({
        baseUrl: outLink.endpoint_url as string,
        path: '/intercoop/route/commit',
        method: 'POST',
        body: {
          hold_id: req.hold_id,
          app: req.app,
          route_nodes: req.route_nodes,
          route_length: req.route_length,
          hop_index: req.hop_index + 1,
          proof: nextProof,
          ...(nextDocHash ? { document_hash: nextDocHash } : {}),
        } satisfies RouteCommitRequest,
        signed: true,
        timeoutMs: remainingHops * INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
      });
      const response = parseStrictIntercoopPayload(
        routeCommitResponseSchema,
        rawResponse,
        'POST /intercoop/route/commit transit response',
      );
      this.assertCommitResponseAccepted(req.hold_id, response);
      const mergedProof = response.proof ?? transitResult.data ?? null;
      await this.holdRepo.transitionStatus(hold.hold_id, IntercoopHoldStatus.RESERVED, IntercoopHoldStatus.COMMITTED, {
        proof_json: mergedProof,
      });
      return {
        hold_id: hold.hold_id,
        committed: true,
        ...(mergedProof ? { proof: mergedProof } : {}),
      };
    } catch (error: unknown) {
      await this.compensateTransitCommitIfExpired(hold, error);
      throw error;
    }
  }

  private buildTransitNextProof(
    req: RouteCommitRequest,
    transitData: Record<string, unknown> | undefined,
  ): Record<string, unknown> {
    if (!transitData) return req.proof;
    const prior = Array.isArray(req.proof.transit_proofs) ? (req.proof.transit_proofs as unknown[]) : [];
    return {
      ...req.proof,
      transit_proof: transitData,
      transit_proofs: [...prior, { node: this.localNodeRef(), data: transitData }],
    };
  }

  private async compensateTransitCommitIfExpired(
    hold: IntercoopHoldItem,
    error: unknown,
  ): Promise<void> {
    if (!(error instanceof IntercoopError) || error.code !== IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED) return;
    const outcome = await this.transitionHoldToCompensated(hold);
    if (outcome !== 'compensated') return;
    await this.dispatchCompensateHookSafe(hold.app, hold.hold_id, error.code, error.message);
    await this.forwardCompensateDownstream(hold, error.code, error.message);
  }

  private async executeInitiatorCompensation(
    hold: IntercoopHoldItem,
    reasonCode: IntercoopErrorCode,
    message: string,
    proof?: Record<string, unknown>,
  ): Promise<void> {
    const outcome = await this.transitionHoldToCompensated(hold);
    if (outcome !== 'compensated') return;

    await this.forwardCompensateDownstream(hold, reasonCode, message);
    const compResult = await this.dispatchCompensateHookSafe(hold.app, hold.hold_id, reasonCode, message);
    const participantUsername = this.extractParticipantUsername(compResult?.data, proof);
    if (participantUsername) {
      await this.notifyParticipantAboutCompensation(participantUsername, hold.hold_id, reasonCode, message);
    }
  }

  /**
   * Переводит локальную запись в `compensated` из `reserved`/`expired` (идемпотентно).
   * Зафиксированный (`committed`) резерв компенсировать нельзя — это защищает проведённую операцию.
   */
  private async transitionHoldToCompensated(hold: IntercoopHoldItem): Promise<HoldCompensationOutcome> {
    let current: IntercoopHoldItem | null = hold;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (!current) return 'missing';
      const terminal = COMPENSATION_TERMINAL_OUTCOMES.get(current.status);
      if (terminal) return terminal;
      if (COMPENSABLE_HOLD_STATUSES.has(current.status)) {
        const changed = await this.holdRepo.transitionStatus(
          current.hold_id,
          current.status,
          IntercoopHoldStatus.COMPENSATED,
        );
        if (changed) {
          this.metrics?.recordHoldOutcome(
            current.edge_key ?? 'unknown',
            IntercoopHoldMetricResult.COMPENSATED,
          );
          return 'compensated';
        }
      }
      current = await this.holdRepo.findById(hold.hold_id);
    }
    if (!current) return 'missing';
    return COMPENSATION_TERMINAL_OUTCOMES.get(current.status) ?? 'retry';
  }

  private async notifyParticipantAboutCompensation(
    username: string,
    holdId: string,
    reasonCode: IntercoopErrorCode,
    message: string,
  ): Promise<void> {
    if (!this.notifications) return;
    const safeHoldId = this.escapeHtml(holdId);
    const safeReason = this.escapeHtml(reasonCode);
    const safeMessage = this.escapeHtml(message);
    try {
      await this.notifications.notifyUser(username, Workflows.InformationalMailing.id, {
        // i18n-ignore: шаблон уведомления компенсации резерва через готовый workflow InformationalMailing (Фаза 1)
        subject: 'Межкооперативный заказ отменён — паевой взнос возвращён',
        // i18n-ignore: шаблон уведомления компенсации резерва через готовый workflow InformationalMailing (Фаза 1)
        bodyHtml: `<p>Срок действия резерва (<code>${safeHoldId}</code>) истёк до подтверждения партнёром (${safeReason}).</p><p>Заказ отменён автоматически, паевой взнос возвращён в ваш кошелёк.</p><p>${safeMessage}</p>`,
        coopShortName: config.coopname,
        occasion: `intercoop-compensate:${holdId}`,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to notify participant "${username}" about compensation for hold ${holdId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => {
      switch (char) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        default:
          return '&#39;';
      }
    });
  }

  // ── Адресные команды POST /intercoop/route/command ─────────────────────────

  private async handleTargetCommand(req: RouteCommandRequest): Promise<RouteCommandResponse> {
    const hookResult = await this.invokeRouteHook(
      req.app,
      {
        kind: 'command',
        command_id: req.command_id,
        app: req.app,
        command_type: req.command_type,
        sender: req.sender,
        route_nodes: req.route_nodes,
        route_length: req.route_length,
        payload: req.payload,
      },
      config.intercoop.http_timeout_ms,
    );

    const data: Record<string, unknown> = { ...(hookResult.data ?? {}) };
    delete data[COMMAND_SIGNATURE_FIELD];
    assertNoPersonalData(data, 'onRoute(command).data');
    const wif = await this.httpClient.resolveSigningWif();
    const signature = signCommandResponse({
      command_id: req.command_id,
      app: req.app,
      accepted: hookResult.ok,
      target: this.localNodeRef(),
      data,
      wif,
    });
    return {
      command_id: req.command_id,
      accepted: hookResult.ok,
      response: {
        ...data,
        [COMMAND_SIGNATURE_FIELD]: signature,
      },
    };
  }

  private async handleTransitCommand(req: RouteCommandRequest): Promise<RouteCommandResponse> {
    const nextNode = req.route_nodes[req.hop_index + 1];
    const outLink = await this.requireRouteForwardLink(nextNode, req.app, false);
    const rawResponse = await this.httpClient.requestJson<unknown>({
      baseUrl: outLink.endpoint_url as string,
      path: '/intercoop/route/command',
      method: 'POST',
      body: { ...req, hop_index: req.hop_index + 1 } satisfies RouteCommandRequest,
      signed: true,
    });
    const response = parseStrictIntercoopPayload(
      routeCommandResponseSchema,
      rawResponse,
      'POST /intercoop/route/command transit response',
    );
    if (response.command_id !== req.command_id) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Command response id ${response.command_id} does not match request ${req.command_id}`,
        { retryable: false },
      );
    }
    const isDirectTarget = req.hop_index + 1 === req.route_nodes.length - 1;
    await this.verifySignedCommandResponse(response, req.app, req.target, isDirectTarget);
    return response;
  }

  private async verifySignedCommandResponse(
    response: RouteCommandResponse,
    app: string,
    target: IntercoopNodeRef,
    requireCryptographicCheck: boolean,
  ): Promise<void> {
    const rawSig = response.response?.[COMMAND_SIGNATURE_FIELD];
    const parsedSig = holdSignatureSchema.safeParse(rawSig);
    if (!parsedSig.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Command response ${response.command_id} is missing valid target signature`,
        { retryable: false },
      );
    }

    const sig = parsedSig.data;
    if (
      sig.chain_id.toLowerCase() !== target.chain_id.toLowerCase() ||
      sig.account.toLowerCase() !== target.account.toLowerCase()
    ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Command response ${response.command_id} signature identity does not match target`,
        { retryable: false },
      );
    }

    const dataWithoutSig: Record<string, unknown> = { ...(response.response ?? {}) };
    delete dataWithoutSig[COMMAND_SIGNATURE_FIELD];
    const canonical = buildCommandResponseSignatureMessage({
      command_id: response.command_id,
      app,
      accepted: response.accepted,
      target,
      data: dataWithoutSig,
      signed_at: sig.signed_at,
    });

    await this.signatureVerifier.verifyNodeMessage({
      chainId: target.chain_id,
      account: target.account,
      canonicalMessage: canonical,
      signature: sig.signature,
      requireCryptographicCheck,
    });
  }

  // ── DoS-защита Reserve (Redis sliding-window + active holds + degraded) ────

  private async enforceReserveRateLimit(
    inLink: IntercoopLinkDomainEntity,
    edgeKey: string,
    nowMs: number,
  ): Promise<void> {
    const limitPerMin = config.intercoop.reserve_rate_limit;
    const attempt = await this.rateLimitStore.recordReserveAttempt(edgeKey, limitPerMin, nowMs);
    if (attempt.allowed) return;

    this.metrics?.recordVerifyFailure(
      inLink.peer_account ?? edgeKey,
      IntercoopVerifyFailureKind.RATE_LIMIT,
      IntercoopErrorCode.INTERCOOP_RATE_LIMIT_EXCEEDED,
      { edge_key: edgeKey, count: attempt.count, limit: limitPerMin },
    );
    await this.recordViolationAndReject(inLink, edgeKey, nowMs, {
      reason: 'reserve_rate_limit',
      count: attempt.count,
      limit: limitPerMin,
    });
  }

  private async enforceMaxActiveHoldsLimit(
    inLink: IntercoopLinkDomainEntity,
    edgeKey: string,
    nowMs: number,
  ): Promise<void> {
    const maxActive = config.intercoop.max_active_holds;
    const activeCount = await this.holdRepo.countActiveIncomingByEdge(edgeKey, new Date(nowMs));
    if (activeCount < maxActive) return;

    await this.recordViolationAndReject(inLink, edgeKey, nowMs, {
      reason: 'max_active_holds',
      active_holds: activeCount,
      limit: maxActive,
    });
  }

  private async recordViolationAndReject(
    inLink: IntercoopLinkDomainEntity,
    edgeKey: string,
    nowMs: number,
    details: Record<string, unknown>,
  ): Promise<never> {
    const abuseCount = await this.rateLimitStore.recordAbuseViolation(edgeKey, nowMs);
    if (abuseCount >= INTERCOOP_DOS_ABUSE_THRESHOLD) {
      try {
        await this.discoveryAttestation.markLinkDegraded(
          inLink,
          IntercoopErrorCode.INTERCOOP_RATE_LIMIT_EXCEEDED,
          nowMs,
        );
      } catch (error: unknown) {
        // Отказ перевода ребра в degraded (например, недоступность цепи) не должен
        // скрывать типизированный ответ 429 клиенту (NFR13).
        this.logger.warn(
          `Failed to degrade link ${edgeKey} after ${abuseCount} Reserve DoS violations: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
    const failedEdge = this.formatDirectionalEdge(inLink, EdgeReserveDirection.INBOUND) ?? edgeKey;
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_RATE_LIMIT_EXCEEDED,
      `Reserve DoS limit exceeded on edge ${edgeKey} (${String(details.reason)})`,
      {
        httpStatus: 429,
        retryable: true,
        params: { edge_key: edgeKey, failed_edge: failedEdge, abuse_count: abuseCount, ...details },
      },
    );
  }

  // ── Проверка лимита открытого сальдо с учётом активных временных резервов ──

  private async assertEdgeCapacityAvailable(
    link: IntercoopLinkDomainEntity,
    edgeKey: string,
    amount: MoneyAmount,
    direction: EdgeReserveDirection,
    nowMs: number,
  ): Promise<void> {
    const { limitParsed, outboundParsed, inboundParsed, edgeUnit, precision } = extractEdgeBalanceMeta(
      link,
      amount.unit,
    );
    if (amount.unit.toUpperCase() !== edgeUnit) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_CURRENCY_MISMATCH,
        `Reserve unit ${amount.unit} does not match edge unit ${edgeUnit}`,
        { retryable: false, params: { edge_key: edgeKey, expected_unit: edgeUnit, actual_unit: amount.unit } },
      );
    }

    const requestedMinor = parseDecimalToMinorUnits(amount.amount, precision);
    if (requestedMinor <= 0n) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT, 'Reserve amount must be positive', {
        retryable: false,
      });
    }
    const fractionalDigits = amount.amount.split('.')[1]?.length ?? 0;
    if (fractionalDigits > precision) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT,
        `Reserve amount precision exceeds edge unit precision ${precision}`,
        { retryable: false, params: { edge_key: edgeKey, precision } },
      );
    }

    const activeHolds = await this.holdRepo.findActiveForEdge(edgeKey, new Date(nowMs));
    const pendingMinor = this.sumActiveReservedMinorForEdge(activeHolds, edgeKey, direction, precision);
    const projectedOutbound =
      outboundParsed.minor + (direction === EdgeReserveDirection.OUTBOUND ? pendingMinor + requestedMinor : 0n);
    const projectedInbound =
      inboundParsed.minor + (direction === EdgeReserveDirection.INBOUND ? pendingMinor + requestedMinor : 0n);
    const netAbs = computeNetBalanceAbs(projectedOutbound, projectedInbound);

    if (netAbs > limitParsed.minor) {
      const projected = `${formatMinorUnitsToDecimal(netAbs, precision)} ${edgeUnit}`;
      const failedEdge = this.formatDirectionalEdge(link, direction) ?? edgeKey;
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_EDGE_LIMIT_EXCEEDED,
        `Projected open balance ${projected} exceeds edge limit ${link.open_balance_limit ?? '0'}`,
        {
          retryable: false,
          params: { edge_key: edgeKey, failed_edge: failedEdge, projected_net: projected, limit: link.open_balance_limit },
        },
      );
    }
  }

  private sumActiveReservedMinorForEdge(
    holds: IntercoopHoldItem[],
    edgeKey: string,
    direction: EdgeReserveDirection,
    precision: number,
  ): bigint {
    const normalizedEdge = edgeKey.toLowerCase();
    const localId = formatNodeId(config.blockchain.id.toLowerCase(), config.coopname.toLowerCase());
    let total = 0n;

    for (const hold of holds) {
      const myIdx = hold.route_nodes.findIndex((node) => formatNodeId(node.chain_id, node.account) === localId);
      if (myIdx < 0) continue;
      total += this.extractHoldEdgeAmountMinor(hold, myIdx, normalizedEdge, direction, precision);
    }
    return total;
  }

  private extractHoldEdgeAmountMinor(
    hold: IntercoopHoldItem,
    myIdx: number,
    normalizedEdge: string,
    direction: EdgeReserveDirection,
    precision: number,
  ): bigint {
    if (direction === EdgeReserveDirection.OUTBOUND && myIdx < hold.route_nodes.length - 1) {
      const nextNode = hold.route_nodes[myIdx + 1];
      if (edgeKeyOf(nextNode.chain_id, nextNode.account) !== normalizedEdge) return 0n;
      const entry = hold.amounts_by_edge[myIdx];
      return entry ? parseDecimalToMinorUnits(entry.amount, precision) : 0n;
    }
    if (direction === EdgeReserveDirection.INBOUND && myIdx > 0) {
      const prevNode = hold.route_nodes[myIdx - 1];
      if (edgeKeyOf(prevNode.chain_id, prevNode.account) !== normalizedEdge) return 0n;
      const entry = hold.amounts_by_edge[myIdx - 1];
      return entry ? parseDecimalToMinorUnits(entry.amount, precision) : 0n;
    }
    return 0n;
  }

  // ── Проверка и подписание HoldTicket ───────────────────────────────────────

  private async verifyReturnedHoldTicket(
    rawTicket: unknown,
    req: RouteReserveRequest,
    currentHopIndex: number,
    nowMs: number,
  ): Promise<HoldTicket> {
    const ticket = parseStrictIntercoopPayload(holdTicketSchema, rawTicket, 'HoldTicket');
    this.assertHoldTicketMatchesRequest(ticket, req, nowMs);
    await this.verifyDownstreamTicketSignatures(ticket, currentHopIndex);
    return ticket;
  }

  private assertHoldTicketMatchesRequest(
    ticket: HoldTicket,
    req: RouteReserveRequest,
    nowMs: number,
  ): void {
    this.assertTicketExpiryWithinTtl(ticket, nowMs);
    const routeMatches =
      ticket.hold_id === req.hold_id &&
      ticket.app === req.app &&
      ticket.resource_key === req.resource_key &&
      ticket.qty === req.qty &&
      ticket.route_length === req.route_length &&
      this.sameRouteNodes(ticket.route_nodes, req.route_nodes);
    if (!routeMatches) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'Returned HoldTicket parameters do not match reserve request',
        { retryable: false },
      );
    }
    if (!this.ticketAmountsMatchRequest(ticket, req)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'Returned HoldTicket amounts_by_edge do not match reserve request',
        { retryable: false },
      );
    }
    if (this.canonicalFxQuotes(ticket.fx_quotes) !== this.canonicalFxQuotes(req.fx_quotes)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'Returned HoldTicket fx_quotes do not match reserve request',
        { retryable: false },
      );
    }
  }

  private assertTicketExpiryWithinTtl(ticket: HoldTicket, nowMs: number): void {
    const expiresMs = Date.parse(ticket.expires_at);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED, 'Returned HoldTicket is already expired', {
        retryable: false,
      });
    }
    const maxExpiresMs =
      nowMs +
      config.intercoop.hold_ttl_sec * 1000 +
      config.intercoop.auth_window_sec * 1000;
    if (expiresMs > maxExpiresMs) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'Returned HoldTicket expires_at exceeds configured TTL',
        { retryable: false, params: { max_ttl_sec: config.intercoop.hold_ttl_sec } },
      );
    }
  }

  private ticketAmountsMatchRequest(ticket: HoldTicket, req: RouteReserveRequest): boolean {
    if (ticket.amounts_by_edge.length !== req.route_length) return false;
    const expectedUnit = req.amount.unit.toUpperCase();
    return req.route_nodes.slice(0, -1).every((_from, idx) => {
      const entry = ticket.amounts_by_edge[idx];
      const expectedEdge = edgeKeyOf(req.route_nodes[idx + 1].chain_id, req.route_nodes[idx + 1].account);
      return (
        entry !== undefined &&
        entry.edge.toLowerCase() === expectedEdge &&
        entry.amount === req.amount.amount &&
        entry.unit.toUpperCase() === expectedUnit
      );
    });
  }

  private async verifyDownstreamTicketSignatures(
    ticket: HoldTicket,
    currentHopIndex: number,
  ): Promise<void> {
    const { signatures, ...ticketBody } = ticket;
    const expectedCount = ticket.route_nodes.length - (currentHopIndex + 1);
    if (signatures.length !== expectedCount) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `HoldTicket signature count ${signatures.length} does not match expected downstream hops ${expectedCount}`,
        { retryable: false },
      );
    }
    for (let idx = currentHopIndex + 1; idx < ticket.route_nodes.length; idx += 1) {
      const node = ticket.route_nodes[idx];
      const entry = signatures.find(
        (sig) =>
          sig.chain_id.toLowerCase() === node.chain_id.toLowerCase() &&
          sig.account.toLowerCase() === node.account.toLowerCase(),
      );
      if (!entry) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
          `HoldTicket is missing signature from route node ${node.chain_id}:${node.account}`,
          { retryable: false },
        );
      }

      const canonicalMessage = buildHoldTicketSignatureMessage(
        ticketBody,
        node.chain_id,
        node.account,
        entry.signed_at,
      );
      await this.signatureVerifier.verifyNodeMessage({
        chainId: node.chain_id,
        account: node.account,
        canonicalMessage,
        signature: entry.signature,
        requireCryptographicCheck: idx === currentHopIndex + 1,
      });
    }
  }

  private async signTicketLocally(
    ticketBody: Omit<HoldTicket, 'signatures'>,
    nowMs: number,
  ): Promise<HoldSignature> {
    const wif = await this.httpClient.resolveSigningWif();
    return signHoldTicket(ticketBody, {
      chainId: config.blockchain.id,
      account: config.coopname,
      wif,
      signedAt: new Date(nowMs).toISOString(),
    });
  }

  private async appendLocalTicketSignature(ticket: HoldTicket, nowMs: number): Promise<HoldTicket> {
    const localChain = config.blockchain.id.toLowerCase();
    const localCoop = config.coopname.toLowerCase();
    const alreadySigned = ticket.signatures.some(
      (sig) => sig.chain_id.toLowerCase() === localChain && sig.account.toLowerCase() === localCoop,
    );
    if (alreadySigned) return ticket;

    const { signatures, ...ticketBody } = ticket;
    const selfSig = await this.signTicketLocally(ticketBody, nowMs);
    return {
      ...ticketBody,
      signatures: [...signatures, selfSig],
    };
  }

  // ── Вызов хуков приложений с жёстким бюджетом задержки ─────────────────────

  private async invokeRouteHook(
    app: string,
    payload: IntercoopRouteHookPayload,
    timeoutMs: number,
    onLateResolve?: (result: IntercoopRouteHookResult) => void,
  ): Promise<IntercoopRouteHookResult> {
    if (!this.hooksDispatcher) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_HOOK_UNAVAILABLE,
        `IntercoopAppHooksDispatcher is not available for app "${app}"`,
        { retryable: true, params: { app, kind: payload.kind } },
      );
    }

    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const callPromise = this.hooksDispatcher.dispatchRoute(app, payload);
    if (onLateResolve) {
      void callPromise.then(
        (res) => {
          if (timedOut) onLateResolve(res);
        },
        () => undefined,
      );
    }
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        // timing: timeout — жёсткий локальный бюджет вызова хука onRoute (500 мс для reserve по NFR2)
        timer = setTimeout(() => {
          timedOut = true;
          reject(
            new IntercoopError(
              IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT,
              `Local timeout ${timeoutMs}ms exceeded for onRoute('${payload.kind}') on app "${app}"`,
              { retryable: true, params: { app, kind: payload.kind, timeoutMs } },
            ),
          );
        }, timeoutMs);
      });
      return await Promise.race([callPromise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async dispatchCompensateHookSafe(
    app: string,
    holdId: string,
    reasonCode: IntercoopErrorCode,
    message: string,
  ): Promise<IntercoopRouteHookResult | null> {
    if (!this.hooksDispatcher) return null;
    try {
      return await this.hooksDispatcher.dispatchRoute(app, {
        kind: 'compensate',
        hold_id: holdId,
        app,
        reason_code: reasonCode,
        message,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to dispatch onRoute('compensate') to app "${app}" for hold ${holdId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  // ── Освобождение, компенсация и вспомогательные проверки ───────────────────

  private async releaseHoldResources(hold: IntercoopHoldItem, reason?: string): Promise<void> {
    if (hold.role === IntercoopHoldRole.TARGET) {
      await this.dispatchReleaseHookSafe(hold.app, hold.hold_id, reason);
      return;
    }
    await this.forwardReleaseDownstream(hold, reason);
  }

  private async dispatchReleaseHookSafe(app: string, holdId: string, reason?: string): Promise<void> {
    if (!this.hooksDispatcher) return;
    try {
      await this.hooksDispatcher.dispatchRoute(app, {
        kind: 'release',
        hold_id: holdId,
        app,
        ...(reason ? { reason } : {}),
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to dispatch onRoute('release') to app "${app}" for hold ${holdId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async forwardReleaseDownstream(hold: IntercoopHoldItem, reason?: string): Promise<void> {
    const nextNode = this.findNextRouteNode(hold.route_nodes);
    if (!nextNode) return;
    const outLink = await this.linkRepo.findByEdgeKey(edgeKeyOf(nextNode.chain_id, nextNode.account));
    if (!outLink?.endpoint_url) return;
    await this.sendBestEffortRelease(outLink.endpoint_url, hold.hold_id, hold.app, reason);
  }

  private async sendBestEffortRelease(
    baseUrl: string,
    holdId: string,
    app: string,
    reason?: string,
  ): Promise<void> {
    try {
      await this.httpClient.requestJson<unknown>({
        baseUrl,
        path: '/intercoop/route/release',
        method: 'POST',
        body: {
          hold_id: holdId,
          app,
          ...(reason ? { reason } : {}),
        } satisfies RouteReleaseRequest,
        signed: true,
        timeoutMs: INTERCOOP_HOP_RESERVE_TIMEOUT_MS,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Best-effort release failed for hold ${holdId} on ${baseUrl}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async forwardCompensateDownstream(
    hold: IntercoopHoldItem,
    reasonCode: IntercoopErrorCode,
    message: string,
  ): Promise<void> {
    const nextNode = this.findNextRouteNode(hold.route_nodes);
    if (!nextNode) return;
    const outLink = await this.linkRepo.findByEdgeKey(edgeKeyOf(nextNode.chain_id, nextNode.account));
    if (!outLink?.endpoint_url) return;

    try {
      await this.httpClient.requestJson<unknown>({
        baseUrl: outLink.endpoint_url,
        path: '/intercoop/route/compensate',
        method: 'POST',
        body: {
          hold_id: hold.hold_id,
          app: hold.app,
          reason_code: reasonCode,
          message,
        } satisfies RouteCompensateRequest,
        signed: true,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Best-effort compensate failed for hold ${hold.hold_id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async expireHoldIfNeeded(hold: IntercoopHoldItem): Promise<void> {
    if (hold.status !== IntercoopHoldStatus.RESERVED) return;
    const transitioned = await this.holdRepo.transitionStatus(
      hold.hold_id,
      IntercoopHoldStatus.RESERVED,
      IntercoopHoldStatus.EXPIRED,
    );
    if (transitioned && hold.role === IntercoopHoldRole.TARGET) {
      await this.dispatchReleaseHookSafe(hold.app, hold.hold_id, 'ttl_expired');
    }
  }

  // ── Валидация входных параметров и связей ──────────────────────────────────

  private validateReserveInput(input: FederationReserveInput): FederationReserveInput {
    assertNoPersonalData(input, 'federation.route.reserve');
    this.assertNonEmptyHoldId(input.hold_id);
    this.assertValidAppName(input.app);
    this.assertReserveResourceKey(input.resource_key);
    this.assertOptionalPlainObject(input.metadata, 'Reserve metadata must be an object');
    const target = parseStrictIntercoopPayload(intercoopNodeRefSchema, input.target, 'reserve.target');
    const amount = parseStrictIntercoopPayload(moneyAmountSchema, input.amount, 'reserve.amount');
    this.assertValidReserveQty(input.qty);
    if (amount.amount.length > 64) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT, 'Reserve amount is too long', {
        retryable: false,
      });
    }
    this.extractOptionalFxQuotes(input.metadata);
    return {
      ...input,
      target: {
        chain_id: normalizeChainId(target.chain_id),
        account: normalizeCoopAccount(target.account),
      },
      amount: { amount: amount.amount, unit: amount.unit.toUpperCase() },
    };
  }

  private assertReserveResourceKey(resourceKey: string): void {
    if (typeof resourceKey !== 'string' || !resourceKey || resourceKey.length > 256) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Invalid resource_key', {
        retryable: false,
      });
    }
  }

  private assertOptionalPlainObject(value: unknown, message: string): void {
    if (value === undefined) return;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, message, { retryable: false });
    }
  }

  private assertValidReserveQty(qty: string): void {
    if (typeof qty !== 'string' || !this.isPositiveDecimal(qty)) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT, 'Reserve qty must be positive', {
        retryable: false,
      });
    }
  }

  private isPositiveDecimal(raw: string): boolean {
    return raw.length <= 64 && decimalStringSchema.safeParse(raw).success && /[1-9]/.test(raw);
  }

  private validateCommitInput(input: FederationCommitInput): FederationCommitInput {
    assertNoPersonalData(input, 'federation.route.commit');
    this.assertNonEmptyHoldId(input.hold_id);
    this.assertValidAppName(input.app);
    if (!input.proof || typeof input.proof !== 'object' || Array.isArray(input.proof)) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Commit proof must be an object', {
        retryable: false,
      });
    }
    if (input.document_hash !== undefined && !hex64Schema.safeParse(input.document_hash).success) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH, 'Invalid document_hash format', {
        retryable: false,
      });
    }
    return {
      ...input,
      ...(input.document_hash ? { document_hash: input.document_hash.toLowerCase() } : {}),
    };
  }

  private validateSendCommandInput(input: FederationSendCommandInput): FederationSendCommandInput {
    assertNoPersonalData(input, 'federation.route.sendCommand');
    if (!input.command_id || input.command_id.length > 128) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Invalid command_id', {
        retryable: false,
      });
    }
    this.assertValidAppName(input.app);
    if (!input.command_type || input.command_type.length > 128) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Invalid command_type', {
        retryable: false,
      });
    }
    if (!input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Command payload must be an object', {
        retryable: false,
      });
    }
    const target = parseStrictIntercoopPayload(intercoopNodeRefSchema, input.target, 'sendCommand.target');
    return {
      ...input,
      target: {
        chain_id: normalizeChainId(target.chain_id),
        account: normalizeCoopAccount(target.account),
      },
    };
  }

  private validateRoutePosition(
    routeNodes: IntercoopNodeRef[],
    routeLength: number,
    hopIndex: number,
    peer: AuthenticatedIntercoopPeer,
  ): void {
    if (routeLength > config.intercoop.max_hops) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_MAX_HOPS_EXCEEDED,
        `Route length ${routeLength} exceeds max_hops ${config.intercoop.max_hops}`,
        { retryable: false },
      );
    }
    if (routeLength !== routeNodes.length - 1 || hopIndex < 1 || hopIndex >= routeNodes.length) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Invalid route_length or hop_index', {
        retryable: false,
      });
    }
    this.assertNoDuplicateRouteNodes(routeNodes);
    this.assertCurrentAndPreviousHopMatch(routeNodes[hopIndex], routeNodes[hopIndex - 1], peer);
  }

  private assertNoDuplicateRouteNodes(routeNodes: IntercoopNodeRef[]): void {
    const seen = new Set<string>();
    for (const node of routeNodes) {
      const id = formatNodeId(node.chain_id, node.account);
      if (seen.has(id)) {
        throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Route contains duplicate nodes', {
          retryable: false,
        });
      }
      seen.add(id);
    }
  }

  private assertCurrentAndPreviousHopMatch(
    currentNode: IntercoopNodeRef,
    prevNode: IntercoopNodeRef,
    peer: AuthenticatedIntercoopPeer,
  ): void {
    const local = this.localNodeRef();
    const isSelf =
      currentNode.chain_id.toLowerCase() === local.chain_id &&
      currentNode.account.toLowerCase() === local.account;
    const isPeerPrev =
      prevNode.chain_id.toLowerCase() === peer.chain_id.toLowerCase() &&
      prevNode.account.toLowerCase() === peer.account.toLowerCase();
    if (!isSelf || !isPeerPrev) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PEER,
        'Route hop_index does not match local node or authenticated upstream peer',
        { retryable: false },
      );
    }
  }

  private assertReserveEnvelopeConsistency(req: RouteReserveRequest): void {
    const first = req.route_nodes[0];
    const last = req.route_nodes[req.route_nodes.length - 1];
    const matchesEndpoints =
      first.chain_id.toLowerCase() === req.initiator.chain_id.toLowerCase() &&
      first.account.toLowerCase() === req.initiator.account.toLowerCase() &&
      last.chain_id.toLowerCase() === req.target.chain_id.toLowerCase() &&
      last.account.toLowerCase() === req.target.account.toLowerCase();
    if (!matchesEndpoints) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'Route endpoints do not match initiator/target',
        { retryable: false },
      );
    }
    if (!this.isPositiveDecimal(req.qty) || !this.isPositiveDecimal(req.amount.amount)) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT, 'Reserve qty and amount must be positive', {
        retryable: false,
      });
    }
  }

  private assertCommandEnvelopeConsistency(req: RouteCommandRequest): void {
    const first = req.route_nodes[0];
    const last = req.route_nodes[req.route_nodes.length - 1];
    const matchesEndpoints =
      first.chain_id.toLowerCase() === req.sender.chain_id.toLowerCase() &&
      first.account.toLowerCase() === req.sender.account.toLowerCase() &&
      last.chain_id.toLowerCase() === req.target.chain_id.toLowerCase() &&
      last.account.toLowerCase() === req.target.account.toLowerCase();
    if (!matchesEndpoints) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'Route endpoints do not match command sender/target',
        { retryable: false },
      );
    }
  }

  private async requireActivePeerLink(edgeKey: string, app: string): Promise<IntercoopLinkDomainEntity> {
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    if (!link || link.present === false) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND, `Link ${edgeKey} not found`, {
        retryable: false,
      });
    }
    this.assertLinkStatusForNewReserve(link);
    if (!(link.enabled_apps ?? []).includes(app)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        `App "${app}" is not enabled on edge ${edgeKey}`,
        { retryable: false, params: { edge_key: edgeKey, app } },
      );
    }
    return link;
  }

  private assertLinkStatusForNewReserve(link: IntercoopLinkDomainEntity): void {
    if (link.status === IntercoopLinkStatus.ACTIVE) return;
    const failedEdge = this.formatDirectionalEdge(link, EdgeReserveDirection.OUTBOUND) ?? link.edge_key;
    if (link.status === IntercoopLinkStatus.PAUSED) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_PEER_PAUSED, 'Peer link is paused', {
        retryable: true,
        params: { edge_key: link.edge_key, failed_edge: failedEdge },
      });
    }
    if (link.status === IntercoopLinkStatus.SUSPENDED) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_PEER_SUSPENDED, 'Peer link is suspended', {
        retryable: false,
        params: { edge_key: link.edge_key, failed_edge: failedEdge },
      });
    }
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_LINK_NOT_ACTIVE,
      `Link ${link.edge_key} is not active (status=${link.status})`,
      { retryable: true, params: { edge_key: link.edge_key, failed_edge: failedEdge } },
    );
  }

  private async requireCommandPeerLink(edgeKey: string, app: string): Promise<IntercoopLinkDomainEntity> {
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    if (!link || link.present === false) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND, `Link ${edgeKey} not found`, {
        retryable: false,
      });
    }
    if (!ROUTE_COMMAND_ALLOWED_LINK_STATUSES.has(link.status)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS,
        `Link ${edgeKey} cannot process commands in status ${link.status}`,
        { retryable: false },
      );
    }
    if (!(link.enabled_apps ?? []).includes(app)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        `App "${app}" is not enabled on edge ${edgeKey}`,
        { retryable: false },
      );
    }
    return link;
  }

  private async requireRouteForwardLink(
    nextNode: IntercoopNodeRef,
    app: string,
    requireActive: boolean,
  ): Promise<IntercoopLinkDomainEntity> {
    const outEdgeKey = edgeKeyOf(nextNode.chain_id, nextNode.account);
    const link = requireActive
      ? await this.requireActivePeerLink(outEdgeKey, app)
      : await this.requireCommandPeerLink(outEdgeKey, app);
    if (!link.endpoint_url) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `Endpoint URL is not configured for peer ${nextNode.chain_id}:${nextNode.account}`,
        { retryable: true, params: { edge_key: outEdgeKey, failed_edge: outEdgeKey } },
      );
    }
    return link;
  }

  private async findIdempotentInitiatorHold(
    input: FederationReserveInput,
    nowMs: number,
  ): Promise<HoldTicket | null> {
    const existing = await this.holdRepo.findById(input.hold_id);
    if (!existing) return null;
    const targetNode = existing.route_nodes[existing.route_nodes.length - 1];
    const targetMatches =
      targetNode !== undefined &&
      targetNode.chain_id.toLowerCase() === input.target.chain_id.toLowerCase() &&
      targetNode.account.toLowerCase() === input.target.account.toLowerCase();
    if (
      existing.role !== IntercoopHoldRole.INITIATOR ||
      existing.app !== input.app ||
      existing.resource_key !== input.resource_key ||
      existing.qty !== input.qty ||
      !targetMatches ||
      !this.holdAmountsMatch(existing, input.amount)
    ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `hold_id ${input.hold_id} already exists with different parameters`,
        { retryable: false },
      );
    }
    return this.resolveExistingReservedTicket(existing, nowMs);
  }

  private async findIdempotentIncomingHold(
    req: RouteReserveRequest,
    peer: AuthenticatedIntercoopPeer,
    nowMs: number,
  ): Promise<HoldTicket | null> {
    const existing = await this.holdRepo.findById(req.hold_id);
    if (!existing) return null;
    if (
      !this.incomingHoldIdentityMatches(existing, req, peer) ||
      !this.incomingHoldRouteMatches(existing, req)
    ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `hold_id ${req.hold_id} already exists with different parameters`,
        { retryable: false },
      );
    }
    return this.resolveExistingReservedTicket(existing, nowMs);
  }

  private incomingHoldIdentityMatches(
    existing: IntercoopHoldItem,
    req: RouteReserveRequest,
    peer: AuthenticatedIntercoopPeer,
  ): boolean {
    const expectedRole =
      req.hop_index === req.route_nodes.length - 1 ? IntercoopHoldRole.TARGET : IntercoopHoldRole.TRANSIT;
    return (
      existing.role === expectedRole &&
      existing.edge_key === peer.edge_key.toLowerCase() &&
      existing.app === req.app &&
      existing.resource_key === req.resource_key &&
      existing.qty === req.qty
    );
  }

  private incomingHoldRouteMatches(existing: IntercoopHoldItem, req: RouteReserveRequest): boolean {
    return (
      existing.route_length === req.route_length &&
      this.sameRouteNodes(existing.route_nodes, req.route_nodes) &&
      this.holdAmountsMatch(existing, req.amount) &&
      this.canonicalFxQuotes(existing.fx_quotes) === this.canonicalFxQuotes(req.fx_quotes)
    );
  }

  private canonicalFxQuotes(quotes: readonly FxQuote[] | undefined): string {
    return canonicalJcs(
      (quotes ?? []).map((quote) => ({
        from_unit: quote.from_unit.toUpperCase(),
        oracle_source: quote.oracle_source,
        quoted_at: quote.quoted_at,
        rate: quote.rate,
        ...(quote.signature ? { signature: quote.signature } : {}),
        to_unit: quote.to_unit.toUpperCase(),
        valid_until: quote.valid_until,
      })),
    );
  }

  private holdAmountsMatch(hold: IntercoopHoldItem, amount: MoneyAmount): boolean {
    const unit = amount.unit.toUpperCase();
    return (
      hold.amounts_by_edge.length === hold.route_length &&
      hold.amounts_by_edge.every(
        (entry) => entry.amount === amount.amount && entry.unit.toUpperCase() === unit,
      )
    );
  }

  private resolveExistingReservedTicket(existing: IntercoopHoldItem, nowMs: number): HoldTicket {
    if (existing.status === IntercoopHoldStatus.RESERVED) {
      if (existing.expires_at.getTime() <= nowMs) {
        throw this.holdExpiredError(existing.hold_id);
      }
      if (existing.ticket_json) {
        return existing.ticket_json;
      }
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_HOLD_ALREADY_FINALIZED,
        `Hold ${existing.hold_id} is still being reserved`,
        { retryable: true },
      );
    }
    if (
      existing.status === IntercoopHoldStatus.EXPIRED ||
      existing.status === IntercoopHoldStatus.COMPENSATED
    ) {
      throw this.holdExpiredError(existing.hold_id);
    }
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_HOLD_ALREADY_FINALIZED,
      `Hold ${existing.hold_id} is already finalized (${existing.status})`,
      { retryable: false },
    );
  }

  private holdExpiredError(holdId: string): IntercoopError {
    return new IntercoopError(IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED, `Hold ${holdId} has expired`, {
      retryable: false,
      params: { hold_id: holdId },
    });
  }

  private async requireHoldForRole(
    holdId: string,
    app: string,
    role: IntercoopHoldRole,
  ): Promise<IntercoopHoldItem> {
    const hold = await this.holdRepo.findById(holdId);
    if (!hold) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_HOLD_NOT_FOUND, `Hold ${holdId} not found`, {
        retryable: false,
      });
    }
    if (hold.role !== role || hold.app !== app) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, `Hold ${holdId} role/app mismatch`, {
        retryable: false,
      });
    }
    return hold;
  }

  private async requireIncomingHold(
    holdId: string,
    app: string,
    peer: AuthenticatedIntercoopPeer,
  ): Promise<IntercoopHoldItem> {
    const hold = await this.holdRepo.findById(holdId);
    if (!hold) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_HOLD_NOT_FOUND, `Hold ${holdId} not found`, {
        retryable: false,
      });
    }
    this.assertIncomingHoldAccess(hold, app, peer);
    return hold;
  }

  /**
   * Проверяет, что входящее действие пришло от непосредственного предыдущего узла маршрута
   * этого резерва, а не от соседа, чей `edge_key` случайно совпал с исходящим ребром инициатора.
   * Инициаторский резерв (`localIndex === 0`) недоступен для входящих Release/Commit/Compensate.
   */
  private assertIncomingHoldAccess(
    hold: IntercoopHoldItem,
    app: string,
    peer: AuthenticatedIntercoopPeer,
  ): void {
    const localIndex = this.findLocalRouteIndex(hold.route_nodes);
    const prevNode = localIndex > 0 ? hold.route_nodes[localIndex - 1] : undefined;
    const prevMatches =
      prevNode !== undefined &&
      prevNode.chain_id.toLowerCase() === peer.chain_id.toLowerCase() &&
      prevNode.account.toLowerCase() === peer.account.toLowerCase();
    if (
      hold.app !== app ||
      hold.edge_key !== peer.edge_key.toLowerCase() ||
      localIndex <= 0 ||
      !prevMatches
    ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PEER,
        `Hold ${hold.hold_id} does not belong to peer ${peer.edge_key}`,
        { retryable: false },
      );
    }
  }

  private assertCommitRequestMatchesHold(
    hold: IntercoopHoldItem,
    req: RouteCommitRequest,
    peer: AuthenticatedIntercoopPeer,
  ): void {
    this.assertIncomingHoldAccess(hold, req.app, peer);
    const localIndex = this.findLocalRouteIndex(hold.route_nodes);
    const expectedRole =
      localIndex === hold.route_nodes.length - 1 ? IntercoopHoldRole.TARGET : IntercoopHoldRole.TRANSIT;
    if (
      hold.route_length !== req.route_length ||
      !this.sameRouteNodes(hold.route_nodes, req.route_nodes) ||
      localIndex !== req.hop_index ||
      hold.role !== expectedRole
    ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Commit route does not match stored hold ${hold.hold_id}`,
        { retryable: false, params: { hold_id: hold.hold_id } },
      );
    }
  }

  private findLocalRouteIndex(routeNodes: IntercoopNodeRef[]): number {
    const localId = formatNodeId(config.blockchain.id.toLowerCase(), config.coopname.toLowerCase());
    return routeNodes.findIndex((node) => formatNodeId(node.chain_id, node.account) === localId);
  }

  private resolveIdempotentCommit(hold: IntercoopHoldItem): FederationCommitResult | null {
    if (hold.status === IntercoopHoldStatus.COMMITTED) {
      return {
        hold_id: hold.hold_id,
        committed: true,
        route_nodes: hold.route_nodes,
        route_length: hold.route_length,
        ...(hold.proof_json ? { target_result: hold.proof_json } : {}),
      };
    }
    if (hold.status === IntercoopHoldStatus.RELEASED) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_HOLD_ALREADY_FINALIZED, 'Hold already released', {
        retryable: false,
      });
    }
    return null;
  }

  private isWithinSafetyMargin(hold: IntercoopHoldItem, nowMs: number): boolean {
    return nowMs >= hold.expires_at.getTime() - INTERCOOP_HOLD_SAFETY_MARGIN_SEC * 1000;
  }

  private buildAmountsByEdge(routeNodes: IntercoopNodeRef[], amount: MoneyAmount): HoldEdgeAmount[] {
    const entries: HoldEdgeAmount[] = [];
    for (let idx = 0; idx < routeNodes.length - 1; idx += 1) {
      const toNode = routeNodes[idx + 1];
      entries.push({
        edge: edgeKeyOf(toNode.chain_id, toNode.account),
        amount: amount.amount,
        unit: amount.unit.toUpperCase(),
      });
    }
    return entries;
  }

  private resolveHopMoneyAmount(hold: IntercoopHoldItem, index: number): MoneyAmount {
    const entry = hold.amounts_by_edge[index] ?? hold.amounts_by_edge[0];
    return entry
      ? { amount: entry.amount, unit: entry.unit }
      : { amount: '0.0000', unit: 'RUB' };
  }

  private resolveForwardedDocumentHash(
    incomingDocHash: string | undefined,
    transitData: Record<string, unknown> | undefined,
  ): string | undefined {
    const override = transitData?.document_hash;
    if (typeof override === 'string' && hex64Schema.safeParse(override).success) {
      return override.toLowerCase();
    }
    return incomingDocHash;
  }

  private extractParticipantUsername(
    compData: Record<string, unknown> | undefined,
    proof: Record<string, unknown> | undefined,
  ): string | null {
    const candidates = [compData?.username, compData?.participant, proof?.username, proof?.participant];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && eosioNameSchema.safeParse(candidate).success) {
        return candidate;
      }
    }
    return null;
  }

  private findNextRouteNode(routeNodes: IntercoopNodeRef[]): IntercoopNodeRef | null {
    const localId = formatNodeId(config.blockchain.id.toLowerCase(), config.coopname.toLowerCase());
    const idx = routeNodes.findIndex((node) => formatNodeId(node.chain_id, node.account) === localId);
    if (idx < 0 || idx >= routeNodes.length - 1) return null;
    return routeNodes[idx + 1];
  }

  private sameRouteNodes(left: IntercoopNodeRef[], right: IntercoopNodeRef[]): boolean {
    if (left.length !== right.length) return false;
    return left.every(
      (node, idx) =>
        node.chain_id.toLowerCase() === right[idx].chain_id.toLowerCase() &&
        node.account.toLowerCase() === right[idx].account.toLowerCase(),
    );
  }

  private assertNonEmptyHoldId(holdId: string): void {
    if (!holdId || holdId.length > 128) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, 'Invalid hold_id', {
        retryable: false,
      });
    }
  }

  private assertValidAppName(app: string): void {
    if (!eosioNameSchema.safeParse(app).success) {
      throw new IntercoopError(IntercoopErrorCode.INTERCOOP_APP_INVALID, `Invalid app name: "${app}"`, {
        retryable: false,
      });
    }
  }

  private localNodeRef(): IntercoopNodeRef {
    return {
      chain_id: config.blockchain.id.toLowerCase(),
      account: config.coopname.toLowerCase(),
    };
  }

  private formatDirectionalEdge(
    link: IntercoopLinkDomainEntity,
    direction: EdgeReserveDirection,
  ): string | null {
    if (!link.peer_chain_id || !link.peer_account) return null;
    const localId = formatNodeId(config.blockchain.id.toLowerCase(), config.coopname.toLowerCase());
    const peerId = formatNodeId(link.peer_chain_id.toLowerCase(), link.peer_account.toLowerCase());
    return direction === EdgeReserveDirection.OUTBOUND ? `${localId}->${peerId}` : `${peerId}->${localId}`;
  }

  private extractOptionalFxQuotes(metadata: Record<string, unknown> | undefined) {
    if (!metadata || !Array.isArray(metadata.fx_quotes)) return undefined;
    const parsed = fxQuoteSchema.array().safeParse(metadata.fx_quotes);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid fx_quotes in reserve metadata: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
        { retryable: false },
      );
    }
    return parsed.data;
  }
}
