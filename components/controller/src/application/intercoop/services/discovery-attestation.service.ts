import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import {
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type CompatibilityManifest,
  type WellKnownIntercoopDescriptor,
} from '@coopenomics/intercoop';
import { wellKnownIntercoopDescriptorSchema } from '@coopenomics/intercoop/schemas';
import { NOTIFICATION_PORT, type INotificationPort } from '@coopenomics/innercoop';
import { Workflows } from '@coopenomics/notifications';
import { IntercoopContract, SovietContract } from 'cooptypes';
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
  INTERCOOP_RECONCILIATION_REPOSITORY,
  type IntercoopReconciliationRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { USER_REPOSITORY, type UserRepository } from '~/domain/user/repositories/user.repository';
import { VAULT_DOMAIN_SERVICE, type VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import { wifPermissions } from '~/domain/vault/types/vault.types';
import { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';
import {
  INTERCOOP_APPS_CATALOG_PORT,
  type IIntercoopAppsCatalogPort,
} from '../ports/intercoop-apps-catalog.port';
import { CompatibilityManifestService } from './compatibility-manifest.service';
import {
  IntercoopMetricsService,
  IntercoopVerifyFailureKind,
} from './intercoop-metrics.service';

export interface MutualMembershipCheckResult {
  peerIsMemberLocally: boolean;
  localIsMemberAtPeer: boolean;
  isMutual: boolean;
  sameChain: boolean;
}

export interface PeerAttestationResult {
  ok: boolean;
  reasonCode?: IntercoopErrorCode;
  details?: Record<string, unknown>;
  descriptor?: WellKnownIntercoopDescriptor;
  actualCodeHashes?: Record<string, string | null>;
}

export interface LinkHealthEvaluationResult {
  edge_key: string;
  previous_status: IntercoopLinkStatus;
  next_status: IntercoopLinkStatus;
  changed: boolean;
  reason_code?: IntercoopErrorCode;
}

enum ChainParticipantStatus {
  ACCEPTED = 'accepted',
}

/**
 * Сервис discovery, криптографической аттестации Уровня 1 и 2 (`get_code_hash`),
 * проверки взаимного членства и автоматического управления состоянием `degraded ↔ active`
 * (FR2, FR3, FR10–FR14, NFR12, NFR19).
 */
@Injectable()
export class DiscoveryAttestationService {
  constructor(
    private readonly multiChainClient: MultiChainReadClient,
    private readonly manifestService: CompatibilityManifestService,
    @Inject(INTERCOOP_LINK_REPOSITORY) private readonly linkRepo: IntercoopLinkRepository,
    @Inject(BLOCKCHAIN_PORT) private readonly blockchain: BlockchainPort,
    @Inject(VAULT_DOMAIN_SERVICE) private readonly vault: VaultDomainService,
    @Inject(USER_REPOSITORY) private readonly userRepo: UserRepository,
    private readonly logger: WinstonLoggerService,
    @Optional()
    @Inject(NOTIFICATION_PORT)
    private readonly notifications: INotificationPort | null = null,
    @Optional()
    @Inject(INTERCOOP_APPS_CATALOG_PORT)
    private readonly appsCatalog: IIntercoopAppsCatalogPort | null = null,
    @Optional()
    @Inject(EventEmitter2)
    private readonly eventEmitter: EventEmitter2 | null = null,
    @Optional()
    @Inject(INTERCOOP_RECONCILIATION_REPOSITORY)
    private readonly reconciliationRepo: IntercoopReconciliationRepository | null = null,
    @Optional()
    @Inject(IntercoopMetricsService)
    private readonly metrics: IntercoopMetricsService | null = null,
  ) {
    this.logger.setContext(DiscoveryAttestationService.name);
  }

  /**
   * Загружает и проверяет `/.well-known/coopenomics-intercoop.json` по домену или URL партнёра,
   * а также сверяет `chain_id` с его `public_rpc_url` (`get_info`).
   */
  async discoverPeer(domainOrUrl: string): Promise<WellKnownIntercoopDescriptor> {
    const baseUrl = this.normalizeBaseUrl(domainOrUrl);
    const url = `${baseUrl}/.well-known/coopenomics-intercoop.json`;

    const controller = new AbortController();
    // timing: timeout — ограничение длительности discovery-запроса /.well-known партнёра
    const timer = setTimeout(() => controller.abort(), config.intercoop.http_timeout_ms);
    let raw: unknown;
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
          `Discovery endpoint returned HTTP ${response.status}: ${url}`,
          { retryable: true, params: { url, status: response.status } },
        );
      }
      raw = await response.json();
    } catch (error: unknown) {
      if (error instanceof IntercoopError) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `Failed to fetch discovery descriptor from ${url}: ${reason}`,
        { retryable: true, params: { url } },
      );
    } finally {
      clearTimeout(timer);
    }

    const parsed = wellKnownIntercoopDescriptorSchema.safeParse(raw);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid discovery descriptor from ${url}: ${parsed.error.issues[0]?.message ?? 'schema error'}`,
        { retryable: false, params: { url } },
      );
    }

    const descriptor = parsed.data;
    const rpcInfo = await this.multiChainClient.getInfo(descriptor.chain_id, descriptor.public_rpc_url);
    if (rpcInfo.chain_id !== descriptor.chain_id.toLowerCase()) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PEER,
        `Peer RPC chain_id mismatch: expected ${descriptor.chain_id}, got ${rpcInfo.chain_id}`,
        { retryable: false },
      );
    }

    return descriptor;
  }

  /**
   * Аттестация Уровня 1 (системные контракты ядра и пересечение версий протокола, FR10–FR13).
   */
  async attestPeerLevel1(params: {
    peerChainId: string;
    peerRpcUrl: string;
    manifestMode: IntercoopManifestMode;
    manifestHash: string;
    protocolMin: number;
    protocolMax: number;
    jurisdiction?: string;
  }): Promise<PeerAttestationResult> {
    const precheck = await this.resolveLevel1ManifestAndRange(params);
    if ('failure' in precheck) return precheck.failure;

    const { manifest, jurisdiction, contractNames } = precheck;
    // Подтверждаем принадлежность RPC к заявленной подсети до снятия get_code_hash,
    // чтобы нельзя было пройти аттестацию, подсунув RPC другой (немодифицированной) цепи.
    const rpcInfo = await this.multiChainClient.getInfo(params.peerChainId, params.peerRpcUrl);
    if (rpcInfo.chain_id !== params.peerChainId.toLowerCase()) {
      return {
        ok: false,
        reasonCode: IntercoopErrorCode.INTERCOOP_INVALID_PEER,
        details: { expected_chain_id: params.peerChainId.toLowerCase(), actual_chain_id: rpcInfo.chain_id },
      };
    }

    const actualCodeHashes = await this.fetchContractHashes(params.peerChainId, params.peerRpcUrl, contractNames);

    const check = this.manifestService.verifyLevel1Contracts({
      manifest,
      jurisdiction,
      protocolMin: params.protocolMin,
      protocolMax: params.protocolMax,
      actualCodeHashes,
    });

    return {
      ok: check.ok,
      reasonCode: check.reasonCode,
      details: check.details,
      actualCodeHashes,
    };
  }

  private async resolveLevel1ManifestAndRange(params: {
    manifestMode: IntercoopManifestMode;
    manifestHash: string;
    protocolMin: number;
    protocolMax: number;
    jurisdiction?: string;
  }): Promise<
    | { failure: PeerAttestationResult }
    | { manifest: CompatibilityManifest; jurisdiction: string; contractNames: string[] }
  > {
    const fail = (reasonCode: IntercoopErrorCode, details: Record<string, unknown>) => ({
      failure: { ok: false, reasonCode, details },
    });

    const manifestEnvelope = await this.manifestService.resolveManifestForLink(
      params.manifestMode,
      params.manifestHash,
    );
    if (!manifestEnvelope) {
      return fail(IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH, {
        mode: params.manifestMode,
        manifest_hash: params.manifestHash,
      });
    }
    if (
      params.manifestMode === IntercoopManifestMode.PINNED_CUSTOM &&
      manifestEnvelope.manifest_hash.toLowerCase() !== params.manifestHash.toLowerCase()
    ) {
      return fail(IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH, {
        expected: params.manifestHash,
        actual: manifestEnvelope.manifest_hash,
      });
    }

    const overlapMin = Math.max(config.intercoop.protocol_min, params.protocolMin);
    const overlapMax = Math.min(config.intercoop.protocol_max, params.protocolMax);
    if (overlapMin > overlapMax) {
      return fail(IntercoopErrorCode.INTERCOOP_PROTOCOL_INCOMPATIBLE, {
        local: [config.intercoop.protocol_min, config.intercoop.protocol_max],
        peer: [params.protocolMin, params.protocolMax],
      });
    }

    const jurisdiction = (params.jurisdiction ?? config.intercoop.jurisdiction).toUpperCase();
    const contractNames = this.getCoreContractNames(manifestEnvelope.manifest, jurisdiction);
    if (contractNames.length === 0) {
      return fail(IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH, { jurisdiction });
    }

    return { manifest: manifestEnvelope.manifest, jurisdiction, contractNames };
  }

  /**
   * Аттестация Уровня 2 (прикладное приложение: контракты приложения + версии DTO, FR13).
   */
  async attestPeerLevel2App(params: {
    peerChainId: string;
    peerRpcUrl: string;
    app: string;
    peerDtoVersions: readonly string[];
    manifestMode: IntercoopManifestMode;
    manifestHash: string;
    jurisdiction?: string;
  }): Promise<PeerAttestationResult> {
    const manifestEnvelope = await this.manifestService.resolveManifestForLink(
      params.manifestMode,
      params.manifestHash,
    );
    if (!manifestEnvelope) {
      return {
        ok: false,
        reasonCode: IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
        details: { app: params.app },
      };
    }

    const localApp = this.appsCatalog?.getFederationApp(params.app) ?? null;
    if (!localApp) {
      return {
        ok: false,
        reasonCode: IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        details: { app: params.app, reason: 'local_app_not_installed' },
      };
    }

    const appRule = manifestEnvelope.manifest.apps[params.app];
    if (!appRule) {
      return {
        ok: false,
        reasonCode: IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        details: { app: params.app, reason: 'app_not_in_manifest' },
      };
    }

    const contractNames = Object.keys(appRule.contracts);
    const actualAppCodeHashes = await this.fetchContractHashes(
      params.peerChainId,
      params.peerRpcUrl,
      contractNames,
    );

    const check = this.manifestService.verifyLevel2App({
      manifest: manifestEnvelope.manifest,
      app: params.app,
      peerDtoVersions: params.peerDtoVersions,
      localDtoVersions: localApp.dto_versions,
      actualAppCodeHashes,
      jurisdiction: params.jurisdiction ?? config.intercoop.jurisdiction,
    });

    return {
      ok: check.ok,
      reasonCode: check.reasonCode,
      details: check.details,
      actualCodeHashes: actualAppCodeHashes,
    };
  }

  /**
   * Проверяет взаимное членство кооперативов в одной или разных подсетях COOPOS (FR3, NFR19):
   * читает таблицу `soviet::participants` с обеих цепей через read-only `MultiChainReadClient`.
   */
  async checkMutualMembership(
    peerChainId: string,
    peerAccount: string,
    peerRpcUrl?: string,
  ): Promise<MutualMembershipCheckResult> {
    const localChainId = config.blockchain.id.toLowerCase();
    const localCoop = config.coopname.toLowerCase();
    const normalizedPeerChain = peerChainId.toLowerCase();
    const normalizedPeer = peerAccount.toLowerCase();

    const [peerIsMemberLocally, localIsMemberAtPeer] = await Promise.all([
      this.isActiveParticipantOnChain(localChainId, localCoop, normalizedPeer),
      this.isActiveParticipantOnChain(normalizedPeerChain, normalizedPeer, localCoop, peerRpcUrl),
    ]);

    return {
      peerIsMemberLocally,
      localIsMemberAtPeer,
      isMutual: peerIsMemberLocally && localIsMemberAtPeer,
      sameChain: localChainId === normalizedPeerChain,
    };
  }

  /**
   * Оценивает здоровье активного или деградировавшего ребра и автоматически выполняет
   * переходы `active ↔ degraded` (`intercoop::setdegraded`) + уведомляет председателя
   * через `NOTIFICATION_PORT` (FR14, NFR12).
   */
  async evaluateAndSyncLinkHealth(
    link: IntercoopLinkDomainEntity,
    nowMs = Date.now(),
    options?: { forceRefreshManifest?: boolean },
  ): Promise<LinkHealthEvaluationResult> {
    const edgeKey = String(link.edge_key).toLowerCase();
    const previousStatus = link.status;
    if (previousStatus !== IntercoopLinkStatus.ACTIVE && previousStatus !== IntercoopLinkStatus.DEGRADED) {
      return { edge_key: edgeKey, previous_status: previousStatus, next_status: previousStatus, changed: false };
    }

    if (options?.forceRefreshManifest && link.manifest_mode === IntercoopManifestMode.ANO_SIGNED) {
      await this.manifestService.getActiveAnoManifest({ forceRefresh: true, nowMs });
    }

    const probe = await this.probePeerDescriptor(link, nowMs);
    if ('evaluation' in probe) return probe.evaluation;

    let failureCode: IntercoopErrorCode | null;
    try {
      failureCode = await this.verifyLinkLevels(link, probe.descriptor);
    } catch (error: unknown) {
      if (error instanceof IntercoopError) {
        if (error.code === IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE) {
          return this.handleUnreachablePeer(link, nowMs);
        }
        return this.applyDegradation(link, error.code, nowMs, true);
      }
      throw error;
    }
    if (failureCode) {
      return this.applyDegradation(link, failureCode, nowMs, true);
    }

    return this.handleHealthyLink(link, probe.descriptor, nowMs);
  }

  private async probePeerDescriptor(
    link: IntercoopLinkDomainEntity,
    nowMs: number,
  ): Promise<{ descriptor: WellKnownIntercoopDescriptor } | { evaluation: LinkHealthEvaluationResult }> {
    if (!link.endpoint_url || !link.peer_rpc_url || !link.peer_chain_id || !link.peer_account) {
      return {
        evaluation: await this.applyDegradation(
          link,
          IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
          nowMs,
          true,
        ),
      };
    }

    try {
      const descriptor = await this.discoverPeer(link.endpoint_url);
      const identityMismatch = this.checkDescriptorIdentity(link, descriptor);
      if (identityMismatch) {
        return { evaluation: await this.applyDegradation(link, identityMismatch, nowMs, true) };
      }
      return { descriptor };
    } catch (error: unknown) {
      const code =
        error instanceof IntercoopError ? error.code : IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE;
      const evaluation =
        code === IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE
          ? await this.handleUnreachablePeer(link, nowMs)
          : await this.applyDegradation(link, code, nowMs, true);
      return { evaluation };
    }
  }

  private checkDescriptorIdentity(
    link: IntercoopLinkDomainEntity,
    descriptor: WellKnownIntercoopDescriptor,
  ): IntercoopErrorCode | null {
    const identityMatches =
      this.sameLower(descriptor.chain_id, link.peer_chain_id) && this.sameLower(descriptor.account, link.peer_account);
    if (!identityMatches) return IntercoopErrorCode.INTERCOOP_INVALID_PEER;
    return this.checkDescriptorManifest(link, descriptor);
  }

  private sameLower(left: unknown, right: unknown): boolean {
    return String(left ?? '').toLowerCase() === String(right ?? '').toLowerCase();
  }

  private checkDescriptorManifest(
    link: IntercoopLinkDomainEntity,
    descriptor: WellKnownIntercoopDescriptor,
  ): IntercoopErrorCode | null {
    const manifestMode = link.manifest_mode ?? IntercoopManifestMode.ANO_SIGNED;
    if (manifestMode === IntercoopManifestMode.PINNED_CUSTOM) {
      return this.matchesPinnedDescriptor(link, descriptor) ? null : IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH;
    }
    return descriptor.manifest_mode === IntercoopManifestMode.ANO_SIGNED
      ? null
      : IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH;
  }

  private matchesPinnedDescriptor(
    link: IntercoopLinkDomainEntity,
    descriptor: WellKnownIntercoopDescriptor,
  ): boolean {
    return (
      descriptor.manifest_mode === IntercoopManifestMode.PINNED_CUSTOM &&
      this.sameLower(descriptor.manifest_hash, link.manifest_hash)
    );
  }

  private async verifyLinkLevels(
    link: IntercoopLinkDomainEntity,
    descriptor: WellKnownIntercoopDescriptor,
  ): Promise<IntercoopErrorCode | null> {
    const peerChainId = link.peer_chain_id;
    const peerRpcUrl = link.peer_rpc_url;
    if (!peerChainId || !peerRpcUrl) {
      return IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE;
    }

    const manifestMode = link.manifest_mode ?? IntercoopManifestMode.ANO_SIGNED;
    const manifestHash = link.manifest_hash ?? '';
    const jurisdiction = config.intercoop.jurisdiction;

    const level1 = await this.attestPeerLevel1({
      peerChainId,
      peerRpcUrl,
      manifestMode,
      manifestHash,
      protocolMin: descriptor.protocol_min,
      protocolMax: descriptor.protocol_max,
      jurisdiction,
    });
    if (!level1.ok) {
      return level1.reasonCode ?? IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED;
    }

    return this.verifyEnabledAppsLevel2({
      link,
      peerChainId,
      peerRpcUrl,
      descriptor,
      manifestMode,
      manifestHash,
      jurisdiction,
    });
  }

  private async verifyEnabledAppsLevel2(params: {
    link: IntercoopLinkDomainEntity;
    peerChainId: string;
    peerRpcUrl: string;
    descriptor: WellKnownIntercoopDescriptor;
    manifestMode: IntercoopManifestMode;
    manifestHash: string;
    jurisdiction: string;
  }): Promise<IntercoopErrorCode | null> {
    for (const app of params.link.enabled_apps ?? []) {
      const peerApp = params.descriptor.apps.find((item) => item.app === app);
      const level2 = await this.attestPeerLevel2App({
        peerChainId: params.peerChainId,
        peerRpcUrl: params.peerRpcUrl,
        app,
        peerDtoVersions: peerApp?.dto_versions ?? [],
        manifestMode: params.manifestMode,
        manifestHash: params.manifestHash,
        jurisdiction: params.jurisdiction,
      });
      if (!level2.ok) {
        return level2.reasonCode ?? IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED;
      }
    }
    return null;
  }

  private async handleHealthyLink(
    link: IntercoopLinkDomainEntity,
    descriptor: WellKnownIntercoopDescriptor,
    nowMs: number,
  ): Promise<LinkHealthEvaluationResult> {
    const edgeKey = String(link.edge_key).toLowerCase();
    const previousStatus = link.status;
    const hasLedgerMismatch = await this.hasUnresolvedLedgerMismatch(link, edgeKey);

    if (previousStatus === IntercoopLinkStatus.DEGRADED && hasLedgerMismatch) {
      return this.keepDegradedForLedgerMismatch(edgeKey, previousStatus, descriptor, nowMs);
    }

    if (previousStatus === IntercoopLinkStatus.DEGRADED) {
      return this.recoverDegradedLink(link, edgeKey, descriptor, nowMs);
    }

    await this.linkRepo.updateOffchainMeta(edgeKey, {
      last_attested_at: new Date(nowMs),
      unreachable_since: null,
      ...(hasLedgerMismatch ? {} : { degraded_reason: null }),
      peer_org_meta: descriptor.organization ?? null,
    });

    return {
      edge_key: edgeKey,
      previous_status: previousStatus,
      next_status: IntercoopLinkStatus.ACTIVE,
      changed: false,
    };
  }

  private async keepDegradedForLedgerMismatch(
    edgeKey: string,
    previousStatus: IntercoopLinkStatus,
    descriptor: WellKnownIntercoopDescriptor,
    nowMs: number,
  ): Promise<LinkHealthEvaluationResult> {
    await this.linkRepo.updateOffchainMeta(edgeKey, {
      last_attested_at: new Date(nowMs),
      unreachable_since: null,
      peer_org_meta: descriptor.organization ?? null,
    });
    return {
      edge_key: edgeKey,
      previous_status: previousStatus,
      next_status: previousStatus,
      changed: false,
      reason_code: IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH,
    };
  }

  private async recoverDegradedLink(
    link: IntercoopLinkDomainEntity,
    edgeKey: string,
    descriptor: WellKnownIntercoopDescriptor,
    nowMs: number,
  ): Promise<LinkHealthEvaluationResult> {
    const submitted = await this.submitSetDegraded(edgeKey, false, 'RECOVERED');
    if (!submitted) {
      return {
        edge_key: edgeKey,
        previous_status: link.status,
        next_status: link.status,
        changed: false,
      };
    }

    await this.linkRepo.updateOffchainMeta(edgeKey, {
      last_attested_at: new Date(nowMs),
      unreachable_since: null,
      degraded_reason: null,
      peer_org_meta: descriptor.organization ?? null,
    });
    await this.notifyChairmen({
      peer: link.peer_account ?? edgeKey,
      reasonCode: 'RECOVERED',
      recovered: true,
    });
    this.emitLinkStatusChanged({
      coopname: config.coopname,
      edge_key: edgeKey,
      previous_status: link.status,
      status: IntercoopLinkStatus.ACTIVE,
      reason_code: 'RECOVERED',
      enabled_apps: link.enabled_apps ?? [],
      changed_at: new Date(nowMs).toISOString(),
    });
    return {
      edge_key: edgeKey,
      previous_status: link.status,
      next_status: IntercoopLinkStatus.ACTIVE,
      changed: true,
    };
  }

  private async hasUnresolvedLedgerMismatch(
    link: IntercoopLinkDomainEntity,
    edgeKey: string,
  ): Promise<boolean> {
    if (link.degraded_reason === IntercoopErrorCode.INTERCOOP_LEDGER_HASH_MISMATCH) {
      return true;
    }
    if (!this.reconciliationRepo) return false;
    return this.reconciliationRepo.hasUnresolvedMismatch(edgeKey);
  }

  /**
   * Плановая переаттестация всех активных и деградировавших связей не реже 1 раза в сутки (NFR12).
   */
  @Cron(config.intercoop.attestation_cron)
  async runScheduledAttestation(): Promise<LinkHealthEvaluationResult[]> {
    if (!config.intercoop.enabled) return [];
    const links = await this.linkRepo.findByStatuses(config.coopname, [
      IntercoopLinkStatus.ACTIVE,
      IntercoopLinkStatus.DEGRADED,
    ]);
    const results: LinkHealthEvaluationResult[] = [];
    for (const link of links) {
      try {
        results.push(await this.evaluateAndSyncLinkHealth(link));
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Scheduled attestation failed for edge ${link.edge_key}: ${message}`);
      }
    }
    return results;
  }

  /** Переводит ребро в `degraded` по внешнему триггеру (например, DoS-лимит или расхождение хэша). */
  async markLinkDegraded(
    link: IntercoopLinkDomainEntity,
    reasonCode: IntercoopErrorCode,
    nowMs = Date.now(),
  ): Promise<LinkHealthEvaluationResult> {
    return this.applyDegradation(link, reasonCode, nowMs, true);
  }

  private async handleUnreachablePeer(
    link: IntercoopLinkDomainEntity,
    nowMs: number,
  ): Promise<LinkHealthEvaluationResult> {
    const edgeKey = String(link.edge_key).toLowerCase();
    const firstSeenMs = link.unreachable_since ? link.unreachable_since.getTime() : nowMs;
    if (!link.unreachable_since) {
      await this.linkRepo.updateOffchainMeta(edgeKey, { unreachable_since: new Date(nowMs) });
    }

    const thresholdMs = config.intercoop.unreachable_degrade_sec * 1000;
    const elapsedMs = nowMs - firstSeenMs;
    if (elapsedMs < thresholdMs) {
      return {
        edge_key: edgeKey,
        previous_status: link.status,
        next_status: link.status,
        changed: false,
        reason_code: IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
      };
    }

    return this.applyDegradation(link, IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE, nowMs, true);
  }

  private async applyDegradation(
    link: IntercoopLinkDomainEntity,
    reasonCode: IntercoopErrorCode,
    nowMs: number,
    notify: boolean,
  ): Promise<LinkHealthEvaluationResult> {
    const edgeKey = String(link.edge_key).toLowerCase();
    const previousStatus = link.status;
    this.metrics?.recordVerifyFailure(link.peer_account ?? edgeKey, IntercoopVerifyFailureKind.ATTESTATION, reasonCode, { edge_key: edgeKey });
    await this.linkRepo.updateOffchainMeta(edgeKey, { degraded_reason: reasonCode, last_attested_at: new Date(nowMs) });

    if (previousStatus === IntercoopLinkStatus.DEGRADED) {
      return { edge_key: edgeKey, previous_status: previousStatus, next_status: IntercoopLinkStatus.DEGRADED, changed: false, reason_code: reasonCode };
    }

    const submitted = await this.submitSetDegraded(edgeKey, true, reasonCode);
    if (!submitted) {
      return { edge_key: edgeKey, previous_status: previousStatus, next_status: previousStatus, changed: false, reason_code: reasonCode };
    }
    if (notify) {
      await this.notifyChairmen({ peer: link.peer_account ?? edgeKey, reasonCode, recovered: false });
    }
    this.emitLinkStatusChanged({
      coopname: config.coopname,
      edge_key: edgeKey,
      previous_status: previousStatus,
      status: IntercoopLinkStatus.DEGRADED,
      reason_code: reasonCode,
      enabled_apps: link.enabled_apps ?? [],
      changed_at: new Date(nowMs).toISOString(),
    });

    return { edge_key: edgeKey, previous_status: previousStatus, next_status: IntercoopLinkStatus.DEGRADED, changed: true, reason_code: reasonCode };
  }

  private emitLinkStatusChanged(payload: IntercoopLinkChangedEvent): void {
    this.eventEmitter?.emit(INTERCOOP_LINK_CHANGED_EVENT, payload);
  }

  private async submitSetDegraded(edgeKey: string, degraded: boolean, reasonCode: string): Promise<boolean> {
    const wif = await this.vault.getWif(config.coopname, wifPermissions.Active);
    if (!wif) {
      this.logger.warn(`Cannot submit intercoop::setdegraded for ${edgeKey}: missing active WIF in vault`);
      return false;
    }

    this.blockchain.initialize(config.coopname, wif);
    await this.blockchain.transact({
      account: IntercoopContract.contractName.production,
      name: IntercoopContract.Actions.SetDegraded.actionName,
      authorization: [{ actor: config.coopname, permission: 'active' }],
      data: {
        coopname: config.coopname,
        edge_key: edgeKey,
        degraded,
        reason_code: reasonCode,
      } satisfies IntercoopContract.Actions.SetDegraded.ISetDegraded,
    });
    return true;
  }

  private async notifyChairmen(input: {
    peer: string;
    reasonCode: string;
    recovered: boolean;
  }): Promise<void> {
    if (!this.notifications) return;
    try {
      const chairmen = await this.userRepo.findByRoles(['chairman']);
      const recipients = chairmen
        .filter((user) => Boolean(user.subscriber_id))
        .map((user) => ({
          subscriberId: user.subscriber_id,
          email: user.is_email_verified ? user.email : undefined,
          username: user.username,
        }));
      if (recipients.length === 0) return;

      await this.notifications.notify({
        coopname: config.coopname,
        workflowId: Workflows.IntercoopLinkStatus.id,
        to: recipients,
        payload: {
          peer: input.peer,
          reasonCode: input.reasonCode,
          recovered: input.recovered,
          time: new Date().toISOString(),
          url: `${config.frontend_url}/${config.coopname}/federation`,
        },
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to notify chairmen about federation event: ${message}`);
    }
  }

  private async fetchContractHashes(
    chainId: string,
    rpcUrl: string,
    contracts: readonly string[],
  ): Promise<Record<string, string | null>> {
    const entries = await Promise.all(
      contracts.map(async (name) => {
        const hash = await this.multiChainClient.getCodeHash(chainId, name, rpcUrl);
        return [name, hash] as const;
      }),
    );
    return Object.fromEntries(entries);
  }

  private async isActiveParticipantOnChain(
    chainId: string,
    coopname: string,
    participantAccount: string,
    rpcUrlOverride?: string,
  ): Promise<boolean> {
    try {
      const result = await this.multiChainClient.getTableRows<{
        username?: string;
        status?: ChainParticipantStatus;
      }>(
        chainId,
        {
          code: SovietContract.contractName.production,
          scope: coopname,
          table: SovietContract.Tables.Participants.tableName,
          lower_bound: participantAccount,
          upper_bound: participantAccount,
          index_position: 'primary',
          key_type: 'name',
          limit: 1,
        },
        rpcUrlOverride,
      );
      const row = result.rows[0];
      if (!row || String(row.username ?? '').toLowerCase() !== participantAccount) return false;
      return row.status === ChainParticipantStatus.ACCEPTED;
    } catch (error: unknown) {
      if (error instanceof IntercoopError && error.code === IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE) {
        throw error;
      }
      return false;
    }
  }

  private normalizeBaseUrl(domainOrUrl: string): string {
    const trimmed = domainOrUrl.trim().replace(/\/+$/, '');
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
  }

  /** Вспомогательный метод для проверки набора контрактов по уже загруженному манифесту. */
  getCoreContractNames(manifest: CompatibilityManifest, jurisdiction = config.intercoop.jurisdiction): string[] {
    const rule = manifest.jurisdictions[jurisdiction.toUpperCase()] ?? manifest.jurisdictions.GLOBAL;
    return rule ? Object.keys(rule.core_contracts) : [];
  }
}
