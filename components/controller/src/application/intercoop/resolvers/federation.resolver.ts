import { Inject, UseGuards } from '@nestjs/common';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import {
  CurrentUser,
  GqlJwtAuthGuard,
  PaginationInputDTO,
  RequireRight,
  RightsGuard,
  type PaginationResult,
} from '@coopenomics/extension-kit';
import {
  edgeKeyOf,
  formatNodeId,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
} from '@coopenomics/intercoop';
import config from '~/config/config';
import type { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_GRAPH_STATE_REPOSITORY,
  INTERCOOP_HOLD_REPOSITORY,
  INTERCOOP_LEDGER_ENTRY_REPOSITORY,
  INTERCOOP_RECONCILIATION_REPOSITORY,
  type IntercoopGraphStateItem,
  type IntercoopGraphStateRepository,
  type IntercoopHoldRepository,
  type IntercoopLedgerEntryItem,
  type IntercoopLedgerEntryRepository,
  type IntercoopReconciliationItem,
  type IntercoopReconciliationRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import {
  decayApply,
  formatMinorUnitsToDecimal,
  parseAssetToMinorUnits,
  parseTimestampMs,
} from '~/infrastructure/intercoop/math/intercoop-clearing-math.util';
import {
  FederationActionResultDTO,
  FederationClearingSummaryDTO,
  FederationDiscoveryResultDTO,
  FederationDiscoverPeerInputDTO,
  FederationEdgeKeyInputDTO,
  FederationEnableAppInputDTO,
  FederationFinalizeReconciliationInputDTO,
  FederationGovernanceProposalInputDTO,
  FederationGovernanceSummaryDTO,
  FederationGraphDTO,
  FederationGraphEdgeDTO,
  FederationGraphNodeDTO,
  FederationInitiateReconciliationInputDTO,
  FederationLedgerEntriesFilterInputDTO,
  FederationLedgerEntryDTO,
  FederationLinkDTO,
  FederationLinksFilterInputDTO,
  FederationOrgMetaDTO,
  FederationProposeLinkInputDTO,
  FederationReconcileActionResultDTO,
  FederationReconciliationDTO,
  FederationReconciliationFilterInputDTO,
  FederationRecordSettlementInputDTO,
  PaginatedFederationLedgerEntriesDTO,
  PaginatedFederationLinksDTO,
  PaginatedFederationReconciliationsDTO,
} from '../dto/federation.dto';
import { ClearingReconciliationService } from '../services/clearing-reconciliation.service';
import { DiscoveryAttestationService } from '../services/discovery-attestation.service';
import { IntercoopLinkService } from '../services/intercoop-link.service';
import { PeerConsumerService } from '../services/peer-consumer.service';

interface FederationCallerUser {
  username: string;
}

function mapOrgMeta(meta: IntercoopLinkDomainEntity['peer_org_meta']): FederationOrgMetaDTO | null {
  if (!meta) return null;
  return {
    fullName: meta.full_name ?? null,
    shortName: meta.short_name ?? null,
    inn: meta.inn ?? null,
    ogrn: meta.ogrn ?? null,
    jurisdiction: meta.country ?? null,
  };
}

function computeCurrentWeightDisplay(link: IntercoopLinkDomainEntity, nowMs = Date.now()): string {
  const halfLifeSec = BigInt(config.intercoop.clearing_half_life_days) * 86_400n;
  const updatedMs = parseTimestampMs(link.decay_updated_at);
  const dtSec =
    updatedMs !== null && nowMs > updatedMs ? BigInt(Math.floor((nowMs - updatedMs) / 1000)) : 0n;
  const currentMinor = decayApply(BigInt(link.decayed_clearing_vol ?? '0'), dtSec, halfLifeSec);
  const limitParsed = parseAssetToMinorUnits(link.open_balance_limit);
  const unit = limitParsed.unit || parseAssetToMinorUnits(link.outbound_balance).unit || 'RUB';
  const precision = limitParsed.unit ? limitParsed.precision : 4;
  return `${formatMinorUnitsToDecimal(currentMinor, precision)} ${unit}`;
}

function mapLedgerEntry(item: IntercoopLedgerEntryItem): FederationLedgerEntryDTO {
  return {
    edgeKey: item.edge_key,
    seq: item.seq,
    direction: item.direction,
    app: item.app,
    amount: item.amount,
    unit: item.unit,
    opRef: item.op_ref,
    docHash: item.doc_hash,
    ledgerChainHash: item.ledger_chain_hash,
    reconcilePeriodId: item.reconcile_period_id,
    blockNum: item.block_num,
    trxId: item.trx_id,
    createdAt: item.created_at,
  };
}

function mapReconciliation(item: IntercoopReconciliationItem): FederationReconciliationDTO {
  return {
    id: item.id,
    edgeKey: item.edge_key,
    periodId: item.period_id,
    status: item.status,
    fromSeq: item.from_seq,
    toSeq: item.to_seq,
    expectedLedgerHash: item.expected_ledger_hash,
    reconcileActHash: item.reconcile_act_hash,
    outboundTotal: item.outbound_total,
    inboundTotal: item.inbound_total,
    netAmount: item.net_amount,
    unit: item.unit,
    settlementReference: item.settlement_reference,
    settledAt: item.settled_at,
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  };
}

/**
 * GraphQL API рабочего стола «Федерация» (FR1, FR2, FR5–FR8, FR13, FR30–FR32, FR40).
 *
 * Все операции стоят под общим гардом `RightsGuard` с матрицей прав `FederationRights`.
 */
@Resolver()
export class FederationResolver {
  constructor(
    @Inject(INTERCOOP_LINK_REPOSITORY)
    private readonly linkRepo: IntercoopLinkRepository,
    @Inject(INTERCOOP_GRAPH_STATE_REPOSITORY)
    private readonly graphStateRepo: IntercoopGraphStateRepository,
    @Inject(INTERCOOP_HOLD_REPOSITORY)
    private readonly holdRepo: IntercoopHoldRepository,
    @Inject(INTERCOOP_LEDGER_ENTRY_REPOSITORY)
    private readonly ledgerEntryRepo: IntercoopLedgerEntryRepository,
    @Inject(INTERCOOP_RECONCILIATION_REPOSITORY)
    private readonly reconciliationRepo: IntercoopReconciliationRepository,
    private readonly discoveryService: DiscoveryAttestationService,
    private readonly linkService: IntercoopLinkService,
    private readonly clearingService: ClearingReconciliationService,
    private readonly peerConsumer: PeerConsumerService,
  ) {}

  @Query(() => FederationGraphDTO, {
    name: 'federationGraph',
    description: 'Получить актуальную карту графа федерации, узлы, рёбра и сводные показатели',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'read:summary')
  async federationGraph(): Promise<FederationGraphDTO> {
    const localChainId = config.blockchain.id.toLowerCase();
    const localAccount = config.coopname.toLowerCase();
    const localNodeId = formatNodeId(localChainId, localAccount);

    const [links, graphStates, totalActiveHolds] = await Promise.all([
      this.linkRepo.findAllByCoopname(config.coopname),
      this.graphStateRepo.findAllActive(),
      this.holdRepo.countActiveTotal(),
    ]);

    const visibleLinks = links.filter((link) => link.present !== false && Boolean(link.edge_key));
    const counts = this.countLinksByStatus(visibleLinks);
    const { nodes, edges } = this.assembleGraph(localNodeId, localChainId, localAccount, visibleLinks, graphStates);

    return {
      localNodeId,
      localChainId,
      localAccount,
      totalNodes: nodes.length,
      activeLinksCount: counts.active,
      degradedLinksCount: counts.degraded,
      pausedLinksCount: counts.paused,
      suspendedLinksCount: counts.suspended,
      totalActiveHolds,
      nodes,
      edges,
    };
  }

  @Query(() => PaginatedFederationLinksDTO, {
    name: 'federationLinks',
    description: 'Получить постраничный список федеративных связей кооператива',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'read')
  async federationLinks(
    @Args('filter', { type: () => FederationLinksFilterInputDTO, nullable: true })
    filter?: FederationLinksFilterInputDTO,
    @Args('options', { type: () => PaginationInputDTO, nullable: true })
    options?: PaginationInputDTO,
  ): Promise<PaginationResult<FederationLinkDTO>> {
    const allLinks = await this.linkRepo.findAllByCoopname(config.coopname);
    const filtered = this.filterLinks(allLinks, filter);

    const page = Math.max(1, Number(options?.page ?? 1));
    const limit = Math.max(1, Math.min(Number(options?.limit ?? 20), 200));
    const totalCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / limit));
    const slice = filtered.slice((page - 1) * limit, page * limit);
    const items = await Promise.all(slice.map((link) => this.mapLinkDto(link)));

    return { items, totalCount, totalPages, currentPage: page };
  }

  @Query(() => FederationLinkDTO, {
    name: 'federationLink',
    nullable: true,
    description: 'Получить подробные сведения о федеративной связи по ключу ребра',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'read')
  async federationLink(
    @Args('data', { type: () => FederationEdgeKeyInputDTO })
    data: FederationEdgeKeyInputDTO,
  ): Promise<FederationLinkDTO | null> {
    const link = await this.linkRepo.findByEdgeKey(data.edgeKey.trim().toLowerCase());
    if (!link || link.present === false) return null;
    return this.mapLinkDto(link);
  }

  @Query(() => FederationDiscoveryResultDTO, {
    name: 'federationDiscoverPeer',
    description: 'Выполнить поиск кооператива-партнёра по домену, первичную аттестацию и проверку взаимного членства',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'manage')
  async federationDiscoverPeer(
    @Args('data', { type: () => FederationDiscoverPeerInputDTO })
    data: FederationDiscoverPeerInputDTO,
  ): Promise<FederationDiscoveryResultDTO> {
    const descriptor = await this.discoveryService.discoverPeer(data.domainOrUrl);
    const { manifestMode, manifestHash } = this.resolveDiscoveryManifest(data, descriptor);

    const [attestation, membership] = await Promise.all([
      this.discoveryService.attestPeerLevel1({
        peerChainId: descriptor.chain_id,
        peerRpcUrl: descriptor.public_rpc_url,
        manifestMode,
        manifestHash,
        protocolMin: descriptor.protocol_min,
        protocolMax: descriptor.protocol_max,
        jurisdiction: descriptor.organization?.country,
      }),
      this.discoveryService.checkMutualMembership(
        descriptor.chain_id,
        descriptor.account,
        descriptor.public_rpc_url,
      ),
    ]);

    return {
      chainId: descriptor.chain_id,
      account: descriptor.account,
      publicRpcUrl: descriptor.public_rpc_url,
      endpointUrl: descriptor.api_base_url,
      protocolMin: descriptor.protocol_min,
      protocolMax: descriptor.protocol_max,
      manifestMode,
      manifestHash,
      apps: descriptor.apps.map((item) => ({
        app: item.app,
        dtoVersions: [...item.dto_versions],
      })),
      organization: mapOrgMeta(descriptor.organization ?? null),
      level1Attested: attestation.ok,
      attestationReasonCode: attestation.reasonCode ?? null,
      mutualMembership: membership.isMutual,
      peerIsMemberLocally: membership.peerIsMemberLocally,
      localIsMemberAtPeer: membership.localIsMemberAtPeer,
      sameChain: membership.sameChain,
    };
  }

  @Query(() => FederationGovernanceSummaryDTO, {
    name: 'federationGovernanceSummary',
    description: 'Получить сводку открытых операций и сальдо ребра перед решением Совета',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'read')
  async federationGovernanceSummary(
    @Args('data', { type: () => FederationEdgeKeyInputDTO })
    data: FederationEdgeKeyInputDTO,
  ): Promise<FederationGovernanceSummaryDTO> {
    const summary = await this.linkService.getGovernanceSummary(data.edgeKey);
    return {
      edgeKey: summary.edge_key,
      status: summary.status,
      activeHoldsCount: summary.active_holds_count,
      outboundBalance: summary.outbound_balance,
      inboundBalance: summary.inbound_balance,
      netBalance: summary.net_balance,
      unit: summary.unit,
      hasUnresolvedMismatch: summary.has_unresolved_mismatch,
      canCloseLink: summary.can_close_link,
    };
  }

  @Query(() => FederationClearingSummaryDTO, {
    name: 'federationClearingSummary',
    description: 'Получить он-чейн остатки, вес клиринга и статус целостности книги по выбранному ребру',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'clearing:read')
  async federationClearingSummary(
    @Args('data', { type: () => FederationEdgeKeyInputDTO })
    data: FederationEdgeKeyInputDTO,
  ): Promise<FederationClearingSummaryDTO> {
    const edgeKey = data.edgeKey.trim().toLowerCase();
    const link = await this.requireLink(edgeKey);
    const [balance, breakdown, activeHoldsCount] = await Promise.all([
      this.clearingService.getEdgeBalance({
        peer: {
          chain_id: link.peer_chain_id ?? '',
          account: link.peer_account ?? '',
        },
      }),
      this.clearingService.getPeriodBreakdown(edgeKey, null),
      this.holdRepo.countActiveByEdge(edgeKey),
    ]);

    return {
      edgeKey,
      peerChainId: balance.peer.chain_id,
      peerAccount: balance.peer.account,
      unit: breakdown.unit,
      limitMode: breakdown.limit_mode,
      outboundBalance: `${balance.outbound_balance.amount} ${balance.outbound_balance.unit}`,
      inboundBalance: `${balance.inbound_balance.amount} ${balance.inbound_balance.unit}`,
      openBalanceLimit: `${balance.open_balance_limit.amount} ${balance.open_balance_limit.unit}`,
      availableOutboundLimit: `${balance.available_outbound_limit.amount} ${balance.available_outbound_limit.unit}`,
      clearingWeight: computeCurrentWeightDisplay(link),
      ledgerSeq: balance.ledger_seq,
      ledgerChainHash: balance.ledger_chain_hash,
      hasUnresolvedMismatch: breakdown.has_unresolved_mismatch,
      offsetAmount: `${breakdown.offset_amount} ${breakdown.unit}`,
      netAmount: `${breakdown.net_amount} ${breakdown.unit}`,
      netDirection: breakdown.net_direction,
      activeHoldsCount,
    };
  }

  @Query(() => PaginatedFederationLedgerEntriesDTO, {
    name: 'federationLedgerEntries',
    description: 'Получить постраничную расшифровку операций и ссылок на первичные документы по ребру',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'clearing:read')
  async federationLedgerEntries(
    @Args('filter', { type: () => FederationLedgerEntriesFilterInputDTO })
    filter: FederationLedgerEntriesFilterInputDTO,
    @Args('options', { type: () => PaginationInputDTO, nullable: true })
    options?: PaginationInputDTO,
  ): Promise<PaginationResult<FederationLedgerEntryDTO>> {
    const page = await this.ledgerEntryRepo.findPaginatedByEdge(
      {
        edgeKey: filter.edgeKey,
        ...(filter.periodId !== undefined ? { periodId: filter.periodId } : {}),
        ...(filter.app ? { app: filter.app } : {}),
      },
      options,
    );
    return {
      ...page,
      items: page.items.map(mapLedgerEntry),
    };
  }

  @Query(() => PaginatedFederationReconciliationsDTO, {
    name: 'federationReconciliations',
    description: 'Получить постраничный список расчётных периодов и Актов сверки по ребру',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'clearing:read')
  async federationReconciliations(
    @Args('filter', { type: () => FederationReconciliationFilterInputDTO })
    filter: FederationReconciliationFilterInputDTO,
    @Args('options', { type: () => PaginationInputDTO, nullable: true })
    options?: PaginationInputDTO,
  ): Promise<PaginationResult<FederationReconciliationDTO>> {
    const page = await this.reconciliationRepo.findPaginatedByEdge(
      {
        edgeKey: filter.edgeKey,
        status: filter.status ?? null,
      },
      options,
    );
    return {
      ...page,
      items: page.items.map(mapReconciliation),
    };
  }

  @Mutation(() => FederationActionResultDTO, {
    name: 'federationProposeLink',
    description: 'Вынести предложение о создании федеративной связи с параметрами валюты и лимита на Совет',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'manage')
  async federationProposeLink(
    @CurrentUser() user: FederationCallerUser,
    @Args('data', { type: () => FederationProposeLinkInputDTO })
    data: FederationProposeLinkInputDTO,
  ): Promise<FederationActionResultDTO> {
    const res = await this.linkService.proposeLinkOnChain({
      username: user.username,
      peerChainId: data.peerChainId,
      peerAccount: data.peerAccount,
      endpointUrl: data.endpointUrl,
      peerRpcUrl: data.peerRpcUrl,
      manifestMode: data.manifestMode,
      manifestHash: data.manifestHash,
      protocolMin: data.protocolMin,
      protocolMax: data.protocolMax,
      openBalanceLimitAmount: data.openBalanceLimitAmount,
      accountingUnit: data.accountingUnit,
      statementDocHash: data.statementDocHash,
    });
    return {
      edgeKey: res.edge_key,
      status: IntercoopLinkStatus.PROPOSED,
      transactionId: res.transaction_id || null,
      message: null,
    };
  }

  @Mutation(() => FederationActionResultDTO, {
    name: 'federationEnableApp',
    description: 'Подключить и аттестовать прикладное приложение на активном ребре федерации',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'manage')
  async federationEnableApp(
    @Args('data', { type: () => FederationEnableAppInputDTO })
    data: FederationEnableAppInputDTO,
  ): Promise<FederationActionResultDTO> {
    const res = await this.linkService.enableAppOnChain({
      edgeKey: data.edgeKey,
      app: data.app,
      dtoVersion: data.dtoVersion,
      offerDocHash: data.offerDocHash,
    });
    return {
      edgeKey: res.edge_key,
      status: res.status,
      transactionId: null,
      message: null,
    };
  }

  @Mutation(() => FederationActionResultDTO, {
    name: 'federationProposePause',
    description: 'Вынести временную паузу федеративной связи на голосование Совета',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'manage')
  async federationProposePause(
    @CurrentUser() user: FederationCallerUser,
    @Args('data', { type: () => FederationGovernanceProposalInputDTO })
    data: FederationGovernanceProposalInputDTO,
  ): Promise<FederationActionResultDTO> {
    const res = await this.linkService.proposePauseOnChain({
      username: user.username,
      edgeKey: data.edgeKey,
      reason: data.reason,
      statementDocHash: data.statementDocHash,
    });
    const current = await this.linkRepo.findByEdgeKey(res.edge_key);
    return {
      edgeKey: res.edge_key,
      status: current?.status ?? IntercoopLinkStatus.ACTIVE,
      transactionId: res.transaction_id || null,
      message: null,
    };
  }

  @Mutation(() => FederationActionResultDTO, {
    name: 'federationProposeResume',
    description: 'Вынести возобновление работы федеративной связи на голосование Совета',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'manage')
  async federationProposeResume(
    @CurrentUser() user: FederationCallerUser,
    @Args('data', { type: () => FederationGovernanceProposalInputDTO })
    data: FederationGovernanceProposalInputDTO,
  ): Promise<FederationActionResultDTO> {
    const res = await this.linkService.proposeResumeOnChain({
      username: user.username,
      edgeKey: data.edgeKey,
      reason: data.reason,
      statementDocHash: data.statementDocHash,
    });
    const current = await this.linkRepo.findByEdgeKey(res.edge_key);
    return {
      edgeKey: res.edge_key,
      status: current?.status ?? IntercoopLinkStatus.PAUSED,
      transactionId: res.transaction_id || null,
      message: null,
    };
  }

  @Mutation(() => FederationActionResultDTO, {
    name: 'federationProposeSuspend',
    description: 'Вынести окончательный выход из федеративной связи на голосование Совета',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'manage')
  async federationProposeSuspend(
    @CurrentUser() user: FederationCallerUser,
    @Args('data', { type: () => FederationGovernanceProposalInputDTO })
    data: FederationGovernanceProposalInputDTO,
  ): Promise<FederationActionResultDTO> {
    const res = await this.linkService.proposeSuspendOnChain({
      username: user.username,
      edgeKey: data.edgeKey,
      reason: data.reason,
      statementDocHash: data.statementDocHash,
    });
    const current = await this.linkRepo.findByEdgeKey(res.edge_key);
    return {
      edgeKey: res.edge_key,
      status: current?.status ?? IntercoopLinkStatus.SUSPENDED,
      transactionId: res.transaction_id || null,
      message: null,
    };
  }

  @Mutation(() => FederationActionResultDTO, {
    name: 'federationCloseLink',
    description: 'Завершить закрытие остановленного ребра после обнуления сальдо и подписания Акта сверки',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'manage')
  async federationCloseLink(
    @Args('data', { type: () => FederationEdgeKeyInputDTO })
    data: FederationEdgeKeyInputDTO,
  ): Promise<FederationActionResultDTO> {
    const res = await this.linkService.closeLinkOnChain(data.edgeKey);
    return {
      edgeKey: res.edge_key,
      status: IntercoopLinkStatus.CLOSED,
      transactionId: res.transaction_id || null,
      message: null,
    };
  }

  @Mutation(() => FederationActionResultDTO, {
    name: 'federationRecheckAttestation',
    description: 'Провести внеочередную криптографическую переаттестацию контрактов партнёра по ребру',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'manage')
  async federationRecheckAttestation(
    @Args('data', { type: () => FederationEdgeKeyInputDTO })
    data: FederationEdgeKeyInputDTO,
  ): Promise<FederationActionResultDTO> {
    const edgeKey = data.edgeKey.trim().toLowerCase();
    const link = await this.requireLink(edgeKey);
    const evaluated = await this.discoveryService.evaluateAndSyncLinkHealth(link, Date.now(), {
      forceRefreshManifest: true,
    });
    return {
      edgeKey,
      status: evaluated.next_status,
      transactionId: null,
      message: evaluated.reason_code ?? null,
    };
  }

  @Mutation(() => FederationReconcileActionResultDTO, {
    name: 'federationInitiateReconciliation',
    description: 'Сформировать и подписать единый двусторонний Акт сверки за расчётный период',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'clearing:manage')
  async federationInitiateReconciliation(
    @Args('data', { type: () => FederationInitiateReconciliationInputDTO })
    data: FederationInitiateReconciliationInputDTO,
  ): Promise<FederationReconcileActionResultDTO> {
    const res = await this.clearingService.initiatePeriodReconciliation({
      edgeKey: data.edgeKey,
      periodId: data.periodId,
      notifyPeer: data.notifyPeer ?? true,
    });
    return {
      edgeKey: res.reconciliation.edge_key,
      periodId: res.reconciliation.period_id,
      status: res.reconciliation.status,
      reconcileActHash: res.act_doc_hash,
      peerAccepted: res.peer_accepted,
    };
  }

  @Mutation(() => FederationReconcileActionResultDTO, {
    name: 'federationFinalizeReconciliation',
    description: 'Зафиксировать двусторонне подписанный Акт сверки в блокчейне и закрыть период',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'clearing:manage')
  async federationFinalizeReconciliation(
    @Args('data', { type: () => FederationFinalizeReconciliationInputDTO })
    data: FederationFinalizeReconciliationInputDTO,
  ): Promise<FederationReconcileActionResultDTO> {
    const res = await this.clearingService.finalizePeriodReconciliation({
      edgeKey: data.edgeKey,
      periodId: data.periodId,
    });
    return {
      edgeKey: res.edge_key,
      periodId: res.period_id,
      status: res.reconciliation.status,
      reconcileActHash: res.reconcile_act_hash,
      peerAccepted: true,
    };
  }

  @Mutation(() => FederationReconcileActionResultDTO, {
    name: 'federationRecordBankSettlement',
    description: 'Зафиксировать реквизиты банковского погашения нетто-сальдо по закрытому периоду',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Federation', 'clearing:manage')
  async federationRecordBankSettlement(
    @Args('data', { type: () => FederationRecordSettlementInputDTO })
    data: FederationRecordSettlementInputDTO,
  ): Promise<FederationReconcileActionResultDTO> {
    const res = await this.clearingService.recordBankSettlement({
      edgeKey: data.edgeKey,
      periodId: data.periodId,
      direction: data.direction,
      amount: { amount: data.amount, unit: data.unit },
      settlementReference: data.settlementReference,
    });
    return {
      edgeKey: res.edge_key,
      periodId: res.period_id,
      status: res.status,
      reconcileActHash: res.settlement_hash,
      peerAccepted: true,
    };
  }

  private resolveDiscoveryManifest(
    data: FederationDiscoverPeerInputDTO,
    descriptor: Awaited<ReturnType<DiscoveryAttestationService['discoverPeer']>>,
  ): { manifestMode: IntercoopManifestMode; manifestHash: string } {
    const manifestMode = data.manifestMode ?? descriptor.manifest_mode;
    if (manifestMode === IntercoopManifestMode.PINNED_CUSTOM && !data.customManifestHash?.trim()) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        'customManifestHash is required for PINNED_CUSTOM manifest mode',
        { retryable: false },
      );
    }
    const manifestHash =
      manifestMode === IntercoopManifestMode.PINNED_CUSTOM && data.customManifestHash
        ? data.customManifestHash.trim().toLowerCase()
        : descriptor.manifest_hash;
    return { manifestMode, manifestHash };
  }

  private async requireLink(edgeKey: string): Promise<IntercoopLinkDomainEntity> {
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

  private filterLinks(
    links: IntercoopLinkDomainEntity[],
    filter?: FederationLinksFilterInputDTO,
  ): IntercoopLinkDomainEntity[] {
    const search = filter?.search?.trim().toLowerCase() ?? '';
    return links
      .filter((link) => this.matchesLinkFilter(link, filter, search))
      .sort((a, b) => (a.peer_account ?? '').localeCompare(b.peer_account ?? ''));
  }

  private matchesLinkFilter(
    link: IntercoopLinkDomainEntity,
    filter: FederationLinksFilterInputDTO | undefined,
    search: string,
  ): boolean {
    if (link.present === false || !link.edge_key) return false;
    if (filter?.status != null && link.status !== filter.status) return false;
    if (filter?.app && !(link.enabled_apps ?? []).includes(filter.app)) return false;
    if (!search) return true;
    const hay = [
      link.peer_account,
      link.peer_org_meta?.short_name,
      link.peer_org_meta?.full_name,
      link.edge_key,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(search);
  }

  private async mapLinkDto(link: IntercoopLinkDomainEntity): Promise<FederationLinkDTO> {
    const edgeKey = String(link.edge_key ?? '').toLowerCase();
    const [activeHoldsCount, hasLedgerMismatch] = await Promise.all([
      this.holdRepo.countActiveByEdge(edgeKey),
      this.reconciliationRepo.hasUnresolvedMismatch(edgeKey),
    ]);
    const lagSeconds = this.peerConsumer.getPeerLagSeconds(edgeKey) ?? null;

    return {
      ...this.buildLinkIdentityFields(link, edgeKey),
      ...this.buildLinkClearingFields(link),
      ...this.buildLinkHealthFields(link),
      lagSeconds,
      activeHoldsCount,
      hasLedgerMismatch,
    };
  }

  private buildLinkIdentityFields(link: IntercoopLinkDomainEntity, edgeKey: string) {
    return {
      edgeKey,
      linkId: link.link_id ?? null,
      coopname: link.coopname ?? config.coopname,
      peerChainId: link.peer_chain_id ?? '',
      peerAccount: link.peer_account ?? '',
      status: link.status,
      manifestMode: link.manifest_mode ?? IntercoopManifestMode.ANO_SIGNED,
      manifestHash: link.manifest_hash ?? '',
      protocolMin: link.protocol_min ?? 1,
      protocolMax: link.protocol_max ?? 1,
    };
  }

  private buildLinkClearingFields(link: IntercoopLinkDomainEntity) {
    return {
      outboundBalance: link.outbound_balance ?? '0.0000 RUB',
      inboundBalance: link.inbound_balance ?? '0.0000 RUB',
      openBalanceLimit: link.open_balance_limit ?? '0.0000 RUB',
      decayedClearingVol: link.decayed_clearing_vol ?? '0',
      currentClearingWeight: computeCurrentWeightDisplay(link),
      decayUpdatedAt: link.decay_updated_at ?? null,
      ledgerChainHash: link.ledger_chain_hash ?? '',
      ledgerSeq: link.ledger_seq ?? '0',
      lastReconcileHash: link.last_reconcile_hash ?? null,
      lastReconcileAt: link.last_reconcile_at ?? null,
    };
  }

  private buildLinkHealthFields(link: IntercoopLinkDomainEntity) {
    return {
      enabledApps: link.enabled_apps ?? [],
      endpointUrl: link.endpoint_url ?? null,
      peerRpcUrl: link.peer_rpc_url ?? null,
      degradedReason: link.degraded_reason ?? null,
      peerOrgMeta: mapOrgMeta(link.peer_org_meta),
      lastAttestedAt: link.last_attested_at ?? null,
      unreachableSince: link.unreachable_since ?? null,
    };
  }

  private countLinksByStatus(links: IntercoopLinkDomainEntity[]) {
    let active = 0;
    let degraded = 0;
    let paused = 0;
    let suspended = 0;
    for (const link of links) {
      if (link.status === IntercoopLinkStatus.ACTIVE) active += 1;
      else if (link.status === IntercoopLinkStatus.DEGRADED) degraded += 1;
      else if (link.status === IntercoopLinkStatus.PAUSED) paused += 1;
      else if (link.status === IntercoopLinkStatus.SUSPENDED) suspended += 1;
    }
    return { active, degraded, paused, suspended };
  }

  private assembleGraph(
    localNodeId: string,
    localChainId: string,
    localAccount: string,
    directLinks: IntercoopLinkDomainEntity[],
    graphStates: IntercoopGraphStateItem[],
  ): { nodes: FederationGraphNodeDTO[]; edges: FederationGraphEdgeDTO[] } {
    const nodeMap = new Map<string, FederationGraphNodeDTO>();
    const edgeMap = new Map<string, FederationGraphEdgeDTO>();
    const shortNameByNodeId = new Map<string, string>();

    for (const link of directLinks) {
      if (!link.peer_chain_id || !link.peer_account) continue;
      const peerNodeId = formatNodeId(link.peer_chain_id, link.peer_account);
      if (link.peer_org_meta?.short_name) {
        shortNameByNodeId.set(peerNodeId, link.peer_org_meta.short_name);
      }
    }

    nodeMap.set(localNodeId, {
      nodeId: localNodeId,
      chainId: localChainId,
      account: localAccount,
      isLocal: true,
      shortName: localAccount,
      seq: '0',
      announcedAt: null,
      neighbors: directLinks
        .filter((link) => Boolean(link.peer_chain_id && link.peer_account))
        .map((link) => ({
          peerChainId: String(link.peer_chain_id).toLowerCase(),
          peerAccount: String(link.peer_account).toLowerCase(),
          status: link.status,
          apps: link.enabled_apps ?? [],
        })),
    });

    for (const state of graphStates) {
      this.mergeGraphStateNode(nodeMap, localNodeId, shortNameByNodeId, state);
    }

    for (const link of directLinks) {
      this.addDirectEdgeToGraph(nodeMap, edgeMap, localNodeId, shortNameByNodeId, link);
    }

    for (const state of graphStates) {
      this.addRemoteEdgesToGraph(nodeMap, edgeMap, localNodeId, state);
    }

    return {
      nodes: [...nodeMap.values()].sort((a, b) => Number(b.isLocal) - Number(a.isLocal) || a.account.localeCompare(b.account)),
      edges: [...edgeMap.values()],
    };
  }

  private mergeGraphStateNode(
    nodeMap: Map<string, FederationGraphNodeDTO>,
    localNodeId: string,
    shortNameByNodeId: Map<string, string>,
    state: IntercoopGraphStateItem,
  ): void {
    const nodeId = formatNodeId(state.node_chain_id, state.node_account);
    const existing = nodeMap.get(nodeId);
    nodeMap.set(nodeId, {
      nodeId,
      chainId: state.node_chain_id,
      account: state.node_account,
      isLocal: nodeId === localNodeId,
      shortName: shortNameByNodeId.get(nodeId) ?? existing?.shortName ?? state.node_account,
      seq: state.seq,
      announcedAt: state.announced_at,
      neighbors: state.neighbors.map((neighbor) => ({
        peerChainId: neighbor.peer_chain_id,
        peerAccount: neighbor.peer,
        status: neighbor.status,
        apps: neighbor.apps,
      })),
    });
  }

  private addDirectEdgeToGraph(
    nodeMap: Map<string, FederationGraphNodeDTO>,
    edgeMap: Map<string, FederationGraphEdgeDTO>,
    localNodeId: string,
    shortNameByNodeId: Map<string, string>,
    link: IntercoopLinkDomainEntity,
  ): void {
    if (!link.peer_chain_id || !link.peer_account || !link.edge_key) return;
    const peerNodeId = formatNodeId(link.peer_chain_id, link.peer_account);
    this.ensurePeerNode(nodeMap, peerNodeId, link.peer_chain_id, link.peer_account, shortNameByNodeId);
    const edge = this.buildDirectGraphEdge(localNodeId, peerNodeId, link);
    edgeMap.set(edge.id, edge);
  }

  private ensurePeerNode(
    nodeMap: Map<string, FederationGraphNodeDTO>,
    peerNodeId: string,
    chainId: string,
    account: string,
    shortNameByNodeId: Map<string, string>,
  ): void {
    if (nodeMap.has(peerNodeId)) return;
    nodeMap.set(peerNodeId, {
      nodeId: peerNodeId,
      chainId,
      account,
      isLocal: false,
      shortName: shortNameByNodeId.get(peerNodeId) ?? account,
      seq: '0',
      announcedAt: null,
      neighbors: [],
    });
  }

  private buildDirectGraphEdge(
    localNodeId: string,
    peerNodeId: string,
    link: IntercoopLinkDomainEntity,
  ): FederationGraphEdgeDTO {
    const edgeKey = String(link.edge_key).toLowerCase();
    const pairId = [localNodeId, peerNodeId].sort().join('--');
    const protoMin = link.protocol_min ?? 1;
    const protoMax = link.protocol_max ?? 1;
    return {
      id: pairId,
      sourceNodeId: localNodeId,
      targetNodeId: peerNodeId,
      edgeKey,
      status: link.status,
      enabledApps: link.enabled_apps ?? [],
      lagSeconds: this.peerConsumer.getPeerLagSeconds(edgeKey) ?? null,
      protocolRange: `v${protoMin}–v${protoMax}`,
      openBalanceLimit: link.open_balance_limit ?? '0.0000 RUB',
      outboundBalance: link.outbound_balance ?? '0.0000 RUB',
      inboundBalance: link.inbound_balance ?? '0.0000 RUB',
      clearingWeight: computeCurrentWeightDisplay(link),
      isDirect: true,
      degradedReason: link.degraded_reason ?? null,
    };
  }

  private addRemoteEdgesToGraph(
    nodeMap: Map<string, FederationGraphNodeDTO>,
    edgeMap: Map<string, FederationGraphEdgeDTO>,
    localNodeId: string,
    state: IntercoopGraphStateItem,
  ): void {
    const sourceNodeId = formatNodeId(state.node_chain_id, state.node_account);
    for (const neighbor of state.neighbors) {
      const targetNodeId = formatNodeId(neighbor.peer_chain_id, neighbor.peer);
      if (!nodeMap.has(targetNodeId)) {
        nodeMap.set(targetNodeId, {
          nodeId: targetNodeId,
          chainId: neighbor.peer_chain_id,
          account: neighbor.peer,
          isLocal: targetNodeId === localNodeId,
          shortName: neighbor.peer,
          seq: '0',
          announcedAt: null,
          neighbors: [],
        });
      }
      const pairId = [sourceNodeId, targetNodeId].sort().join('--');
      if (edgeMap.has(pairId)) continue;
      edgeMap.set(pairId, {
        id: pairId,
        sourceNodeId,
        targetNodeId,
        edgeKey: sourceNodeId === localNodeId ? edgeKeyOf(neighbor.peer_chain_id, neighbor.peer) : null,
        status: neighbor.status,
        enabledApps: neighbor.apps,
        lagSeconds: null,
        protocolRange: null,
        openBalanceLimit: null,
        outboundBalance: null,
        inboundBalance: null,
        clearingWeight: null,
        isDirect: sourceNodeId === localNodeId || targetNodeId === localNodeId,
        degradedReason: null,
      });
    }
  }
}
