import {
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
} from '@coopenomics/intercoop';
import config from '~/config/config';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { IntercoopLinkService } from '~/application/intercoop/services/intercoop-link.service';

describe('IntercoopLinkService — исходящее предложение связи', () => {
  const peerChainId = '22'.repeat(32);
  const peerAccount = 'partner1';
  const manifestHash = 'f'.repeat(64);

  function createHarness() {
    const linkRepo = {
      findByEdgeKey: jest.fn(),
      updateOffchainMeta: jest.fn().mockResolvedValue(undefined),
    };
    const attestation = {
      attestPeerLevel1: jest.fn().mockResolvedValue({ ok: true }),
      discoverPeer: jest.fn().mockResolvedValue({
        organization: { full_name: 'Потребительский кооператив «ПАРТНЁР»' },
      }),
    };
    const multiChainClient = {};
    const blockchain = {
      initialize: jest.fn(),
      transact: jest.fn().mockResolvedValue({ transaction_id: 'tx-1' }),
    };
    const vault = {
      getWif: jest.fn().mockResolvedValue('WIF'),
    };
    const logger = {
      setContext: jest.fn(),
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };
    const documentBundleService = {
      storeIntercoopDocument: jest.fn().mockResolvedValue({ doc_hash: 'a'.repeat(64) }),
      countersignAsCoop: jest.fn().mockResolvedValue(undefined),
      buildChainDocumentForContract: jest.fn().mockResolvedValue({
        version: '2.0',
        hash: 'b'.repeat(64),
        doc_hash: 'a'.repeat(64),
        meta_hash: 'c'.repeat(64),
        meta: '{}',
        signatures: [
          {
            id: 1,
            signer: config.coopname,
            public_key: 'PUB',
            signature: 'SIG',
            signed_at: '2026-12-31T00:00:00',
            signed_hash: 'd'.repeat(64),
            meta: '{}',
          },
        ],
      }),
    };

    const service = new IntercoopLinkService(
      linkRepo as never,
      attestation as never,
      multiChainClient as never,
      blockchain as never,
      vault as never,
      logger as never,
      null,
      documentBundleService as never,
    );

    return { service, linkRepo, attestation, blockchain, documentBundleService };
  }

  function proposeInput(overrides: Record<string, unknown> = {}) {
    return {
      username: 'chairman1',
      peerChainId,
      peerAccount,
      endpointUrl: 'https://partner1.example/',
      peerRpcUrl: 'https://rpc.partner1.example/',
      manifestMode: IntercoopManifestMode.ANO_SIGNED,
      manifestHash,
      protocolMin: 1,
      protocolMax: 2,
      openBalanceLimitAmount: '500.0000',
      accountingUnit: 'RUB',
      ...overrides,
    };
  }

  it('выносит черновик от имени кооператива, чья подпись стоит в заявлении', async () => {
    const { service, blockchain, documentBundleService, linkRepo } = createHarness();

    const result = await service.proposeLinkOnChain(proposeInput());

    expect(result.edge_key).toHaveLength(64);
    expect(blockchain.transact).toHaveBeenCalledTimes(1);
    const action = blockchain.transact.mock.calls[0][0];
    expect(action.name).toBe('proposelink');
    expect(action.data.username).toBe(config.coopname);
    expect(action.data.open_balance_limit).toBe('500.0000 RUB');
    expect(action.data.statement.hash).toBe('b'.repeat(64));
    expect(documentBundleService.storeIntercoopDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        meta: expect.objectContaining({
          kind: 'iclink',
          edge_key: result.edge_key,
          peer_account: peerAccount,
          peer_full_name: 'Потребительский кооператив «ПАРТНЁР»',
          accounting_unit: 'RUB',
          open_balance_limit: '500.0000 RUB',
          manifest_mode: IntercoopManifestMode.ANO_SIGNED,
          manifest_hash: manifestHash,
          protocol_min: 1,
          protocol_max: 2,
        }),
      }),
    );
    expect(documentBundleService.countersignAsCoop).toHaveBeenCalledTimes(1);
    expect(linkRepo.updateOffchainMeta).toHaveBeenCalledWith(result.edge_key, {
      endpoint_url: 'https://partner1.example',
      peer_rpc_url: 'https://rpc.partner1.example',
      last_attested_at: expect.any(Date),
    });
  });

  it('использует заранее подписанное заявление пайщика как автора повестки', async () => {
    const { service, blockchain, documentBundleService } = createHarness();
    documentBundleService.buildChainDocumentForContract.mockResolvedValueOnce({
      version: '2.0',
      hash: 'b'.repeat(64),
      doc_hash: 'a'.repeat(64),
      meta_hash: 'c'.repeat(64),
      meta: '{}',
      signatures: [
        {
          id: 1,
          signer: 'chairman1',
          public_key: 'PUB',
          signature: 'SIG',
          signed_at: '2026-12-31T00:00:00',
          signed_hash: 'd'.repeat(64),
          meta: '{}',
        },
      ],
    });

    await service.proposeLinkOnChain(
      proposeInput({ statementDocHash: 'a'.repeat(64) }),
    );

    expect(documentBundleService.storeIntercoopDocument).not.toHaveBeenCalled();
    expect(blockchain.transact.mock.calls[0][0].data.username).toBe('chairman1');
  });

  it('отклоняет некорректную сумму и непройденную аттестацию до обращения в цепь', async () => {
    const { service, blockchain, attestation } = createHarness();

    await expect(
      service.proposeLinkOnChain(proposeInput({ openBalanceLimitAmount: 'abc' })),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_AMOUNT });

    attestation.attestPeerLevel1.mockResolvedValueOnce({
      ok: false,
      reasonCode: IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED,
    });
    await expect(service.proposeLinkOnChain(proposeInput())).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED,
    });
    expect(blockchain.transact).not.toHaveBeenCalled();
  });

  it('сохраняет в заявлении о паузе данные партнёра для протокола Совета icpause', async () => {
    const { service, linkRepo, documentBundleService } = createHarness();
    const edgeKey = 'e'.repeat(64);
    linkRepo.findByEdgeKey.mockResolvedValueOnce(
      new IntercoopLinkDomainEntity(
        {
          _id: edgeKey,
          present: true,
          status: IntercoopLinkStatus.ACTIVE,
          peer_org_meta: { full_name: 'Потребительский кооператив «ПАРТНЁР»' },
        },
        {
          link_id: '1',
          coopname: config.coopname,
          edge_key: edgeKey,
          peer_chain_id: peerChainId,
          peer_account: peerAccount,
          blockchain_status: 1,
          manifest_mode: IntercoopManifestMode.ANO_SIGNED,
          manifest_hash: manifestHash,
          protocol_min: 1,
          protocol_max: 1,
          outbound_balance: '0.0000 RUB',
          inbound_balance: '0.0000 RUB',
          open_balance_limit: '0.0000 RUB',
          decayed_clearing_vol: '0',
          decay_updated_at: null,
          ledger_chain_hash: '0'.repeat(64),
          ledger_seq: '0',
          last_reconcile_hash: '0'.repeat(64),
          last_reconcile_at: null,
          enabled_apps: [],
        },
      ),
    );

    await service.proposePauseOnChain({ username: 'chairman1', edgeKey, reason: 'проверка банка' });

    expect(documentBundleService.storeIntercoopDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        meta: expect.objectContaining({
          kind: 'icpause',
          edge_key: edgeKey,
          peer_account: peerAccount,
          peer_full_name: 'Потребительский кооператив «ПАРТНЁР»',
          reason: 'проверка банка',
        }),
      }),
    );
  });

  it('разрешает закрыть остановленное ребро без операций без Акта сверки, но требует Акт при ledger_seq > 0', async () => {
    const { service, linkRepo } = createHarness();
    const edgeKey = 'e'.repeat(64);
    const makeSuspended = (ledgerSeq: string, lastReconcileHash: string) =>
      new IntercoopLinkDomainEntity(
        { _id: edgeKey, present: true, status: IntercoopLinkStatus.SUSPENDED },
        {
          link_id: '1',
          coopname: config.coopname,
          edge_key: edgeKey,
          peer_chain_id: peerChainId,
          peer_account: peerAccount,
          blockchain_status: 4,
          manifest_mode: IntercoopManifestMode.ANO_SIGNED,
          manifest_hash: manifestHash,
          protocol_min: 1,
          protocol_max: 1,
          outbound_balance: '0.0000 RUB',
          inbound_balance: '0.0000 RUB',
          open_balance_limit: '0.0000 RUB',
          decayed_clearing_vol: '0',
          decay_updated_at: null,
          ledger_chain_hash: '0'.repeat(64),
          ledger_seq: ledgerSeq,
          last_reconcile_hash: lastReconcileHash,
          last_reconcile_at: null,
          enabled_apps: [],
        },
      );

    linkRepo.findByEdgeKey.mockResolvedValueOnce(makeSuspended('0', '0'.repeat(64)));
    expect((await service.getGovernanceSummary(edgeKey)).can_close_link).toBe(true);

    linkRepo.findByEdgeKey.mockResolvedValueOnce(makeSuspended('3', '0'.repeat(64)));
    expect((await service.getGovernanceSummary(edgeKey)).can_close_link).toBe(false);

    linkRepo.findByEdgeKey.mockResolvedValueOnce(makeSuspended('3', 'a'.repeat(64)));
    expect((await service.getGovernanceSummary(edgeKey)).can_close_link).toBe(true);
  });
});
