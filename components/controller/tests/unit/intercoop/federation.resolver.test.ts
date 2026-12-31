import {
  IntercoopLinkStatus,
  IntercoopManifestMode,
  IntercoopObligationDirection,
} from '@coopenomics/intercoop';
import config from '~/config/config';
import { IntercoopReconciliationStatus } from '~/domain/intercoop/enums/intercoop.enums';
import { FederationResolver } from '~/application/intercoop/resolvers/federation.resolver';
import { IntercoopClearingLimitMode } from '~/application/intercoop/services/clearing-reconciliation.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';

describe('FederationResolver', () => {
  const edgeKey = 'e'.repeat(64);
  const peerChainId = '22'.repeat(32);

  function createSampleLink(overrides: Partial<IntercoopLinkDomainEntity> = {}): IntercoopLinkDomainEntity {
    const entity = new IntercoopLinkDomainEntity(
      {
        _id: edgeKey,
        present: true,
        status: IntercoopLinkStatus.ACTIVE,
        endpoint_url: 'https://partner1.example',
        peer_rpc_url: 'https://rpc.partner1.example',
        degraded_reason: null,
        peer_org_meta: { short_name: 'ПК Партнёр', country: 'RU' },
        last_attested_at: new Date('2026-12-31T00:00:00.000Z'),
        unreachable_since: null,
      },
      {
        link_id: '7',
        coopname: config.coopname,
        edge_key: edgeKey,
        peer_chain_id: peerChainId,
        peer_account: 'partner1',
        blockchain_status: 1,
        manifest_mode: IntercoopManifestMode.ANO_SIGNED,
        manifest_hash: 'f'.repeat(64),
        protocol_min: 1,
        protocol_max: 2,
        outbound_balance: '100.0000 RUB',
        inbound_balance: '30.0000 RUB',
        open_balance_limit: '500.0000 RUB',
        decayed_clearing_vol: '1000000',
        decay_updated_at: new Date('2026-12-31T00:00:00.000Z').toISOString(),
        ledger_chain_hash: 'd'.repeat(64),
        ledger_seq: '3',
        last_reconcile_hash: '',
        last_reconcile_at: null,
        enabled_apps: ['marketplace'],
      },
    );
    return Object.assign(entity, overrides);
  }

  function createHarness() {
    const link = createSampleLink();
    const linkRepo = {
      findAllByCoopname: jest.fn().mockResolvedValue([link]),
      findByEdgeKey: jest.fn().mockResolvedValue(link),
    };
    const graphStateRepo = {
      findAllActive: jest.fn().mockResolvedValue([]),
    };
    const holdRepo = {
      countActiveTotal: jest.fn().mockResolvedValue(2),
      countActiveByEdge: jest.fn().mockResolvedValue(2),
    };
    const ledgerEntryRepo = {
      findPaginatedByEdge: jest.fn().mockResolvedValue({
        items: [
          {
            edge_key: edgeKey,
            seq: '3',
            direction: IntercoopObligationDirection.OUTBOUND,
            app: 'marketplace',
            amount: '100.0000',
            unit: 'RUB',
            op_ref: 'order-1',
            doc_hash: '1'.repeat(64),
            ledger_chain_hash: '2'.repeat(64),
            reconcile_period_id: null,
            block_num: 12345,
            trx_id: '3'.repeat(64),
            created_at: new Date('2026-12-31T00:00:00.000Z'),
          },
        ],
        totalCount: 1,
        totalPages: 1,
        currentPage: 1,
      }),
    };
    const reconciliationRepo = {
      hasUnresolvedMismatch: jest.fn().mockResolvedValue(false),
      findPaginatedByEdge: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'rec-1',
            edge_key: edgeKey,
            period_id: '2026-12',
            status: IntercoopReconciliationStatus.RECONCILED,
            from_seq: '1',
            to_seq: '3',
            expected_ledger_hash: 'd'.repeat(64),
            reconcile_act_hash: '9'.repeat(64),
            outbound_total: '100.0000',
            inbound_total: '30.0000',
            net_amount: '70.0000',
            unit: 'RUB',
            settlement_reference: null,
            settled_at: null,
            created_at: new Date('2026-12-31T00:00:00.000Z'),
            updated_at: new Date('2026-12-31T00:00:00.000Z'),
          },
        ],
        totalCount: 1,
        totalPages: 1,
        currentPage: 1,
      }),
    };
    const discoveryService = {
      discoverPeer: jest.fn().mockResolvedValue({
        protocol_min: 1,
        protocol_max: 2,
        chain_id: peerChainId,
        account: 'partner1',
        public_rpc_url: 'https://rpc.partner1.example',
        api_base_url: 'https://partner1.example',
        manifest_mode: IntercoopManifestMode.ANO_SIGNED,
        manifest_hash: 'f'.repeat(64),
        apps: [{ app: 'marketplace', dto_versions: ['1'] }],
        organization: { short_name: 'ПК Партнёр', country: 'RU' },
      }),
      attestPeerLevel1: jest.fn().mockResolvedValue({ ok: true }),
      checkMutualMembership: jest.fn().mockResolvedValue({
        isMutual: true,
        peerIsMemberLocally: true,
        localIsMemberAtPeer: true,
        sameChain: false,
      }),
      evaluateAndSyncLinkHealth: jest.fn().mockResolvedValue({
        next_status: IntercoopLinkStatus.ACTIVE,
        reason_code: undefined,
      }),
    };
    const linkService = {
      getGovernanceSummary: jest.fn().mockResolvedValue({
        edge_key: edgeKey,
        status: IntercoopLinkStatus.ACTIVE,
        active_holds_count: 2,
        outbound_balance: '100.0000 RUB',
        inbound_balance: '30.0000 RUB',
        net_balance: '70.0000 RUB',
        unit: 'RUB',
        has_unresolved_mismatch: false,
        can_close_link: false,
      }),
      proposeLinkOnChain: jest.fn().mockResolvedValue({ edge_key: edgeKey, transaction_id: 'tx-1' }),
      proposePauseOnChain: jest.fn().mockResolvedValue({ edge_key: edgeKey, transaction_id: 'tx-2' }),
      proposeResumeOnChain: jest.fn().mockResolvedValue({ edge_key: edgeKey, transaction_id: 'tx-3' }),
      proposeSuspendOnChain: jest.fn().mockResolvedValue({ edge_key: edgeKey, transaction_id: 'tx-4' }),
      closeLinkOnChain: jest.fn().mockResolvedValue({ edge_key: edgeKey, transaction_id: 'tx-5' }),
      enableAppOnChain: jest.fn().mockResolvedValue({ edge_key: edgeKey, status: IntercoopLinkStatus.ACTIVE }),
    };
    const clearingService = {
      getEdgeBalance: jest.fn().mockResolvedValue({
        peer: { chain_id: peerChainId, account: 'partner1' },
        outbound_balance: { amount: '100.0000', unit: 'RUB' },
        inbound_balance: { amount: '30.0000', unit: 'RUB' },
        open_balance_limit: { amount: '500.0000', unit: 'RUB' },
        available_outbound_limit: { amount: '430.0000', unit: 'RUB' },
        ledger_seq: '3',
        ledger_chain_hash: 'd'.repeat(64),
      }),
      getPeriodBreakdown: jest.fn().mockResolvedValue({
        unit: 'RUB',
        limit_mode: IntercoopClearingLimitMode.CLEARING,
        has_unresolved_mismatch: false,
        offset_amount: '30.0000',
        net_amount: '70.0000',
        net_direction: IntercoopObligationDirection.OUTBOUND,
      }),
      initiatePeriodReconciliation: jest.fn().mockResolvedValue({
        reconciliation: {
          edge_key: edgeKey,
          period_id: '2026-12',
          status: IntercoopReconciliationStatus.PENDING_SIGN,
        },
        act_doc_hash: '8'.repeat(64),
        peer_accepted: true,
      }),
      finalizePeriodReconciliation: jest.fn().mockResolvedValue({
        edge_key: edgeKey,
        period_id: '2026-12',
        reconciliation: { status: IntercoopReconciliationStatus.RECONCILED },
        reconcile_act_hash: '9'.repeat(64),
      }),
      recordBankSettlement: jest.fn().mockResolvedValue({
        edge_key: edgeKey,
        period_id: '2026-12',
        status: IntercoopReconciliationStatus.SETTLED,
        settlement_hash: '7'.repeat(64),
      }),
    };
    const peerConsumer = {
      getPeerLagSeconds: jest.fn().mockReturnValue(4),
    };

    const resolver = new FederationResolver(
      linkRepo as never,
      graphStateRepo as never,
      holdRepo as never,
      ledgerEntryRepo as never,
      reconciliationRepo as never,
      discoveryService as never,
      linkService as never,
      clearingService as never,
      peerConsumer as never,
    );

    return {
      resolver,
      linkService,
      clearingService,
      discoveryService,
    };
  }

  it('собирает граф федерации, список связей и сводку клиринга', async () => {
    const { resolver } = createHarness();

    const graph = await resolver.federationGraph();
    expect(graph.activeLinksCount).toBe(1);
    expect(graph.totalActiveHolds).toBe(2);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0].isDirect).toBe(true);
    expect(graph.edges[0].lagSeconds).toBe(4);

    const links = await resolver.federationLinks(undefined, { page: 1, limit: 10, sortOrder: 'DESC' });
    expect(links.totalCount).toBe(1);
    expect(links.items[0].peerAccount).toBe('partner1');

    const clearing = await resolver.federationClearingSummary({ edgeKey });
    expect(clearing.limitMode).toBe(IntercoopClearingLimitMode.CLEARING);
    expect(clearing.hasUnresolvedMismatch).toBe(false);
    expect(clearing.availableOutboundLimit).toBe('430.0000 RUB');

    const entries = await resolver.federationLedgerEntries({ edgeKey }, { page: 1, limit: 10, sortOrder: 'DESC' });
    expect(entries.items[0].docHash).toBe('1'.repeat(64));

    const recs = await resolver.federationReconciliations({ edgeKey }, { page: 1, limit: 10, sortOrder: 'DESC' });
    expect(recs.items[0].periodId).toBe('2026-12');
  });

  it('выполняет discovery партнёра с маппингом api_base_url и country', async () => {
    const { resolver } = createHarness();

    const res = await resolver.federationDiscoverPeer({ domainOrUrl: 'partner1.example' });
    expect(res.endpointUrl).toBe('https://partner1.example');
    expect(res.organization?.jurisdiction).toBe('RU');
    expect(res.level1Attested).toBe(true);
    expect(res.mutualMembership).toBe(true);
  });

  it('делегирует управленческие и клиринговые мутации сервисам федерации', async () => {
    const { resolver, linkService, clearingService } = createHarness();

    const proposed = await resolver.federationProposeLink(
      { username: 'chairman1' },
      {
        peerChainId,
        peerAccount: 'partner1',
        endpointUrl: 'https://partner1.example',
        peerRpcUrl: 'https://rpc.partner1.example',
        manifestMode: IntercoopManifestMode.ANO_SIGNED,
        manifestHash: 'f'.repeat(64),
        protocolMin: 1,
        protocolMax: 2,
        openBalanceLimitAmount: '500.0000',
        accountingUnit: 'RUB',
      },
    );
    expect(proposed.status).toBe(IntercoopLinkStatus.PROPOSED);
    expect(linkService.proposeLinkOnChain).toHaveBeenCalledTimes(1);

    const paused = await resolver.federationProposePause(
      { username: 'chairman1' },
      { edgeKey, reason: 'Плановое обслуживание' },
    );
    expect(paused.transactionId).toBe('tx-2');

    const init = await resolver.federationInitiateReconciliation({
      edgeKey,
      periodId: '2026-12',
      notifyPeer: true,
    });
    expect(init.peerAccepted).toBe(true);
    expect(clearingService.initiatePeriodReconciliation).toHaveBeenCalledTimes(1);

    const settled = await resolver.federationRecordBankSettlement({
      edgeKey,
      periodId: '2026-12',
      direction: IntercoopObligationDirection.OUTBOUND,
      amount: '70.0000',
      unit: 'RUB',
      settlementReference: 'ПП № 145',
    });
    expect(settled.status).toBe(IntercoopReconciliationStatus.SETTLED);
  });
});
