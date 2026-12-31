import {
  IntercoopErrorCode,
  IntercoopManifestMode,
} from '@coopenomics/intercoop';
import config from '~/config/config';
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
});
