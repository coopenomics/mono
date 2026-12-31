import { Inject, Injectable } from '@nestjs/common';
import {
  assertNoPersonalData,
  FEDERATION_DTO_VERSION_RE,
  IntercoopError,
  IntercoopErrorCode,
  type FederationPeerInfo,
  type IFederationSyncPort,
  type ListFederationPeersInput,
  type PublishFederationChangeInput,
  type PublishFederationChangeResult,
} from '@coopenomics/intercoop';
import { eosioNameSchema, intercoopChangeOpSchema } from '@coopenomics/intercoop/schemas';
import config from '~/config/config';
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_PEER_CURSOR_REPOSITORY,
  type IntercoopPeerCursorItem,
  type IntercoopPeerCursorRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { ChangelogOutboxService } from '../services/changelog-outbox.service';
import { PeerConsumerService } from '../services/peer-consumer.service';

/**
 * Адаптер исходящего порта `FEDERATION_SYNC_PORT` (`federation.sync`, FR38).
 *
 * Реализует `publishChange` (transactional outbox `intercoop_changelog` + `pg_notify`)
 * и `listPeers` (список прямых соседей федерации с фильтрацией по приложению/статусу
 * и задержкой синхронизации `lag_seconds`). Подключается в `InnercoopBridgeModule`.
 */
@Injectable()
export class FederationSyncPortAdapter implements IFederationSyncPort {
  constructor(
    private readonly changelogOutbox: ChangelogOutboxService,
    @Inject(INTERCOOP_LINK_REPOSITORY)
    private readonly linkRepo: IntercoopLinkRepository,
    @Inject(INTERCOOP_PEER_CURSOR_REPOSITORY)
    private readonly cursorRepo: IntercoopPeerCursorRepository,
    private readonly peerConsumer: PeerConsumerService,
  ) {}

  async publishChange(input: PublishFederationChangeInput): Promise<PublishFederationChangeResult> {
    this.validatePublishInput(input);

    const envelope = await this.changelogOutbox.publishLocal({
      app: input.app,
      entity_type: input.entity_type,
      entity_key: input.entity_key,
      op: input.op,
      dto_version: input.dto_version,
      payload: input.payload,
      proof: input.proof ?? null,
    });

    return {
      seq: envelope.seq,
      payload_hash: envelope.payload_hash,
      created_at: envelope.created_at,
    };
  }

  async listPeers(input?: ListFederationPeersInput): Promise<FederationPeerInfo[]> {
    const links = await this.loadCandidateLinks(input);
    const cursors = await this.cursorRepo.findAll();
    const latestSyncMsByEdge = this.buildLatestSyncMap(cursors);
    const nowMs = Date.now();

    const peers: FederationPeerInfo[] = [];
    for (const link of links) {
      const info = this.toPeerInfo(link, input?.app, latestSyncMsByEdge, nowMs);
      if (info) peers.push(info);
    }
    return peers;
  }

  private validatePublishInput(input: PublishFederationChangeInput): void {
    if (!input || typeof input !== 'object') {
      this.invalidPayload('publishChange input must be an object');
    }
    this.validatePublishIdentity(input);
    this.validatePublishPayload(input);
  }

  private validatePublishIdentity(input: PublishFederationChangeInput): void {
    if (!eosioNameSchema.safeParse(input.app).success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_APP_INVALID,
        `Invalid federation app name: "${String(input.app)}"`,
        { retryable: false },
      );
    }
    if (!intercoopChangeOpSchema.safeParse(input.op).success) {
      this.invalidPayload(`Invalid changelog operation: "${String(input.op)}"`);
    }
    if (!FEDERATION_DTO_VERSION_RE.test(String(input.dto_version ?? ''))) {
      this.invalidPayload(`Invalid dto_version: "${String(input.dto_version)}"`);
    }
  }

  private validatePublishPayload(input: PublishFederationChangeInput): void {
    if (!this.isPlainRecord(input.payload)) {
      this.invalidPayload('publishChange payload must be a JSON object');
    }
    if (input.proof !== undefined && input.proof !== null && !this.isPlainRecord(input.proof)) {
      this.invalidPayload('publishChange proof must be a JSON object or null');
    }
    assertNoPersonalData(input.payload, `federation.sync.publishChange(${input.app})`);
    if (input.proof) {
      assertNoPersonalData(input.proof, `federation.sync.publishChange(${input.app}).proof`);
    }
  }

  private invalidPayload(message: string): never {
    throw new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, message, {
      retryable: false,
    });
  }

  private isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  private loadCandidateLinks(input?: ListFederationPeersInput): Promise<IntercoopLinkDomainEntity[]> {
    if (input?.statuses && input.statuses.length > 0) {
      return this.linkRepo.findByStatuses(config.coopname, input.statuses);
    }
    return this.linkRepo.findAllByCoopname(config.coopname);
  }

  private buildLatestSyncMap(cursors: IntercoopPeerCursorItem[]): Map<string, number> {
    const map = new Map<string, number>();
    for (const cursor of cursors) {
      if (!cursor.last_sync_at) continue;
      const edgeKey = cursor.edge_key.toLowerCase();
      const ts = cursor.last_sync_at.getTime();
      const prev = map.get(edgeKey);
      if (prev === undefined || ts > prev) {
        map.set(edgeKey, ts);
      }
    }
    return map;
  }

  private toPeerInfo(
    link: IntercoopLinkDomainEntity,
    appFilter: string | undefined,
    latestSyncMsByEdge: Map<string, number>,
    nowMs: number,
  ): FederationPeerInfo | null {
    const identity = this.extractPeerIdentity(link);
    if (!identity) return null;

    const enabledApps = [...(link.enabled_apps ?? [])];
    if (appFilter && !enabledApps.includes(appFilter)) return null;

    const lagSeconds = this.resolvePeerLagSeconds(identity.edgeKey, latestSyncMsByEdge, nowMs);

    return {
      edge_key: identity.edgeKey,
      peer: {
        chain_id: identity.chainId,
        account: identity.account,
      },
      status: link.status,
      enabled_apps: [...new Set(enabledApps)],
      protocol_min: link.protocol_min ?? 1,
      protocol_max: link.protocol_max ?? 1,
      ...(lagSeconds !== undefined ? { lag_seconds: lagSeconds } : {}),
    };
  }

  private extractPeerIdentity(
    link: IntercoopLinkDomainEntity,
  ): { edgeKey: string; chainId: string; account: string } | null {
    if (link.present === false) return null;
    if (!link.edge_key || !link.peer_chain_id || !link.peer_account) return null;
    return {
      edgeKey: link.edge_key.toLowerCase(),
      chainId: link.peer_chain_id.toLowerCase(),
      account: link.peer_account.toLowerCase(),
    };
  }

  private resolvePeerLagSeconds(
    edgeKey: string,
    latestSyncMsByEdge: Map<string, number>,
    nowMs: number,
  ): number | undefined {
    const liveLag = this.peerConsumer.getPeerLagSeconds(edgeKey, nowMs);
    if (liveLag !== undefined) return liveLag;

    const dbSyncMs = latestSyncMsByEdge.get(edgeKey);
    if (dbSyncMs === undefined) return undefined;
    return Math.max(0, Math.floor((nowMs - dbSyncMs) / 1000));
  }
}
