import { performance } from 'node:perf_hooks';
import { PrivateKey } from '@wharfkit/antelope';
import {
  COMPATIBILITY_MANIFEST_SCHEMA_VERSION,
  edgeIdOf,
  edgeKeyOf,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type CompatibilityManifest,
} from '@coopenomics/intercoop';
import {
  linkStatusResponseSchema,
  signedCompatibilityManifestSchema,
  wellKnownIntercoopDescriptorSchema,
} from '@coopenomics/intercoop/schemas';
import config from '~/config/config';
import { WellKnownController } from '~/application/intercoop/controllers/well-known.controller';
import { IntercoopPublicController } from '~/application/intercoop/controllers/intercoop-public.controller';
import { IntercoopLinkController } from '~/application/intercoop/controllers/intercoop-link.controller';
import { IntercoopLinkService } from '~/application/intercoop/services/intercoop-link.service';
import { CompatibilityManifestService } from '~/application/intercoop/services/compatibility-manifest.service';
import { IntercoopAuthGuard, type AuthenticatedIntercoopPeer } from '~/application/intercoop/guards/intercoop-auth.guard';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { signIntercoopRequestHeaders } from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import type { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';
import type { IntercoopReplayStore, PermissionKeyCache } from '~/infrastructure/intercoop/redis/intercoop-redis.stores';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type { IntercoopManifestCacheRepository } from '~/domain/intercoop/repositories/intercoop-manifest-cache.repository';
import type { DiscoveryAttestationService } from '~/application/intercoop/services/discovery-attestation.service';
import type { BlockchainPort } from '~/domain/common/ports/blockchain.port';
import type { VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import type { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { signCompatibilityManifestPayload } from '../../../scripts/sign-intercoop-manifest';

const PEER_CHAIN = 'd'.repeat(64);
const PEER_ACCOUNT = 'coopgamma';
const EDGE_KEY = edgeKeyOf(PEER_CHAIN, PEER_ACCOUNT);
const HASH_REG = '1'.repeat(64);
const HASH_SOV = '2'.repeat(64);
const HASH_MKT = '3'.repeat(64);

function sampleManifest(version = 1): CompatibilityManifest {
  return {
    schema_version: COMPATIBILITY_MANIFEST_SCHEMA_VERSION,
    version,
    published_at: '2026-12-30T10:00:00.000Z',
    protocol_min: 1,
    protocol_max: 1,
    jurisdictions: {
      RU: {
        jurisdiction: 'RU',
        allowed_units: ['RUB'],
        core_contracts: {
          registrator: { allowed_code_hashes: [HASH_REG] },
          soviet: { allowed_code_hashes: [HASH_SOV] },
        },
      },
    },
    apps: {
      marketplace: {
        app: 'marketplace',
        allowed_dto_versions: ['1.0'],
        contracts: { marketplace: { allowed_code_hashes: [HASH_MKT] } },
      },
    },
  };
}

describe('Intercoop Controllers (OpenAPI v1) & NFR3 benchmark (< 50 мс)', () => {
  const anoPriv = PrivateKey.generate('K1');
  const anoWif = anoPriv.toWif();
  const anoPub = anoPriv.toPublic().toString();
  const signedManifest = signCompatibilityManifestPayload(sampleManifest(1), anoWif);

  const mockLogger = {
    setContext: jest.fn(),
    warn: jest.fn(),
    log: jest.fn(),
    debug: jest.fn(),
    error: jest.fn(),
  } as unknown as WinstonLoggerService;

  it('WellKnownController и IntercoopPublicController соответствуют схемам OpenAPI v1 из @coopenomics/intercoop', async () => {
    const manifestService = {
      getActiveAnoManifest: jest.fn().mockResolvedValue(signedManifest),
    } as unknown as CompatibilityManifestService;

    const appsCatalog = {
      listFederationApps: jest.fn().mockReturnValue([{ app: 'marketplace', dto_versions: ['1.0'] }]),
      getFederationApp: jest.fn(),
    };

    const orgRepo = {
      findByUsername: jest.fn().mockResolvedValue({
        short_name: 'ПК ВОСХОД',
        full_name: 'Потребительский кооператив ВОСХОД',
        country: 'RU',
        details: { inn: '7701234567', ogrn: '1207700123456' },
      }),
    };

    const wellKnown = new WellKnownController(
      manifestService,
      appsCatalog,
      orgRepo as never,
      null,
    );
    const descriptor = await wellKnown.getDescriptor();
    expect(() => wellKnownIntercoopDescriptorSchema.parse(descriptor)).not.toThrow();
    expect(descriptor.manifest_hash).toBe(signedManifest.manifest_hash);
    expect(descriptor.apps).toEqual([{ app: 'marketplace', dto_versions: ['1.0'] }]);
    expect(descriptor.organization?.short_name).toBe('ПК ВОСХОД');

    const publicController = new IntercoopPublicController(manifestService);
    const served = await publicController.getManifest();
    expect(() => signedCompatibilityManifestSchema.parse(served)).not.toThrow();
    expect(served.manifest_hash).toBe(signedManifest.manifest_hash);

    // Если манифест не загружен → 503 INTERCOOP_ENGINE_UNAVAILABLE
    (manifestService.getActiveAnoManifest as jest.Mock).mockResolvedValueOnce(null);
    await expect(publicController.getManifest()).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
      httpStatus: 503,
    });
  });

  it('IntercoopLinkController обслуживает propose/app-enable/pause/resume/suspend и проверяет оферту ЦПП и ПДн', async () => {
    const activeLink = new IntercoopLinkDomainEntity(
      {
        _id: 'l-1',
        status: IntercoopLinkStatus.ACTIVE,
        present: true,
        block_num: 1,
        endpoint_url: 'https://gamma.example',
        peer_rpc_url: 'https://rpc.gamma.example',
      },
      {
        link_id: edgeIdOf(EDGE_KEY),
        coopname: 'voskhod',
        edge_key: EDGE_KEY,
        peer_chain_id: PEER_CHAIN,
        peer_account: PEER_ACCOUNT,
        blockchain_status: 1,
        manifest_mode: IntercoopManifestMode.ANO_SIGNED,
        manifest_hash: signedManifest.manifest_hash,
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
    );

    const linkRepo = {
      findByEdgeKey: jest.fn().mockResolvedValue(activeLink),
      updateOffchainMeta: jest.fn().mockResolvedValue(undefined),
    } as unknown as IntercoopLinkRepository;

    const attestation = {
      attestPeerLevel1: jest.fn().mockResolvedValue({ ok: true }),
      attestPeerLevel2App: jest.fn().mockResolvedValue({ ok: true }),
      checkMutualMembership: jest.fn().mockResolvedValue({
        peerIsMemberLocally: true,
        localIsMemberAtPeer: true,
        isMutual: true,
        sameChain: false,
      }),
    } as unknown as DiscoveryAttestationService;

    const offerHash = 'e'.repeat(64);
    const multiChainClient = {
      registerRpcUrl: jest.fn(),
      getLinkRow: jest.fn().mockResolvedValue({
        id: edgeIdOf(EDGE_KEY),
        edge_key: EDGE_KEY,
        status: 1,
      }),
      getTableRows: jest.fn().mockResolvedValue({
        rows: [
          {
            username: PEER_ACCOUNT,
            programs: [{ program_id: '1', doc_hash: offerHash.toUpperCase(), version: 1, draft_id: 0, signed_at: '' }],
          },
        ],
        more: false,
      }),
    } as unknown as MultiChainReadClient;

    const blockchain = {
      initialize: jest.fn(),
      transact: jest.fn().mockResolvedValue({}),
    } as unknown as BlockchainPort;

    const vault = {
      getWif: jest.fn().mockResolvedValue('5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'),
    } as unknown as VaultDomainService;

    const linkService = new IntercoopLinkService(
      linkRepo,
      attestation,
      multiChainClient,
      blockchain,
      vault,
      mockLogger,
    );
    const controller = new IntercoopLinkController(linkService);

    const authPeer: AuthenticatedIntercoopPeer = {
      chain_id: PEER_CHAIN,
      account: PEER_ACCOUNT,
      edge_key: EDGE_KEY,
      public_key: anoPub,
    };
    const fakeReq = { intercoopPeer: authPeer } as never;

    // 1. app-enable с подписанной офертой ЦПП → успех + intercoop::enableapp
    const enabled = await controller.appEnable(fakeReq, {
      edge_key: EDGE_KEY,
      app: 'marketplace',
      dto_version: '1.0',
      offer_doc_hash: offerHash,
    });
    expect(() => linkStatusResponseSchema.parse(enabled)).not.toThrow();
    expect(enabled.enabled_apps).toContain('marketplace');
    expect(blockchain.transact).toHaveBeenCalledTimes(1);
    expect(multiChainClient.getTableRows).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        code: 'wallet',
        scope: config.coopname,
        table: 'users',
        lower_bound: PEER_ACCOUNT,
        upper_bound: PEER_ACCOUNT,
      }),
    );

    // 2. app-enable без подписанной оферты ЦПП → INTERCOOP_DOCUMENT_REQUIRED
    (multiChainClient.getTableRows as jest.Mock).mockResolvedValueOnce({ rows: [], more: false });
    await expect(
      controller.appEnable(fakeReq, {
        edge_key: EDGE_KEY,
        app: 'marketplace',
        dto_version: '1.0',
        offer_doc_hash: offerHash,
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_DOCUMENT_REQUIRED });

    // 3. pause из ACTIVE → статус PAUSED
    const paused = await controller.pause(fakeReq, {
      edge_key: EDGE_KEY,
      decision_doc_hash: 'f'.repeat(64),
      reason: '115-FZ temporary pause',
    });
    expect(paused.status).toBe(IntercoopLinkStatus.PAUSED);

    // 4. resume из ACTIVE (не в PAUSED) → INTERCOOP_INVALID_LINK_STATUS
    await expect(
      controller.resume(fakeReq, {
        edge_key: EDGE_KEY,
        decision_doc_hash: 'f'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS });

    // 5. ПДн физлица в теле запроса → INTERCOOP_PERSONAL_DATA_FORBIDDEN
    await expect(
      controller.pause(fakeReq, {
        edge_key: EDGE_KEY,
        decision_doc_hash: 'f'.repeat(64),
        passport_number: '123456',
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN });

    // 6. Повторный propose на уже ACTIVE связи не перезаписывает peer_rpc_url
    await controller.propose(fakeReq, {
      initiator: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
      endpoint_url: 'https://rogue.example',
      public_rpc_url: 'https://rogue-rpc.example',
      manifest_mode: IntercoopManifestMode.ANO_SIGNED,
      manifest_hash: signedManifest.manifest_hash,
      protocol_min: 1,
      protocol_max: 1,
      open_balance_limit: { amount: '0.0000', unit: 'RUB' },
      statement_doc_hash: 'a'.repeat(64),
    });
    expect(linkRepo.updateOffchainMeta).not.toHaveBeenCalled();

    // 7. accept отклоняется, если на цепи партнёра связь ещё не ACTIVE (например PROPOSED = 0)
    (multiChainClient.getLinkRow as jest.Mock).mockResolvedValueOnce({
      id: edgeIdOf(EDGE_KEY),
      edge_key: EDGE_KEY,
      status: 0,
    });
    await expect(
      controller.accept(fakeReq, {
        edge_key: EDGE_KEY,
        accepter: { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
        decision_doc_hash: 'b'.repeat(64),
        agreement_doc_hash: 'c'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS });

    // 8. suspend из PROPOSED запрещён (совпадает с proposesusp.cpp)
    (linkRepo.findByEdgeKey as jest.Mock).mockResolvedValueOnce({
      ...activeLink,
      status: IntercoopLinkStatus.PROPOSED,
      present: true,
    });
    await expect(
      controller.suspend(fakeReq, {
        edge_key: EDGE_KEY,
        decision_doc_hash: 'f'.repeat(64),
      }),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS });
  });

  it('NFR3 микробенчмарк: локальная проверка подписи + манифеста укладывается в < 50 мс (p95)', async () => {
    const peerPriv = PrivateKey.generate('K1');
    const peerWif = peerPriv.toWif();
    const peerPub = peerPriv.toPublic().toString();

    const replayStore = {
      claim: jest.fn().mockResolvedValue(true),
    } as unknown as IntercoopReplayStore;

    const keyCache = {
      get: jest.fn().mockResolvedValue([peerPub]),
      set: jest.fn(),
      invalidate: jest.fn(),
    } as unknown as PermissionKeyCache;

    const guard = new IntercoopAuthGuard(
      {} as MultiChainReadClient,
      keyCache,
      replayStore,
      {} as IntercoopLinkRepository,
    );

    const manifestService = new CompatibilityManifestService(
      {} as IntercoopManifestCacheRepository,
      {} as IntercoopLinkRepository,
      mockLogger,
    );

    const rawBody = JSON.stringify({ edge_key: EDGE_KEY, seq: '42' });
    const signedRequest = (i: number) => {
      const ts = new Date(Date.now() + i).toISOString();
      const headers = signIntercoopRequestHeaders({
        coop: PEER_ACCOUNT,
        chainId: PEER_CHAIN,
        method: 'POST',
        pathWithQuery: '/intercoop/clearing/confirm',
        rawBody,
        wif: peerWif,
        timestamp: ts,
      });
      return {
        method: 'POST',
        originalUrl: '/intercoop/clearing/confirm',
        url: '/intercoop/clearing/confirm',
        headers: {
          'x-coop': headers['X-Coop'],
          'x-chain': headers['X-Chain'],
          'x-timestamp': headers['X-Timestamp'],
          'x-signature': headers['X-Signature'],
        },
        rawBody: Buffer.from(rawBody, 'utf-8'),
      };
    };

    // Прогрев JIT
    for (let i = 0; i < 5; i += 1) {
      await guard.authenticateRequest(signedRequest(i));
      manifestService.verifyAnoSignedManifest(signedManifest, { anoPubKey: anoPub });
    }

    const durationsMs: number[] = [];
    const iterations = 40;
    for (let i = 0; i < iterations; i += 1) {
      const req = signedRequest(100 + i);
      const t0 = performance.now();
      await guard.authenticateRequest(req);
      const verified = manifestService.verifyAnoSignedManifest(signedManifest, { anoPubKey: anoPub });
      manifestService.verifyLevel1Contracts({
        manifest: verified.manifest,
        jurisdiction: 'RU',
        protocolMin: 1,
        protocolMax: 1,
        actualCodeHashes: { registrator: HASH_REG, soviet: HASH_SOV },
      });
      durationsMs.push(performance.now() - t0);
    }

    durationsMs.sort((a, b) => a - b);
    const p95 = durationsMs[Math.floor(durationsMs.length * 0.95) - 1];
    expect(p95).toBeLessThan(50);
  });
});
