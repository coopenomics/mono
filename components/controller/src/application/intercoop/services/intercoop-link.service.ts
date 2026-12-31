import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { z } from 'zod';
import {
  assertNoPersonalData,
  edgeKeyOf,
  IntercoopDocumentFormatVersion,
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
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import {
  INTERCOOP_LINK_CHANGED_EVENT,
  type IntercoopLinkChangedEvent,
} from '~/domain/intercoop/events/intercoop.events';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_HOLD_REPOSITORY,
  INTERCOOP_RECONCILIATION_REPOSITORY,
  type IntercoopHoldRepository,
  type IntercoopReconciliationRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { VAULT_DOMAIN_SERVICE, type VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import { wifPermissions } from '~/domain/vault/types/vault.types';
import {
  formatMinorUnitsToDecimal,
  formatMoneyAmountToAsset,
  parseAssetToMinorUnits,
} from '~/infrastructure/intercoop/math/intercoop-clearing-math.util';
import { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';
import type { AuthenticatedIntercoopPeer } from '../guards/intercoop-auth.guard';
import { DiscoveryAttestationService, type MutualMembershipCheckResult } from './discovery-attestation.service';
import {
  DocumentBundleService,
  type BuiltSignedChainDocument,
} from './document-bundle.service';

export enum IntercoopGovernanceAction {
  PAUSE = 'pause',
  RESUME = 'resume',
  SUSPEND = 'suspend',
}

export type LinkStatusResponse = z.infer<typeof linkStatusResponseSchema>;

export interface ProposeLinkOnChainInput {
  username: string;
  peerChainId: string;
  peerAccount: string;
  endpointUrl: string;
  peerRpcUrl: string;
  manifestMode: IntercoopManifestMode;
  manifestHash: string;
  protocolMin: number;
  protocolMax: number;
  openBalanceLimitAmount: string;
  accountingUnit: string;
  statementDocHash?: string | null;
}

export interface GovernanceActionOnChainInput {
  username: string;
  edgeKey: string;
  reason?: string | null;
  statementDocHash?: string | null;
}

export interface LinkGovernanceSummary {
  edge_key: string;
  status: IntercoopLinkStatus;
  active_holds_count: number;
  outbound_balance: string;
  inbound_balance: string;
  net_balance: string;
  unit: string;
  has_unresolved_mismatch: boolean;
  can_close_link: boolean;
}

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
    @Optional()
    @Inject(DocumentBundleService)
    private readonly documentBundleService: DocumentBundleService | null = null,
    @Optional()
    @Inject(INTERCOOP_HOLD_REPOSITORY)
    private readonly holdRepo: IntercoopHoldRepository | null = null,
    @Optional()
    @Inject(INTERCOOP_RECONCILIATION_REPOSITORY)
    private readonly reconciliationRepo: IntercoopReconciliationRepository | null = null,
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
    const ready = this.assertLinkReadyForApp(link);
    await this.assertAppEnableAllowed({
      peerChainId: ready.peerChainId,
      peerAccount: ready.peerAccount,
      peerRpcUrl: ready.peerRpcUrl,
      app: body.app,
      dtoVersion: body.dto_version,
      offerDocHash: body.offer_doc_hash,
      manifestMode: link.manifest_mode,
      manifestHash: link.manifest_hash,
    });
    return this.persistEnabledApp(peer.edge_key, link, body.app);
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

  /**
   * Сводка открытых операций, сальдо и условий закрытия ребра перед вынесением
   * паузы или выхода на голосование Совета (FR7, FR8).
   */
  async getGovernanceSummary(edgeKeyRaw: string): Promise<LinkGovernanceSummary> {
    const edgeKey = edgeKeyRaw.trim().toLowerCase();
    const link = await this.requireLink(edgeKey);
    const [activeHoldsCount, hasMismatch] = await Promise.all([
      this.holdRepo ? this.holdRepo.countActiveByEdge(edgeKey) : Promise.resolve(0),
      this.reconciliationRepo ? this.reconciliationRepo.hasUnresolvedMismatch(edgeKey) : Promise.resolve(false),
    ]);
    return this.buildGovernanceSummary(edgeKey, link, activeHoldsCount, hasMismatch);
  }

  private buildGovernanceSummary(
    edgeKey: string,
    link: IntercoopLinkDomainEntity,
    activeHoldsCount: number,
    hasMismatch: boolean,
  ): LinkGovernanceSummary {
    const outbound = parseAssetToMinorUnits(link.outbound_balance);
    const inbound = parseAssetToMinorUnits(link.inbound_balance);
    const limit = parseAssetToMinorUnits(link.open_balance_limit);
    const unit = limit.unit || outbound.unit || inbound.unit || 'RUB';
    const precision = limit.unit ? limit.precision : outbound.precision;
    const netMinor = outbound.minor >= inbound.minor ? outbound.minor - inbound.minor : inbound.minor - outbound.minor;

    return {
      edge_key: edgeKey,
      status: link.status,
      active_holds_count: activeHoldsCount,
      outbound_balance: `${formatMinorUnitsToDecimal(outbound.minor, precision)} ${unit}`,
      inbound_balance: `${formatMinorUnitsToDecimal(inbound.minor, precision)} ${unit}`,
      net_balance: `${formatMinorUnitsToDecimal(netMinor, precision)} ${unit}`,
      unit,
      has_unresolved_mismatch: hasMismatch,
      can_close_link: this.canCloseSuspendedLink(link, activeHoldsCount, outbound.minor, inbound.minor, hasMismatch),
    };
  }

  private canCloseSuspendedLink(
    link: IntercoopLinkDomainEntity,
    activeHoldsCount: number,
    outboundMinor: bigint,
    inboundMinor: bigint,
    hasMismatch: boolean,
  ): boolean {
    if (link.status !== IntercoopLinkStatus.SUSPENDED) return false;
    if (activeHoldsCount !== 0 || outboundMinor !== 0n || inboundMinor !== 0n || hasMismatch) return false;
    // Контракт closelink.cpp требует финальный Акт сверки только если по ребру были операции (ledger_seq > 0).
    if (BigInt(link.ledger_seq ?? '0') === 0n) return true;
    return Boolean(link.last_reconcile_hash && !/^0+$/.test(link.last_reconcile_hash));
  }

  /**
   * Инициирует предложение о создании федеративной связи (`intercoop::proposelink` →
   * повестка Совета `iclink`, FR5) и сохраняет off-chain реквизиты ребра.
   */
  async proposeLinkOnChain(input: ProposeLinkOnChainInput): Promise<{ edge_key: string; transaction_id: string }> {
    const peerChainId = normalizeChainId(input.peerChainId);
    const peerAccount = normalizeCoopAccount(input.peerAccount);
    const edgeKey = edgeKeyOf(peerChainId, peerAccount);
    const peerRpcUrl = input.peerRpcUrl.trim().replace(/\/+$/, '');
    const endpointUrl = input.endpointUrl.trim().replace(/\/+$/, '');
    const unit = input.accountingUnit.trim().toUpperCase();
    const limitAmount = input.openBalanceLimitAmount.trim();
    this.assertProposeLinkInput(limitAmount, unit, input.protocolMin, input.protocolMax);
    await this.assertPeerLevel1ForProposal(input, peerChainId, peerRpcUrl);

    const openBalanceLimit = formatMoneyAmountToAsset({ amount: limitAmount, unit }, 4);
    const peerFullName = input.statementDocHash?.trim()
      ? peerAccount
      : await this.resolvePeerFullName(endpointUrl, peerAccount);
    const statement = await this.buildGovernanceStatement(input.statementDocHash, {
      kind: 'iclink',
      edgeKey,
      initiator: input.username,
      // i18n-ignore: заголовок заявления о федеративной связи
      title: `Предложение о федеративной связи с ${peerAccount}`,
      details: {
        peer_chain_id: peerChainId,
        peer_account: peerAccount,
        peer_full_name: peerFullName,
        accounting_unit: unit,
        open_balance_limit: openBalanceLimit,
        manifest_mode: input.manifestMode,
        manifest_hash: input.manifestHash.trim().toLowerCase(),
        protocol_min: input.protocolMin,
        protocol_max: input.protocolMax,
      },
    });

    const tx = await this.submitIntercoopAction(IntercoopContract.Actions.ProposeLink.actionName, {
      coopname: config.coopname,
      username: statement.signer,
      peer_chain_id: peerChainId,
      peer_account: peerAccount,
      manifest_mode:
        input.manifestMode === IntercoopManifestMode.PINNED_CUSTOM
          ? IntercoopContract.ManifestMode.PINNED_CUSTOM
          : IntercoopContract.ManifestMode.ANO_SIGNED,
      manifest_hash: input.manifestHash.trim().toLowerCase(),
      protocol_min: input.protocolMin,
      protocol_max: input.protocolMax,
      open_balance_limit: openBalanceLimit,
      statement: statement.document as unknown as IntercoopContract.Actions.ProposeLink.IProposeLink['statement'],
      endpoint_url: endpointUrl,
      peer_rpc_url: peerRpcUrl,
    } satisfies IntercoopContract.Actions.ProposeLink.IProposeLink);

    await this.linkRepo.updateOffchainMeta(edgeKey, {
      endpoint_url: endpointUrl,
      peer_rpc_url: peerRpcUrl,
      last_attested_at: new Date(),
    });

    return { edge_key: edgeKey, transaction_id: tx };
  }

  /** Совет не должен утверждать связь с неаттестованным узлом: аттестация Уровня 1 повторяется на сервере. */
  private async assertPeerLevel1ForProposal(
    input: ProposeLinkOnChainInput,
    peerChainId: string,
    peerRpcUrl: string,
  ): Promise<void> {
    const level1 = await this.attestation.attestPeerLevel1({
      peerChainId,
      peerRpcUrl,
      manifestMode: input.manifestMode,
      manifestHash: input.manifestHash.trim().toLowerCase(),
      protocolMin: input.protocolMin,
      protocolMax: input.protocolMax,
    });
    if (!level1.ok) {
      throw new IntercoopError(
        level1.reasonCode ?? IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED,
        'Level 1 contract attestation failed for peer proposal',
        { retryable: false, params: level1.details },
      );
    }
  }

  private assertProposeLinkInput(
    limitAmount: string,
    unit: string,
    protocolMin: number,
    protocolMax: number,
  ): void {
    if (!/^\d+(\.\d+)?$/.test(limitAmount)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT,
        `Invalid open balance limit amount: "${limitAmount}"`,
        { retryable: false },
      );
    }
    if (!/^[A-Z0-9]{1,7}$/.test(unit)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid accounting unit symbol: "${unit}"`,
        { retryable: false },
      );
    }
    if (
      !Number.isInteger(protocolMin) ||
      !Number.isInteger(protocolMax) ||
      protocolMin < 1 ||
      protocolMin > protocolMax
    ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PROTOCOL_RANGE,
        'protocol_min must be a positive integer not greater than protocol_max',
        { retryable: false },
      );
    }
  }

  /** Выносит временную паузу ребра на голосование Совета (`intercoop::proposepause` → `icpause`, FR7). */
  async proposePauseOnChain(input: GovernanceActionOnChainInput): Promise<{ edge_key: string; transaction_id: string }> {
    const edgeKey = input.edgeKey.trim().toLowerCase();
    const link = await this.requireLink(edgeKey);
    this.assertValidGovernanceTransition(link.status, IntercoopGovernanceAction.PAUSE);
    const statement = await this.buildGovernanceStatement(input.statementDocHash, {
      kind: 'icpause',
      edgeKey,
      initiator: input.username,
      // i18n-ignore: заголовок заявления о федеративной связи
      title: `Приостановка федеративной связи (${link.peer_account ?? edgeKey.slice(0, 12)})`,
      details: {
        reason: input.reason ?? '',
        peer_account: link.peer_account ?? '',
        peer_full_name: this.peerFullNameOf(link),
      },
    });

    const tx = await this.submitIntercoopAction(IntercoopContract.Actions.ProposePause.actionName, {
      coopname: config.coopname,
      username: statement.signer,
      edge_key: edgeKey,
      statement: statement.document as unknown as IntercoopContract.Actions.ProposePause.IProposePause['statement'],
    } satisfies IntercoopContract.Actions.ProposePause.IProposePause);

    return { edge_key: edgeKey, transaction_id: tx };
  }

  /** Выносит возобновление связи на голосование Совета (`intercoop::proposeresume` → `icresume`, FR7). */
  async proposeResumeOnChain(input: GovernanceActionOnChainInput): Promise<{ edge_key: string; transaction_id: string }> {
    const edgeKey = input.edgeKey.trim().toLowerCase();
    const link = await this.requireLink(edgeKey);
    this.assertValidGovernanceTransition(link.status, IntercoopGovernanceAction.RESUME);
    const statement = await this.buildGovernanceStatement(input.statementDocHash, {
      kind: 'icresume',
      edgeKey,
      initiator: input.username,
      // i18n-ignore: заголовок заявления о федеративной связи
      title: `Возобновление федеративной связи (${link.peer_account ?? edgeKey.slice(0, 12)})`,
      details: {
        reason: input.reason ?? '',
        peer_account: link.peer_account ?? '',
        peer_full_name: this.peerFullNameOf(link),
      },
    });

    const tx = await this.submitIntercoopAction(IntercoopContract.Actions.ProposeResume.actionName, {
      coopname: config.coopname,
      username: statement.signer,
      edge_key: edgeKey,
      statement: statement.document as unknown as IntercoopContract.Actions.ProposeResume.IProposeResume['statement'],
    } satisfies IntercoopContract.Actions.ProposeResume.IProposeResume);

    return { edge_key: edgeKey, transaction_id: tx };
  }

  /** Выносит выход из связи на голосование Совета (`intercoop::proposesusp` → `icsuspend`, FR8). */
  async proposeSuspendOnChain(input: GovernanceActionOnChainInput): Promise<{ edge_key: string; transaction_id: string }> {
    const edgeKey = input.edgeKey.trim().toLowerCase();
    const link = await this.requireLink(edgeKey);
    this.assertValidGovernanceTransition(link.status, IntercoopGovernanceAction.SUSPEND);
    const statement = await this.buildGovernanceStatement(input.statementDocHash, {
      kind: 'icsuspend',
      edgeKey,
      initiator: input.username,
      // i18n-ignore: заголовок заявления о федеративной связи
      title: `Выход из федеративной связи (${link.peer_account ?? edgeKey.slice(0, 12)})`,
      details: {
        reason: input.reason ?? '',
        peer_account: link.peer_account ?? '',
        peer_full_name: this.peerFullNameOf(link),
      },
    });

    const tx = await this.submitIntercoopAction(IntercoopContract.Actions.ProposeSusp.actionName, {
      coopname: config.coopname,
      username: statement.signer,
      edge_key: edgeKey,
      statement: statement.document as unknown as IntercoopContract.Actions.ProposeSusp.IProposeSusp['statement'],
    } satisfies IntercoopContract.Actions.ProposeSusp.IProposeSusp);

    return { edge_key: edgeKey, transaction_id: tx };
  }

  /** Закрывает остановленное ребро после обнуления сальдо и финального Акта сверки (`intercoop::closelink`, FR8). */
  async closeLinkOnChain(edgeKeyRaw: string): Promise<{ edge_key: string; transaction_id: string }> {
    const edgeKey = edgeKeyRaw.trim().toLowerCase();
    const summary = await this.getGovernanceSummary(edgeKey);
    if (!summary.can_close_link) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS,
        'Link can be closed only in suspended status with zero balance, no active holds, and reconciled ledger',
        { retryable: false, params: { ...summary } },
      );
    }

    const tx = await this.submitIntercoopAction(IntercoopContract.Actions.CloseLink.actionName, {
      coopname: config.coopname,
      edge_key: edgeKey,
    } satisfies IntercoopContract.Actions.CloseLink.ICloseLink);

    return { edge_key: edgeKey, transaction_id: tx };
  }

  /** Подключает аттестованное приложение Уровня 2 на активном ребре (FR13). */
  async enableAppOnChain(params: {
    edgeKey: string;
    app: string;
    dtoVersion: string;
    offerDocHash: string;
  }): Promise<LinkStatusResponse> {
    const edgeKey = params.edgeKey.trim().toLowerCase();
    const link = await this.requireLink(edgeKey);
    const ready = this.assertLinkReadyForApp(link);
    await this.assertAppEnableAllowed({
      peerChainId: ready.peerChainId,
      peerAccount: ready.peerAccount,
      peerRpcUrl: ready.peerRpcUrl,
      app: params.app,
      dtoVersion: params.dtoVersion,
      offerDocHash: params.offerDocHash,
      manifestMode: link.manifest_mode,
      manifestHash: link.manifest_hash,
    });
    return this.persistEnabledApp(edgeKey, link, params.app);
  }

  /** Общая проверка Уровня 2 и подписанной оферты ЦПП для входящего и исходящего подключения приложения. */
  private async assertAppEnableAllowed(params: {
    peerChainId: string;
    peerAccount: string;
    peerRpcUrl: string;
    app: string;
    dtoVersion: string;
    offerDocHash: string;
    manifestMode?: IntercoopManifestMode | null;
    manifestHash?: string | null;
  }): Promise<void> {
    const level2 = await this.attestation.attestPeerLevel2App({
      peerChainId: params.peerChainId,
      peerRpcUrl: params.peerRpcUrl,
      app: params.app,
      peerDtoVersions: [params.dtoVersion],
      manifestMode: params.manifestMode ?? IntercoopManifestMode.ANO_SIGNED,
      manifestHash: params.manifestHash ?? '',
    });
    if (!level2.ok) {
      throw new IntercoopError(
        level2.reasonCode ?? IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        `Level 2 attestation failed for app ${params.app}`,
        { retryable: false, params: level2.details },
      );
    }

    const offerSigned = await this.verifyProgramOfferSigned(params.peerAccount, params.offerDocHash);
    if (!offerSigned) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_REQUIRED,
        `Signed program offer document (${params.offerDocHash}) not found for peer ${params.peerAccount}`,
        { retryable: false, params: { app: params.app, offer_doc_hash: params.offerDocHash } },
      );
    }
  }

  private assertLinkReadyForApp(link: IntercoopLinkDomainEntity): {
    peerChainId: string;
    peerAccount: string;
    peerRpcUrl: string;
  } {
    if (link.status !== IntercoopLinkStatus.ACTIVE) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LINK_NOT_ACTIVE,
        `Link must be ACTIVE to enable app (current: ${link.status})`,
        { retryable: false },
      );
    }
    if (!link.peer_chain_id || !link.peer_account || !link.peer_rpc_url) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        'Peer RPC metadata is missing on link',
        { retryable: false },
      );
    }
    return {
      peerChainId: link.peer_chain_id,
      peerAccount: link.peer_account,
      peerRpcUrl: link.peer_rpc_url,
    };
  }

  private async persistEnabledApp(
    edgeKey: string,
    link: IntercoopLinkDomainEntity,
    app: string,
  ): Promise<LinkStatusResponse> {
    const enabledApps = new Set(link.enabled_apps ?? []);
    if (!enabledApps.has(app)) {
      await this.submitEnableApp(edgeKey, app);
      enabledApps.add(app);
      this.emitLinkChanged({
        coopname: config.coopname,
        edge_key: edgeKey,
        previous_status: link.status,
        status: link.status,
        enabled_apps: [...enabledApps],
        changed_at: new Date().toISOString(),
      });
    }
    return this.buildStatusResponse(edgeKey, link.status, [...enabledApps]);
  }

  /** Публичное наименование кооператива-партнёра для протоколов и заявлений Совета. */
  private peerFullNameOf(link: IntercoopLinkDomainEntity): string {
    return (
      link.peer_org_meta?.full_name?.trim() ||
      link.peer_org_meta?.short_name?.trim() ||
      link.peer_account ||
      ''
    );
  }

  /** Наименование партнёра из его /.well-known либо учётная запись, если дескриптор недоступен. */
  private async resolvePeerFullName(endpointUrl: string, fallback: string): Promise<string> {
    try {
      const descriptor = await this.attestation.discoverPeer(endpointUrl);
      return descriptor.organization?.full_name?.trim() || descriptor.organization?.short_name?.trim() || fallback;
    } catch {
      return fallback;
    }
  }

  private async buildGovernanceStatement(
    existingDocHash: string | null | undefined,
    draft: {
      kind: string;
      edgeKey: string;
      initiator: string;
      title: string;
      details: Record<string, unknown>;
    },
  ): Promise<{ document: BuiltSignedChainDocument; signer: string }> {
    if (!this.documentBundleService) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
        'DocumentBundleService is unavailable for governance statement signing',
        { retryable: false },
      );
    }
    if (existingDocHash && existingDocHash.trim().length > 0) {
      const document = await this.documentBundleService.buildChainDocumentForContract(
        existingDocHash.trim().toLowerCase(),
      );
      return {
        document,
        signer: this.resolveGovernanceStatementSigner(document, draft.initiator),
      };
    }
    // i18n-ignore: временный черновик документа до подключения шаблонов заявлений
    const html = `<article><h1>${draft.title}</h1><p>Ребро: ${draft.edgeKey}</p></article>`;
    const stored = await this.documentBundleService.storeIntercoopDocument({
      html,
      meta: {
        title: draft.title,
        registry_id: 0,
        kind: draft.kind,
        edge_key: draft.edgeKey,
        coopname: config.coopname,
        initiator: draft.initiator,
        ...draft.details,
      },
      formatVersion: IntercoopDocumentFormatVersion.V2,
      fullTitle: draft.title,
    });
    await this.documentBundleService.countersignAsCoop(stored.doc_hash, {
      meta: { role: 'federation_governance', kind: draft.kind },
    });
    const document = await this.documentBundleService.buildChainDocumentForContract(stored.doc_hash);
    return { document, signer: config.coopname };
  }

  /**
   * Контракт `intercoop` требует, чтобы заявление было подписано именно
   * `username` из действия (`require_signed_document(statement, username)`).
   * Если пришло заранее подписанное заявление пайщика — автором повестки
   * становится он; черновик, подписанный ключом кооператива, выносится от
   * имени кооператива.
   */
  private resolveGovernanceStatementSigner(
    document: BuiltSignedChainDocument,
    initiator: string,
  ): string {
    const signers = new Set(
      document.signatures.map((signature) => String(signature.signer ?? '').trim().toLowerCase()),
    );
    const normalizedInitiator = initiator.trim().toLowerCase();
    if (normalizedInitiator && signers.has(normalizedInitiator)) {
      return normalizedInitiator;
    }
    if (signers.has(config.coopname.toLowerCase())) {
      return config.coopname;
    }
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      `Governance statement ${document.doc_hash} is not signed by initiator "${initiator}" or cooperative "${config.coopname}"`,
      { retryable: false },
    );
  }

  private async submitIntercoopAction(name: string, data: Record<string, unknown>): Promise<string> {
    const wif = await this.vault.getWif(config.coopname, wifPermissions.Active);
    if (!wif) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
        `Missing active WIF in vault for ${config.coopname}`,
        { retryable: false },
      );
    }

    this.blockchain.initialize(config.coopname, wif);
    const result = await this.blockchain.transact({
      account: IntercoopContract.contractName.production,
      name,
      authorization: [{ actor: config.coopname, permission: 'active' }],
      data,
    });
    return String(result?.transaction_id ?? result?.resolved?.transaction?.id ?? '');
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
