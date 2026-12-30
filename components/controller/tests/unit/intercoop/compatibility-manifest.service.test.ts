import { PrivateKey } from '@wharfkit/antelope';
import {
  COMPATIBILITY_MANIFEST_SCHEMA_VERSION,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type CompatibilityManifest,
} from '@coopenomics/intercoop';
import { CompatibilityManifestService } from '~/application/intercoop/services/compatibility-manifest.service';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type {
  IntercoopManifestCacheItem,
  IntercoopManifestCacheRepository,
} from '~/domain/intercoop/repositories/intercoop-manifest-cache.repository';
import type { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { signCompatibilityManifestPayload } from '../../../scripts/sign-intercoop-manifest';

const HASH_REG = '1'.repeat(64);
const HASH_SOV = '2'.repeat(64);
const HASH_LEDGER = '3'.repeat(64);
const HASH_INTERCOOP = '4'.repeat(64);
const HASH_MARKET = '5'.repeat(64);

function makeManifest(version: number): CompatibilityManifest {
  return {
    schema_version: COMPATIBILITY_MANIFEST_SCHEMA_VERSION,
    version,
    published_at: '2026-12-30T10:00:00.000Z',
    protocol_min: 1,
    protocol_max: 2,
    jurisdictions: {
      RU: {
        jurisdiction: 'RU',
        allowed_units: ['RUB'],
        core_contracts: {
          registrator: { allowed_code_hashes: [HASH_REG] },
          soviet: { allowed_code_hashes: [HASH_SOV] },
          ledger2: { allowed_code_hashes: [HASH_LEDGER] },
          intercoop: { allowed_code_hashes: [HASH_INTERCOOP] },
        },
      },
    },
    apps: {
      marketplace: {
        app: 'marketplace',
        allowed_dto_versions: ['1.0', '1.1'],
        contracts: {
          marketplace: { allowed_code_hashes: [HASH_MARKET] },
        },
        jurisdictions: ['RU'],
      },
    },
  };
}

describe('CompatibilityManifestService (FR10–FR12, NFR3)', () => {
  const anoKey = PrivateKey.generate('K1');
  const anoWif = anoKey.toWif();
  const anoPub = anoKey.toPublic().toString();
  const strangerKey = PrivateKey.generate('K1');

  let cacheMap: Map<string, IntercoopManifestCacheItem>;
  let manifestCacheRepo: jest.Mocked<IntercoopManifestCacheRepository>;
  let linkRepo: jest.Mocked<Pick<IntercoopLinkRepository, 'findByStatuses'>>;
  let logger: jest.Mocked<Pick<WinstonLoggerService, 'setContext' | 'warn' | 'log' | 'debug' | 'error'>>;
  let service: CompatibilityManifestService;

  beforeEach(() => {
    cacheMap = new Map();

    manifestCacheRepo = {
      findByHash: jest.fn(async (hash) => cacheMap.get(hash.toLowerCase()) ?? null),
      findLatestByMode: jest.fn(async (mode) => {
        const matching = [...cacheMap.values()]
          .filter((item) => item.mode === mode)
          .sort((a, b) => b.version - a.version);
        return matching[0] ?? null;
      }),
      upsert: jest.fn(async (item) => {
        cacheMap.set(item.manifest_hash.toLowerCase(), item);
      }),
    };

    linkRepo = {
      findByStatuses: jest.fn().mockResolvedValue([]),
    };

    logger = {
      setContext: jest.fn(),
      warn: jest.fn(),
      log: jest.fn(),
      debug: jest.fn(),
      error: jest.fn(),
    };

    service = new CompatibilityManifestService(
      manifestCacheRepo,
      linkRepo as unknown as IntercoopLinkRepository,
      logger as unknown as WinstonLoggerService,
    );
  });

  it('ANO_SIGNED: проверяет подпись sha256(JCS(manifest)) через CLI-хелпер и отклоняет чужую подпись', () => {
    const signed = signCompatibilityManifestPayload(makeManifest(1), anoWif);

    const verified = service.verifyAnoSignedManifest(signed, { anoPubKey: anoPub });
    expect(verified.manifest_hash).toBe(signed.manifest_hash);
    expect(verified.signer_public_key).toBe(anoPub);

    // Чужая подпись отклоняется
    const forged = signCompatibilityManifestPayload(makeManifest(1), strangerKey.toWif());
    expect(() => service.verifyAnoSignedManifest(forged, { anoPubKey: anoPub })).toThrow(
      expect.objectContaining({ code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE }),
    );

    // Изменённый manifest_hash отклоняется
    expect(() =>
      service.verifyAnoSignedManifest({ ...signed, manifest_hash: 'f'.repeat(64) }, { anoPubKey: anoPub }),
    ).toThrow(expect.objectContaining({ code: IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH }));
  });

  it('ANO_SIGNED: защищает от downgrade по монотонной версии манифеста', () => {
    const v2 = signCompatibilityManifestPayload(makeManifest(2), anoWif);
    const v1 = signCompatibilityManifestPayload(makeManifest(1), anoWif);

    const verifiedV2 = service.verifyAnoSignedManifest(v2, { anoPubKey: anoPub, minVersion: 1 });
    expect(verifiedV2.manifest.version).toBe(2);

    expect(() =>
      service.verifyAnoSignedManifest(v1, { anoPubKey: anoPub, minVersion: 2 }),
    ).toThrow(expect.objectContaining({ code: IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH }));
  });

  it('PINNED_CUSTOM: сверяет sha256(JCS(custom_manifest)) против записи в цепи и сохраняет в кэш', async () => {
    const custom = makeManifest(1);
    const expectedHash = service.computeManifestHash(custom);

    const stored = await service.verifyAndStorePinnedManifest(custom, expectedHash, 'council://decision');
    expect(stored.manifest_hash).toBe(expectedHash);

    const resolved = await service.resolveManifestForLink(IntercoopManifestMode.PINNED_CUSTOM, expectedHash);
    expect(resolved?.manifest_hash).toBe(expectedHash);

    // Неверный хэш отклоняется
    await expect(
      service.verifyAndStorePinnedManifest(custom, 'a'.repeat(64)),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH });
  });

  it('verifyLevel1Contracts и verifyLevel2App проверяют хэши контрактов, протокол и версии DTO', () => {
    const manifest = makeManifest(1);

    expect(
      service.verifyLevel1Contracts({
        manifest,
        jurisdiction: 'RU',
        protocolMin: 1,
        protocolMax: 1,
        actualCodeHashes: {
          registrator: HASH_REG,
          soviet: HASH_SOV,
          ledger2: HASH_LEDGER,
          intercoop: HASH_INTERCOOP,
        },
      }),
    ).toEqual({ ok: true });

    expect(
      service.verifyLevel1Contracts({
        manifest,
        jurisdiction: 'RU',
        protocolMin: 1,
        protocolMax: 1,
        actualCodeHashes: {
          registrator: HASH_REG,
          soviet: '9'.repeat(64),
          ledger2: HASH_LEDGER,
          intercoop: HASH_INTERCOOP,
        },
      }),
    ).toMatchObject({ ok: false, reasonCode: IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED });

    expect(
      service.verifyLevel1Contracts({
        manifest,
        jurisdiction: 'RU',
        protocolMin: 3,
        protocolMax: 4,
        actualCodeHashes: {},
      }),
    ).toMatchObject({ ok: false, reasonCode: IntercoopErrorCode.INTERCOOP_PROTOCOL_INCOMPATIBLE });

    expect(
      service.verifyLevel2App({
        manifest,
        app: 'marketplace',
        peerDtoVersions: ['1.1'],
        localDtoVersions: ['1.0', '1.1'],
        actualAppCodeHashes: { marketplace: HASH_MARKET },
        jurisdiction: 'RU',
      }),
    ).toMatchObject({ ok: true });

    expect(
      service.verifyLevel2App({
        manifest,
        app: 'marketplace',
        peerDtoVersions: ['2.0'],
        localDtoVersions: ['1.0'],
        actualAppCodeHashes: { marketplace: HASH_MARKET },
        jurisdiction: 'RU',
      }),
    ).toMatchObject({ ok: false, reasonCode: IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED });

    expect(
      service.verifyLevel2App({
        manifest,
        app: 'marketplace',
        peerDtoVersions: ['1.0'],
        localDtoVersions: ['1.0'],
        actualAppCodeHashes: { marketplace: '0'.repeat(64) },
        jurisdiction: 'RU',
      }),
    ).toMatchObject({ ok: false, reasonCode: IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED });
  });

  it('возвращает закэшированный манифест из БД в пределах TTL без сетевых запросов', async () => {
    const signed = signCompatibilityManifestPayload(makeManifest(3), anoWif);
    const nowMs = Date.now();
    cacheMap.set(signed.manifest_hash, {
      manifest_hash: signed.manifest_hash,
      mode: IntercoopManifestMode.ANO_SIGNED,
      version: 3,
      payload_json: signed.manifest,
      signature: signed.signature ?? null,
      signer_public_key: signed.signer_public_key ?? null,
      source_url: 'https://mirror.example/manifest.json',
      fetched_at: new Date(nowMs - 10_000),
      expires_at: new Date(nowMs + 3_600_000),
    });

    const active = await service.getActiveAnoManifest({ nowMs });
    expect(active?.manifest_hash).toBe(signed.manifest_hash);
    expect(linkRepo.findByStatuses).not.toHaveBeenCalled();
    expect(IntercoopLinkStatus.ACTIVE).toBe('active');
  });
});
