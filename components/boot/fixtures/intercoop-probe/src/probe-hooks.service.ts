import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  DOCUMENT_PORT,
  SOVIET_ROBOT_APP_PORT_NAME,
  type IDocumentPort,
  type ISovietRobotPort,
} from '@coopenomics/innercoop';
import {
  IntercoopChangeOp,
  IntercoopError,
  IntercoopErrorCode,
  type ChangelogEnvelope,
  type IIntercoopHooksProvider,
  type IntercoopClearingEventHookPayload,
  type IntercoopClearingEventHookResult,
  type IntercoopRouteCommandPayload,
  type IntercoopRouteCommitPayload,
  type IntercoopRouteCompensatePayload,
  type IntercoopRouteHookPayload,
  type IntercoopRouteHookResult,
  type IntercoopRouteReleasePayload,
  type IntercoopRouteReservePayload,
  type IntercoopRouteTransitCommitPayload,
  type IntercoopSyncHookPayload,
  type IntercoopSyncHookResult,
} from '@coopenomics/intercoop';
import { AppPortsClient, appPort } from '@coopenomics/extension-sdk';
import { IntercoopHooks } from '@coopenomics/extension-sdk/federation';
import { ProbeDatabaseService } from './probe-database.service';

const COOPNAME = (process.env.COOPNAME ?? 'unknown').toLowerCase();

/**
 * Реализация всех 3 входящих хуков `intercoop-hooks` (`onSync`, `onRoute`, `onClearingEvent`)
 * контейнерного тестового приложения `@coopenomics/intercoop-probe` (FR38, 99D-11).
 */
@Injectable()
@IntercoopHooks({ app: 'interprobe', dtoVersions: ['1.0'] })
export class ProbeHooksService implements IIntercoopHooksProvider {
  private readonly sovietRobot: ISovietRobotPort | null;

  constructor(
    private readonly db: ProbeDatabaseService,
    @Optional() @Inject(DOCUMENT_PORT) private readonly documents?: IDocumentPort,
  ) {
    const appPortsUrl = process.env.APP_PORTS_URL;
    const appPortsToken = process.env.APP_PORTS_TOKEN;
    const packageId = process.env.APP_PACKAGE_ID;
    if (appPortsUrl && appPortsToken && packageId) {
      const client = new AppPortsClient({
        baseUrl: appPortsUrl,
        token: appPortsToken,
        packageId,
        timeoutMs: 10_000,
      });
      this.sovietRobot = appPort<ISovietRobotPort>(client, SOVIET_ROBOT_APP_PORT_NAME, [
        'isEnabled',
        'requestDecision',
      ]);
    } else {
      this.sovietRobot = null;
    }
  }

  async onSync(payload: IntercoopSyncHookPayload): Promise<IntercoopSyncHookResult> {
    if (payload.kind === 'change') {
      await this.applyEnvelope(payload.envelope);
      await this.db.recordEvent('onSync.change', {
        seq: payload.envelope.seq,
        origin_coop: payload.envelope.origin_coop,
        origin_chain_id: payload.envelope.origin_chain_id,
        origin_seq: payload.envelope.origin_seq,
        hop_count: payload.envelope.hop_count,
        entity_key: payload.envelope.entity_key,
        op: payload.envelope.op,
        published_at:
          typeof payload.envelope.payload.published_at === 'string'
            ? payload.envelope.payload.published_at
            : payload.envelope.created_at,
        received_at: new Date().toISOString(),
      });
      return { applied: true, applied_count: 1 };
    }

    let appliedCount = 0;
    for (const envelope of payload.items) {
      await this.applyEnvelope(envelope);
      appliedCount += 1;
    }
    await this.db.recordEvent('onSync.snapshot', {
      app: payload.app,
      peer: payload.peer,
      seq: payload.seq,
      applied_count: appliedCount,
      received_at: new Date().toISOString(),
    });
    return { applied: true, applied_count: appliedCount };
  }

  async onRoute(payload: IntercoopRouteHookPayload): Promise<IntercoopRouteHookResult> {
    switch (payload.kind) {
      case 'reserve':
        return this.handleReserve(payload);
      case 'transitCommit':
        return this.handleTransitCommit(payload);
      case 'commit':
        return this.handleCommit(payload);
      case 'release':
        return this.handleRelease(payload);
      case 'compensate':
        return this.handleCompensate(payload);
      case 'command':
        return this.handleCommand(payload);
    }
  }

  async onClearingEvent(
    payload: IntercoopClearingEventHookPayload,
  ): Promise<IntercoopClearingEventHookResult> {
    await this.db.recordEvent(`onClearingEvent.${payload.kind}`, {
      ...payload,
      received_at: new Date().toISOString(),
    });
    return { acknowledged: true };
  }

  private async applyEnvelope(envelope: ChangelogEnvelope): Promise<void> {
    if (envelope.op === IntercoopChangeOp.DELETE) {
      await this.db.deleteItem(envelope.entity_key);
      return;
    }
    const data = envelope.payload;
    const qty = Number(data.available_qty ?? 0);
    await this.db.upsertItem({
      item_key: envelope.entity_key,
      origin_chain_id: envelope.origin_chain_id,
      origin_coop: envelope.origin_coop,
      title: String(data.title ?? envelope.entity_key),
      category: String(data.category ?? 'general').toLowerCase(),
      price_amount: String(data.price_amount ?? '0.0000'),
      price_unit: String(data.price_unit ?? 'RUB'),
      available_qty: Number.isFinite(qty) ? Math.max(0, Math.trunc(qty)) : 0,
      is_local: false,
      published_at:
        typeof data.published_at === 'string' ? data.published_at : envelope.created_at,
    });
  }

  private async handleReserve(
    payload: IntercoopRouteReservePayload,
  ): Promise<IntercoopRouteHookResult> {
    const qty = Math.max(1, Math.trunc(Number(payload.qty)));
    const outcome = await this.db.atomicReserve({
      hold_id: payload.hold_id,
      item_key: payload.resource_key,
      qty,
      route_nodes: payload.route_nodes,
      route_length: payload.route_length,
    });

    await this.db.recordEvent('onRoute.reserve', {
      hold_id: payload.hold_id,
      resource_key: payload.resource_key,
      qty,
      reserved: outcome.reserved,
      already_exists: outcome.alreadyExists,
      available_after: outcome.availableAfter,
      duration_ms: outcome.durationMs,
      route_length: payload.route_length,
    });

    if (!outcome.reserved) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE,
        `Resource ${payload.resource_key} has insufficient quantity for qty=${qty}`,
        { httpStatus: 409, retryable: false, params: { resource_key: payload.resource_key } },
      );
    }

    return {
      ok: true,
      data: {
        owner_coop: COOPNAME,
        resource_key: payload.resource_key,
        available_after: outcome.availableAfter,
        serialize_ms: Number(outcome.durationMs.toFixed(3)),
      },
    };
  }

  private async handleTransitCommit(
    payload: IntercoopRouteTransitCommitPayload,
  ): Promise<IntercoopRouteHookResult> {
    let robotOutcome = 'not_configured';
    if (this.sovietRobot) {
      try {
        const enabled = await this.sovietRobot.isEnabled();
        if (enabled) {
          const decision = await this.sovietRobot.requestDecision({
            coopname: COOPNAME,
            decision_id: 1,
            decision_type: 'intercoop_transit',
            decision_hash: payload.document_hash ?? payload.hold_id,
            username: payload.from_peer.account,
          });
          robotOutcome = decision.outcome;
        } else {
          robotOutcome = 'disabled';
        }
      } catch (err) {
        robotOutcome = `error:${err instanceof Error ? err.message : String(err)}`;
      }
    }

    let fetchedDocHash: string | null = null;
    if (payload.document_hash && this.documents?.fetchFromPeer) {
      try {
        const bundle = await this.documents.fetchFromPeer(payload.from_peer, payload.document_hash);
        fetchedDocHash = bundle.doc_hash;
      } catch {
        // Если документ не был предварительно загружен — транзит продолжает без падения.
      }
    }

    await this.db.recordTransitCommit({
      hold_id: payload.hold_id,
      route_nodes: payload.route_nodes,
      route_length: payload.route_length,
      proof: payload.proof,
      document_hash: payload.document_hash,
      soviet_robot_outcome: robotOutcome,
    });

    await this.db.recordEvent('onRoute.transitCommit', {
      hold_id: payload.hold_id,
      from_peer: payload.from_peer,
      to_peer: payload.to_peer,
      route_nodes: payload.route_nodes,
      route_length: payload.route_length,
      document_hash: payload.document_hash ?? null,
      fetched_doc_hash: fetchedDocHash,
      soviet_robot_outcome: robotOutcome,
    });

    return {
      ok: true,
      data: {
        transit_coop: COOPNAME,
        soviet_robot_outcome: robotOutcome,
        route_length: payload.route_length,
        ...(fetchedDocHash ? { fetched_doc_hash: fetchedDocHash } : {}),
      },
    };
  }

  private async handleCommit(
    payload: IntercoopRouteCommitPayload,
  ): Promise<IntercoopRouteHookResult> {
    const hold = await this.db.commitTargetHold({
      hold_id: payload.hold_id,
      proof: payload.proof,
      document_hash: payload.document_hash,
    });
    if (!hold) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_HOLD_EXPIRED,
        `Target hold ${payload.hold_id} is missing or expired`,
        { httpStatus: 409, retryable: false, params: { hold_id: payload.hold_id } },
      );
    }

    await this.db.recordEvent('onRoute.commit', {
      hold_id: payload.hold_id,
      item_key: hold.item_key,
      qty: hold.qty,
      route_nodes: payload.route_nodes,
      route_length: payload.route_length,
      document_hash: payload.document_hash ?? null,
      statement_1110: payload.proof.statement_1110 ?? null,
    });

    return {
      ok: true,
      data: {
        target_coop: COOPNAME,
        item_key: hold.item_key,
        qty: hold.qty,
        route_length: payload.route_length,
      },
    };
  }

  private async handleRelease(
    payload: IntercoopRouteReleasePayload,
  ): Promise<IntercoopRouteHookResult> {
    const released = await this.db.releaseHold(payload.hold_id);
    await this.db.recordEvent('onRoute.release', {
      hold_id: payload.hold_id,
      reason: payload.reason ?? null,
      released,
    });
    return { ok: true, data: { released } };
  }

  private async handleCompensate(
    payload: IntercoopRouteCompensatePayload,
  ): Promise<IntercoopRouteHookResult> {
    await this.db.compensateHold(payload.hold_id, payload.reason_code, payload.message);
    await this.db.recordEvent('onRoute.compensate', {
      hold_id: payload.hold_id,
      reason_code: payload.reason_code,
      message: payload.message,
      share_contribution_refunded: true,
      member_notified: true,
    });
    return {
      ok: true,
      data: {
        compensated_by: COOPNAME,
        share_contribution_refunded: true,
      },
    };
  }

  private async handleCommand(
    payload: IntercoopRouteCommandPayload,
  ): Promise<IntercoopRouteHookResult> {
    await this.db.recordEvent('onRoute.command', {
      command_id: payload.command_id,
      command_type: payload.command_type,
      sender: payload.sender,
      route_length: payload.route_length,
      payload: payload.payload,
    });
    return {
      ok: true,
      data: {
        handled_by: COOPNAME,
        command_id: payload.command_id,
        command_type: payload.command_type,
        route_length: payload.route_length,
        echo: payload.payload,
      },
    };
  }
}
