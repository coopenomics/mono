import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { z } from 'zod';
import {
  assertNoPersonalData,
  edgeKeyOf,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  normalizeChainId,
  normalizeCoopAccount,
} from '@coopenomics/intercoop';
import {
  linkAcceptRequestSchema,
  linkAppEnableRequestSchema,
  linkGovernanceActionRequestSchema,
  linkProposeRequestSchema,
  linkStatusResponseSchema,
} from '@coopenomics/intercoop/schemas';
import { IntercoopContract, WalletContract } from 'cooptypes';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { BLOCKCHAIN_PORT, type BlockchainPort } from '~/domain/common/ports/blockchain.port';
import {
  INTERCOOP_LINK_CHANGED_EVENT,
  type IntercoopLinkChangedEvent,
} from '~/domain/intercoop/events/intercoop.events';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import { VAULT_DOMAIN_SERVICE, type VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import { wifPermissions } from '~/domain/vault/types/vault.types';
import { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';
import type { AuthenticatedIntercoopPeer } from '../guards/intercoop-auth.guard';
import { DiscoveryAttestationService, type MutualMembershipCheckResult } from './discovery-attestation.service';

export enum IntercoopGovernanceAction {
  PAUSE = 'pause',
  RESUME = 'resume',
  SUSPEND = 'suspend',
}

export type LinkStatusResponse = z.infer<typeof linkStatusResponseSchema>;

/**
 * Сервис управления жизненным циклом двухуровневой федеративной связи
 * (FR2–FR8, FR13–FR14).
 *
 * Обслуживает межузловые эндпоинты `POST /intercoop/link/{propose,accept,app-enable,pause,resume,suspend}`,
 * проверяет криптографическую принадлежность отправителя, аттестацию Уровня 1 и 2,
 * взаимное членство кооперативов в одной или разных подсетях и подписание оферты ЦПП.
 */
@Injectable()
export class IntercoopLinkService {
  constructor(
    @Inject(INTERCOOP_LINK_REPOSITORY) private readonly linkRepo: IntercoopLinkRepository,
    private readonly attestation: DiscoveryAttestationService,
    private readonly multiChainClient: MultiChainReadClient,
    @Inject(BLOCKCHAIN_PORT) private readonly blockchain: BlockchainPort,
    @Inject(VAULT_DOMAIN_SERVICE) private readonly vault: VaultDomainService,
    private readonly logger: WinstonLoggerService,
    @Optional()
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2 | null = null,
  ) {
    this.logger.setContext(IntercoopLinkService.name);
  }

  /** Входящее предложение установления федеративной связи (Уровень 1). */
  async handlePropose(peer: AuthenticatedIntercoopPeer, rawBody: unknown): Promise<LinkStatusResponse> {
    assertNoPersonalData(rawBody, 'POST /intercoop/link/propose');
    const body = this.parseStrict(linkProposeRequestSchema, rawBody);

    this.assertPeerMatches(peer, body.initiator.chain_id, body.initiator.account);
    if (body.protocol_min > body.protocol_max) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PROTOCOL_RANGE,
        'protocol_min must be <= protocol_max',
        { retryable: false },
      );
    }

    // Обязательная локальная аттестация Уровня 1 перед принятием предложения (FR10–FR12)
    const level1 = await this.attestation.attestPeerLevel1({
      peerChainId: peer.chain_id,
      peerRpcUrl: body.public_rpc_url,
      manifestMode: body.manifest_mode,
      manifestHash: body.manifest_hash,
      protocolMin: body.protocol_min,
      protocolMax: body.protocol_max,
    });
    if (!level1.ok) {
      throw new IntercoopError(
        level1.reasonCode ?? IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED,
        'Level 1 contract attestation failed for peer proposal',
        { retryable: false, params: level1.details },
      );
    }

    const existing = await this.linkRepo.findByEdgeKey(peer.edge_key);
    if (existing) {
      // Обновляем URL/RPC только для неподтверждённой или закрытой связи: на уже
      // действующем ребре повторный /propose не должен подменять сохранённый RPC.
      if (existing.present === false || existing.status === IntercoopLinkStatus.PROPOSED) {
        await this.linkRepo.updateOffchainMeta(peer.edge_key, {
          endpoint_url: body.endpoint_url,
          peer_rpc_url: body.public_rpc_url,
          last_attested_at: new Date(),
        });
      }
      const status = existing.present === false ? IntercoopLinkStatus.PROPOSED : existing.status;
      return this.buildStatusResponse(peer.edge_key, status, existing.enabled_apps ?? []);
    }

    // Сохраняем предварительные метаданные и проверяем состояние взаимного членства
    // (в одной или разных подсетях) — Совет кооператива утверждает вход на шаге accept.
    const membership = await this.attestation.checkMutualMembership(
      peer.chain_id,
      peer.account,
      body.public_rpc_url,
    );
    this.logger.log(
      `Received intercoop link proposal from ${peer.chain_id}:${peer.account} (mutualMembership=${membership.isMutual}, sameChain=${membership.sameChain})`,
    );

    return this.buildStatusResponse(peer.edge_key, IntercoopLinkStatus.PROPOSED, []);
  }

  /** Входящее подтверждение федеративной связи после решения Совета партнёра. */
  async handleAccept(peer: AuthenticatedIntercoopPeer, rawBody: unknown): Promise<LinkStatusResponse> {
    assertNoPersonalData(rawBody, 'POST /intercoop/link/accept');
    const body = this.parseStrict(linkAcceptRequestSchema, rawBody);

    this.assertPeerMatches(peer, body.accepter.chain_id, body.accepter.account);
    this.assertEdgeKeyMatches(peer, body.edge_key);

    const link = await this.requireLink(peer.edge_key);
    const membership = await this.attestation.checkMutualMembership(
      peer.chain_id,
      peer.account,
      link.peer_rpc_url ?? undefined,
    );
    if (!membership.isMutual) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_MEMBERSHIP_REQUIRED,
        'Mutual cooperative membership is required before activating link',
        { retryable: false, params: { ...membership } },
      );
    }

    // Проверяем зеркальную запись ребра в цепи партнёра (O(1) по edgeIdOf + 256-bit сверка)
    const mirrorEdgeKey = edgeKeyOf(config.blockchain.id, config.coopname);
    const peerChainRow = await this.multiChainClient.getLinkRow(
      peer.chain_id,
      peer.account,
      mirrorEdgeKey,
      link.peer_rpc_url ?? undefined,
    );
    if (!peerChainRow) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND,
        'Peer on-chain intercoop::links record not found',
        { retryable: false },
      );
    }
    if (Number(peerChainRow.status) !== IntercoopContract.LinkStatus.ACTIVE) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS,
        `Peer on-chain link is not ACTIVE (status=${peerChainRow.status})`,
        { retryable: false, params: { peer_status: peerChainRow.status } },
      );
    }

    return this.buildStatusResponse(peer.edge_key, link.status, link.enabled_apps ?? []);
  }

  /** Подключение и аттестация прикладного приложения на ребре (Уровень 2, FR13). */
  async handleAppEnable(peer: AuthenticatedIntercoopPeer, rawBody: unknown): Promise<LinkStatusResponse> {
    assertNoPersonalData(rawBody, 'POST /intercoop/link/app-enable');
    const body = this.parseStrict(linkAppEnableRequestSchema, rawBody);

    this.assertEdgeKeyMatches(peer, body.edge_key);
    const link = await this.requireLink(peer.edge_key);

    if (link.status !== IntercoopLinkStatus.ACTIVE) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LINK_NOT_ACTIVE,
        `Link must be ACTIVE to enable app (current: ${link.status})`,
        { retryable: false, params: { status: link.status } },
      );
    }

    if (!link.peer_rpc_url) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        'Peer RPC URL is not configured on link',
        { retryable: false },
      );
    }

    // 1. Аттестация Уровня 2: хэши контрактов приложения + совместимая версия DTO
    const level2 = await this.attestation.attestPeerLevel2App({
      peerChainId: peer.chain_id,
      peerRpcUrl: link.peer_rpc_url,
      app: body.app,
      peerDtoVersions: [body.dto_version],
      manifestMode: link.manifest_mode ?? IntercoopManifestMode.ANO_SIGNED,
      manifestHash: link.manifest_hash ?? '',
    });
    if (!level2.ok) {
      throw new IntercoopError(
        level2.reasonCode ?? IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        `Level 2 attestation failed for app ${body.app}`,
        { retryable: false, params: level2.details },
      );
    }

    // 2. Проверка подписания оферты ЦПП подключаемого приложения организацией-партнёром (FR13)
    const offerSigned = await this.verifyProgramOfferSigned(peer.account, body.offer_doc_hash);
    if (!offerSigned) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_REQUIRED,
        `Signed program offer document (${body.offer_doc_hash}) not found for peer ${peer.account}`,
        { retryable: false, params: { app: body.app, offer_doc_hash: body.offer_doc_hash } },
      );
    }

    const enabledApps = new Set(link.enabled_apps ?? []);
    if (!enabledApps.has(body.app)) {
      await this.submitEnableApp(peer.edge_key, body.app);
      enabledApps.add(body.app);
      this.emitLinkChanged({
        coopname: config.coopname,
        edge_key: peer.edge_key,
        previous_status: link.status,
        status: link.status,
        enabled_apps: [...enabledApps],
        changed_at: new Date().toISOString(),
      });
    }

    return this.buildStatusResponse(peer.edge_key, link.status, [...enabledApps]);
  }

  /** Обработка уведомлений об управляемых Советом переходах `pause` / `resume` / `suspend` (FR7–FR8). */
  async handleGovernanceAction(
    peer: AuthenticatedIntercoopPeer,
    action: IntercoopGovernanceAction,
    rawBody: unknown,
  ): Promise<LinkStatusResponse> {
    assertNoPersonalData(rawBody, `POST /intercoop/link/${action}`);
    const body = this.parseStrict(linkGovernanceActionRequestSchema, rawBody);

    this.assertEdgeKeyMatches(peer, body.edge_key);
    const link = await this.requireLink(peer.edge_key);

    this.assertValidGovernanceTransition(link.status, action);

    const targetStatus =
      action === IntercoopGovernanceAction.PAUSE
        ? IntercoopLinkStatus.PAUSED
        : action === IntercoopGovernanceAction.RESUME
          ? IntercoopLinkStatus.ACTIVE
          : IntercoopLinkStatus.SUSPENDED;

    this.logger.log(
      `Governance transition "${action}" received from ${peer.account} for edge ${peer.edge_key} (decision=${body.decision_doc_hash})`,
    );

    this.emitLinkChanged({
      coopname: config.coopname,
      edge_key: peer.edge_key,
      previous_status: link.status,
      status: targetStatus,
      enabled_apps: link.enabled_apps ?? [],
      changed_at: new Date().toISOString(),
    });

    return this.buildStatusResponse(peer.edge_key, targetStatus, link.enabled_apps ?? []);
  }

  /**
   * Проверка взаимного членства и возврат перечня недостающих шагов вступления
   * (поддерживает кооперативы как в одной подсети COOPOS, так и в разных подсетях, FR3).
   */
  async verifyOrPrepareMutualMembership(
    peerChainId: string,
    peerAccount: string,
    peerRpcUrl?: string,
  ): Promise<
    MutualMembershipCheckResult & {
      requiredActions: Array<'join_peer_as_organization' | 'accept_peer_as_organization'>;
    }
  > {
    const check = await this.attestation.checkMutualMembership(peerChainId, peerAccount, peerRpcUrl);
    const requiredActions: Array<'join_peer_as_organization' | 'accept_peer_as_organization'> = [];
    if (!check.localIsMemberAtPeer) requiredActions.push('join_peer_as_organization');
    if (!check.peerIsMemberLocally) requiredActions.push('accept_peer_as_organization');
    return { ...check, requiredActions };
  }

  /**
   * Проверяет, подписана ли организацией-партнёром оферта ЦПП (`wallet::users.programs[]`)
   * по хэшу документа `offerDocHash` (FR13). Программные соглашения (ЦПП) живут
   * именно в `wallet::users`, а не в `soviet::agreements3`.
   */
  async verifyProgramOfferSigned(peerAccount: string, offerDocHash: string): Promise<boolean> {
    const normalizedHash = offerDocHash.trim().toLowerCase();
    const normalizedPeer = peerAccount.trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(normalizedHash)) return false;

    const result = await this.multiChainClient.getTableRows<WalletContract.Tables.Users.IUser>(
      config.blockchain.id,
      {
        code: WalletContract.contractName.production,
        scope: config.coopname,
        table: WalletContract.Tables.Users.tableName,
        lower_bound: normalizedPeer,
        upper_bound: normalizedPeer,
        index_position: 'primary',
        key_type: 'name',
        limit: 1,
      },
    );

    const row = result.rows[0];
    if (!row || String(row.username ?? '').toLowerCase() !== normalizedPeer) return false;
    return (row.programs ?? []).some(
      (program) => String(program?.doc_hash ?? '').toLowerCase() === normalizedHash,
    );
  }

  private async submitEnableApp(edgeKey: string, app: string): Promise<void> {
    const wif = await this.vault.getWif(config.coopname, wifPermissions.Active);
    if (!wif) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
        `Missing active WIF in vault for ${config.coopname}`,
        { retryable: false },
      );
    }

    this.blockchain.initialize(config.coopname, wif);
    await this.blockchain.transact({
      account: IntercoopContract.contractName.production,
      name: IntercoopContract.Actions.EnableApp.actionName,
      authorization: [{ actor: config.coopname, permission: 'active' }],
      data: {
        coopname: config.coopname,
        edge_key: edgeKey,
        app,
      } satisfies IntercoopContract.Actions.EnableApp.IEnableApp,
    });
  }

  private async requireLink(edgeKey: string) {
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    if (!link || link.present === false) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND,
        `Federation link ${edgeKey} not found`,
        { retryable: false },
      );
    }
    return link;
  }

  private assertPeerMatches(peer: AuthenticatedIntercoopPeer, chainId: string, account: string): void {
    if (
      normalizeChainId(chainId) !== peer.chain_id ||
      normalizeCoopAccount(account) !== peer.account
    ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PEER,
        'Payload peer identity does not match authenticated X-Chain/X-Coop headers',
        { retryable: false },
      );
    }
  }

  private assertEdgeKeyMatches(peer: AuthenticatedIntercoopPeer, edgeKey: string): void {
    if (edgeKey.trim().toLowerCase() !== peer.edge_key) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PEER,
        'Payload edge_key does not match authenticated peer edge_key',
        { retryable: false },
      );
    }
  }

  private assertValidGovernanceTransition(current: IntercoopLinkStatus, action: IntercoopGovernanceAction): void {
    if (action === IntercoopGovernanceAction.PAUSE) {
      if (current !== IntercoopLinkStatus.ACTIVE && current !== IntercoopLinkStatus.DEGRADED) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS,
          `Cannot pause link from status ${current}`,
          { retryable: false },
        );
      }
      return;
    }

    if (action === IntercoopGovernanceAction.RESUME) {
      if (current !== IntercoopLinkStatus.PAUSED) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS,
          `Cannot resume link from status ${current}`,
          { retryable: false },
        );
      }
      return;
    }

    // suspend (совпадает с контрактом proposesusp.cpp: только ACTIVE, DEGRADED или PAUSED)
    const suspendable =
      current === IntercoopLinkStatus.ACTIVE ||
      current === IntercoopLinkStatus.DEGRADED ||
      current === IntercoopLinkStatus.PAUSED;
    if (!suspendable) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS,
        `Cannot suspend link from status ${current}`,
        { retryable: false },
      );
    }
  }

  private parseStrict<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ message?: string }> } } }, raw: unknown): T {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid request payload: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
        { retryable: false },
      );
    }
    return parsed.data;
  }

  private emitLinkChanged(payload: IntercoopLinkChangedEvent): void {
    this.eventEmitter?.emit(INTERCOOP_LINK_CHANGED_EVENT, payload);
  }

  private buildStatusResponse(
    edgeKey: string,
    status: IntercoopLinkStatus,
    enabledApps: string[],
  ): LinkStatusResponse {
    return linkStatusResponseSchema.parse({
      edge_key: edgeKey.toLowerCase(),
      status,
      enabled_apps: enabledApps,
    });
  }
}
