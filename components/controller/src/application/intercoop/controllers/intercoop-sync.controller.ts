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

const SYNC_ALLOWED_LINK_STATUSES: ReadonlySet<IntercoopLinkStatus> = new Set([
  IntercoopLinkStatus.ACTIVE,
  IntercoopLinkStatus.DEGRADED,
  IntercoopLinkStatus.PAUSED,
]);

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

    const allowedSet = new Set(allowedApps);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let draining = false;
    let pendingDrain = false;
    let lastSentSeq = sinceSeq;

    const drain = async (): Promise<void> => {
      if (closed) return;
      if (draining) {
        pendingDrain = true;
        return;
      }
      draining = true;
      try {
        do {
          pendingDrain = false;
          while (!closed) {
            const page = await this.changelogOutbox.getChanges({
              sinceSeq: lastSentSeq,
              apps: allowedApps,
              limit: SSE_DRAIN_BATCH_SIZE,
            });
            for (const envelope of page.items) {
              if (closed) break;
              const envelopeSeq = BigInt(envelope.seq);
              if (envelopeSeq <= lastSentSeq) continue;
              res.write(`id: ${envelope.seq}\nevent: change\ndata: ${JSON.stringify(envelope)}\n\n`);
              lastSentSeq = envelopeSeq;
            }
            if (!page.has_more) break;
          }
        } while (pendingDrain && !closed);
      } catch (error: unknown) {
        if (!closed) {
          const payload =
            error instanceof IntercoopError
              ? error.toPayload()
              : new IntercoopError(
                  IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
                  error instanceof Error ? error.message : String(error),
                  { retryable: true },
                ).toPayload();
          res.write(`event: error\ndata: ${JSON.stringify(payload)}\n\n`);
          cleanup();
          res.end();
        }
      } finally {
        draining = false;
      }
    };

    const unsubscribe = this.changelogOutbox.subscribeNotifications((event) => {
      if (closed) return;
      if (!allowedSet.has(event.app)) return;
      if (event.seq <= lastSentSeq) return;
      void drain();
    });

    // timing: schedule — периодический SSE heartbeat каждые 15 с по контракту протокола intercoop v1
    const heartbeat = setInterval(() => {
      if (!closed) {
        res.write(`: heartbeat ${new Date().toISOString()}\n\n`);
      }
    }, INTERCOOP_SSE_HEARTBEAT_MS);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
    };

    req.on?.('close', cleanup);
    res.on?.('close', cleanup);

    await drain();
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
    return BigInt(clean);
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
    const link = await this.linkRepo.findByEdgeKey(peer.edge_key);
    if (!link || link.present === false) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND,
        `Federation link ${peer.edge_key} not found`,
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
        `Link ${peer.edge_key} cannot serve replication in status ${link.status}`,
        { retryable: false, params: { status: link.status } },
      );
    }

    const enabledApps = new Set<string>(link.enabled_apps ?? []);
    if (!rawApps || rawApps.trim() === '') {
      return [INTERCOOP_SYSTEM_APP, ...enabledApps];
    }

    const requested = [
      ...new Set(
        rawApps
          .split(',')
          .map((item) => item.trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
    if (requested.length === 0) {
      return [INTERCOOP_SYSTEM_APP, ...enabledApps];
    }

    for (const app of requested) {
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
          `App "${app}" is not enabled on link ${peer.edge_key}`,
          { retryable: false, params: { app, edge_key: peer.edge_key } },
        );
      }
    }

    return requested;
  }
}
