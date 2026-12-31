import {
  Controller,
  Get,
  Inject,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
} from '@coopenomics/intercoop';
import { eosioNameSchema } from '@coopenomics/intercoop/schemas';
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { INTERCOOP_SYSTEM_APP } from '~/domain/intercoop/events/intercoop.events';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import { IntercoopExceptionFilter } from '../filters/intercoop-exception.filter';
import {
  IntercoopAuthGuard,
  type AuthenticatedIntercoopPeer,
  type IntercoopAuthenticatedRequest,
} from '../guards/intercoop-auth.guard';
import {
  ChangelogOutboxService,
  type ChangesPageResult,
  type SnapshotResult,
} from '../services/changelog-outbox.service';
import { GraphRouterService } from '../services/graph-router.service';

export const INTERCOOP_SSE_HEARTBEAT_MS = 15_000;
const SSE_DRAIN_BATCH_SIZE = 200;
const MAX_BIGINT_SEQ = 9_223_372_036_854_775_807n; // PostgreSQL BIGINT upper bound

const SYNC_ALLOWED_LINK_STATUSES: ReadonlySet<IntercoopLinkStatus> = new Set([
  IntercoopLinkStatus.ACTIVE,
  IntercoopLinkStatus.DEGRADED,
  IntercoopLinkStatus.PAUSED,
]);

interface SseStreamState {
  closed: boolean;
  draining: boolean;
  pendingDrain: boolean;
  lastSentSeq: bigint;
  allowedApps: string[];
  res: Response;
  cleanup: () => void;
}

/**
 * Контроллер репликации каталогов, статусов и снимков протокола `intercoop` v1
 * (`GET /intercoop/changes`, `GET /intercoop/changes/stream`, `GET /intercoop/snapshot`,
 * FR16, FR17, NFR1, NFR4).
 *
 * Все маршруты защищены криптографической аутентификацией `IntercoopAuthGuard`
 * и возвращают строго типизированные ответы по OpenAPI v1 из `@coopenomics/intercoop`.
 */
@Controller('intercoop')
@UseFilters(IntercoopExceptionFilter)
@UseGuards(IntercoopAuthGuard)
export class IntercoopSyncController {
  constructor(
    private readonly changelogOutbox: ChangelogOutboxService,
    private readonly graphRouter: GraphRouterService,
    @Inject(INTERCOOP_LINK_REPOSITORY) private readonly linkRepo: IntercoopLinkRepository,
  ) {}

  @Get('changes')
  async getChanges(
    @Req() req: IntercoopAuthenticatedRequest,
    @Query('since') rawSince?: string,
    @Query('apps') rawApps?: string,
    @Query('limit') rawLimit?: string,
  ): Promise<ChangesPageResult> {
    const peer = this.requirePeer(req);
    const sinceSeq = this.parseSinceSeq(rawSince);
    const limit = this.parseLimit(rawLimit);
    const allowedApps = await this.resolveAllowedApps(peer, rawApps);

    return this.changelogOutbox.getChanges({
      sinceSeq,
      apps: allowedApps,
      limit,
    });
  }

  @Get('changes/stream')
  async streamChanges(
    @Req() req: IntercoopAuthenticatedRequest,
    @Res() res: Response,
    @Query('since') rawSince?: string,
    @Query('apps') rawApps?: string,
  ): Promise<void> {
    const peer = this.requirePeer(req);
    const sinceSeq = this.parseSinceSeq(rawSince);
    const allowedApps = await this.resolveAllowedApps(peer, rawApps);

    // Проверка устаревшего курсора выполняется ДО отправки SSE-заголовков,
    // чтобы клиент получил чистый HTTP 410 JSON (`INTERCOOP_CURSOR_EXPIRED`).
    await this.changelogOutbox.assertCursorNotExpired(sinceSeq);

    this.initSseResponseHeaders(res);

    const state: SseStreamState = {
      closed: false,
      draining: false,
      pendingDrain: false,
      lastSentSeq: sinceSeq,
      allowedApps,
      res,
      cleanup: () => undefined,
    };

    const allowedSet = new Set(allowedApps);
    const unsubscribe = this.changelogOutbox.subscribeNotifications((event) => {
      if (state.closed || !allowedSet.has(event.app) || event.seq <= state.lastSentSeq) return;
      void this.drainSseStream(state);
    });

    // timing: schedule — периодический SSE heartbeat каждые 15 с по контракту протокола intercoop v1
    const heartbeat = setInterval(() => {
      this.safeSseWrite(state, `: heartbeat ${new Date().toISOString()}\n\n`);
    }, INTERCOOP_SSE_HEARTBEAT_MS);

    state.cleanup = () => {
      if (state.closed) return;
      state.closed = true;
      clearInterval(heartbeat);
      unsubscribe();
    };

    req.on?.('close', state.cleanup);
    res.on?.('close', state.cleanup);

    await this.drainSseStream(state);
  }

  @Get('snapshot')
  async getSnapshot(
    @Req() req: IntercoopAuthenticatedRequest,
    @Query('apps') rawApps?: string,
  ): Promise<SnapshotResult> {
    const peer = this.requirePeer(req);
    const allowedApps = await this.resolveAllowedApps(peer, rawApps);
    const linkState = await this.graphRouter.getLocalLinkState();

    return this.changelogOutbox.getSnapshot({
      apps: allowedApps,
      linkState,
    });
  }

  private initSseResponseHeaders(res: Response): void {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
  }

  private async drainSseStream(state: SseStreamState): Promise<void> {
    if (state.closed) return;
    if (state.draining) {
      state.pendingDrain = true;
      return;
    }
    state.draining = true;
    try {
      do {
        state.pendingDrain = false;
        await this.flushPendingPages(state);
      } while (state.pendingDrain && !state.closed);
    } catch (error: unknown) {
      this.writeSseErrorAndClose(state, error);
    } finally {
      state.draining = false;
    }
  }

  private async flushPendingPages(state: SseStreamState): Promise<void> {
    while (!state.closed) {
      const page = await this.changelogOutbox.getChanges({
        sinceSeq: state.lastSentSeq,
        apps: state.allowedApps,
        limit: SSE_DRAIN_BATCH_SIZE,
      });
      this.writePageEnvelopes(state, page);
      if (!page.has_more) break;
    }
  }

  private writePageEnvelopes(state: SseStreamState, page: ChangesPageResult): void {
    for (const envelope of page.items) {
      if (state.closed) break;
      const envelopeSeq = BigInt(envelope.seq);
      if (envelopeSeq <= state.lastSentSeq) continue;
      if (!this.safeSseWrite(state, `id: ${envelope.seq}\nevent: change\ndata: ${JSON.stringify(envelope)}\n\n`)) {
        break;
      }
      state.lastSentSeq = envelopeSeq;
    }
  }

  private safeSseWrite(state: SseStreamState, chunk: string): boolean {
    if (state.closed) return false;
    try {
      state.res.write(chunk);
      return true;
    } catch {
      state.cleanup();
      return false;
    }
  }

  private writeSseErrorAndClose(state: SseStreamState, error: unknown): void {
    if (state.closed) return;
    const payload =
      error instanceof IntercoopError
        ? error.toPayload()
        : new IntercoopError(
            IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
            error instanceof Error ? error.message : String(error),
            { retryable: true },
          ).toPayload();
    this.safeSseWrite(state, `event: error\ndata: ${JSON.stringify(payload)}\n\n`);
    state.cleanup();
    try {
      state.res.end();
    } catch {
      // Сокет уже закрыт
    }
  }

  private requirePeer(req: IntercoopAuthenticatedRequest): AuthenticatedIntercoopPeer {
    if (!req.intercoopPeer) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Missing authenticated intercoop peer context',
        { retryable: false },
      );
    }
    return req.intercoopPeer;
  }

  private parseSinceSeq(rawSince?: string): bigint {
    if (rawSince === undefined || rawSince === null || rawSince.trim() === '') {
      return 0n;
    }
    const clean = rawSince.trim();
    if (!/^\d+$/.test(clean)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid "since" cursor: expected unsigned integer string, got "${rawSince}"`,
        { retryable: false },
      );
    }
    const parsed = BigInt(clean);
    if (parsed > MAX_BIGINT_SEQ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid "since" cursor: value exceeds BIGINT range`,
        { retryable: false },
      );
    }
    return parsed;
  }

  private parseLimit(rawLimit?: string): number | undefined {
    if (rawLimit === undefined || rawLimit === null || rawLimit.trim() === '') {
      return undefined;
    }
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 500) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid "limit": expected integer 1..500, got "${rawLimit}"`,
        { retryable: false },
      );
    }
    return parsed;
  }

  private async resolveAllowedApps(
    peer: AuthenticatedIntercoopPeer,
    rawApps?: string,
  ): Promise<string[]> {
    const link = await this.requireSyncableLink(peer.edge_key);
    const enabledApps = new Set<string>(link.enabled_apps ?? []);
    const requested = this.splitRequestedApps(rawApps);
    if (requested.length === 0) {
      return [INTERCOOP_SYSTEM_APP, ...enabledApps];
    }

    for (const app of requested) {
      this.assertAppAllowed(app, enabledApps, peer.edge_key);
    }
    return requested;
  }

  private async requireSyncableLink(edgeKey: string): Promise<IntercoopLinkDomainEntity> {
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    if (!link || link.present === false) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND,
        `Federation link ${edgeKey} not found`,
        { retryable: false },
      );
    }
    if (!SYNC_ALLOWED_LINK_STATUSES.has(link.status)) {
      const code =
        link.status === IntercoopLinkStatus.SUSPENDED
          ? IntercoopErrorCode.INTERCOOP_PEER_SUSPENDED
          : IntercoopErrorCode.INTERCOOP_LINK_NOT_ACTIVE;
      throw new IntercoopError(
        code,
        `Link ${edgeKey} cannot serve replication in status ${link.status}`,
        { retryable: false, params: { status: link.status } },
      );
    }
    return link;
  }

  private splitRequestedApps(rawApps?: string): string[] {
    if (!rawApps || rawApps.trim() === '') return [];
    return [
      ...new Set(
        rawApps
          .split(',')
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
  }

  private assertAppAllowed(app: string, enabledApps: Set<string>, edgeKey: string): void {
    if (!eosioNameSchema.safeParse(app).success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_APP_INVALID,
        `Invalid app name in query: "${app}"`,
        { retryable: false },
      );
    }
    if (app !== INTERCOOP_SYSTEM_APP && !enabledApps.has(app)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        `App "${app}" is not enabled on link ${edgeKey}`,
        { retryable: false, params: { app, edge_key: edgeKey } },
      );
    }
  }
}
