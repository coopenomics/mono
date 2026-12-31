import { Inject, Injectable } from '@nestjs/common';
import {
  canonicalJcs,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type CompatibilityManifest,
  type SignedCompatibilityManifest,
} from '@coopenomics/intercoop';
import {
  compatibilityManifestSchema,
  signedCompatibilityManifestSchema,
} from '@coopenomics/intercoop/schemas';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_MANIFEST_CACHE_REPOSITORY,
  type IntercoopManifestCacheItem,
  type IntercoopManifestCacheRepository,
} from '~/domain/intercoop/repositories/intercoop-manifest-cache.repository';
import {
  fastSha256Hex,
  normalizeAntelopePublicKey,
  verifyIntercoopMessageSignature,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';

export interface AttestationContractCheckResult {
  ok: boolean;
  reasonCode?: IntercoopErrorCode;
  details?: Record<string, unknown>;
}

/**
 * Сервис локальной проверки, кэширования и распространения манифеста
 * совместимости контрактов `compatibility-manifest.json` (FR10–FR12, NFR3).
 *
 * Режимы работы:
 * - `ANO_SIGNED`: загрузка из зеркал `INTERCOOP_MANIFEST_URLS` или fallback на
 *   `GET /intercoop/manifest` у активных соседей, проверка подписи по
 *   `sha256(JCS(manifest))` ключом `INTERCOOP_ANO_PUBKEY`, локальный кэш
 *   (PostgreSQL + память, TTL 6 ч) и защита от downgrade по монотонной версии.
 * - `PINNED_CUSTOM`: парно закреплённый манифест со сверкой
 *   `manifest_hash = sha256(JCS(manifest))` против записи в цепи/решении Совета.
 */
@Injectable()
export class CompatibilityManifestService {
  private activeMemoryCache: {
    envelope: SignedCompatibilityManifest;
    expiresAtMs: number;
  } | null = null;

  private refreshInFlight: Promise<SignedCompatibilityManifest | null> | null = null;

  constructor(
    @Inject(INTERCOOP_MANIFEST_CACHE_REPOSITORY)
    private readonly manifestCacheRepo: IntercoopManifestCacheRepository,
    @Inject(INTERCOOP_LINK_REPOSITORY)
    private readonly linkRepo: IntercoopLinkRepository,
    private readonly logger: WinstonLoggerService,
  ) {
    this.logger.setContext(CompatibilityManifestService.name);
  }

  /** Вычисляет канонический хэш манифеста `sha256(JCS(manifest))` (64 hex). */
  computeManifestHash(manifest: CompatibilityManifest): string {
    return fastSha256Hex(canonicalJcs(manifest));
  }

  /**
   * Валидирует и проверяет подписанный манифест АНО (`ANO_SIGNED`) локально (< 5 мс, NFR3).
   * Проверяет: схему v1.0, совпадение `manifest_hash === sha256(JCS(manifest))`,
   * криптографическую подпись по `anoPubKey` и отсутствие downgrade относительно `minVersion`.
   */
  verifyAnoSignedManifest(
    raw: unknown,
    options?: { anoPubKey?: string; minVersion?: number },
  ): SignedCompatibilityManifest {
    const parsed = signedCompatibilityManifestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
        `Invalid compatibility manifest structure: ${parsed.error.issues[0]?.message ?? 'schema error'}`,
        { retryable: false },
      );
    }

    const envelope = parsed.data;
    if (envelope.manifest.protocol_min > envelope.manifest.protocol_max) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
        'Compatibility manifest protocol_min must be <= protocol_max',
        { retryable: false },
      );
    }
    const { jcs, expectedHash } = this.assertManifestDigest(envelope);
    const anoPubKey = this.resolveAnoPublicKey(options?.anoPubKey);
    const matchedKey = this.assertAnoSignature(envelope, jcs, anoPubKey);
    this.assertMonotonicVersion(envelope.manifest.version, options?.minVersion);

    return {
      ...envelope,
      manifest_hash: expectedHash,
      signer_public_key: matchedKey,
    };
  }

  private assertManifestDigest(envelope: SignedCompatibilityManifest): { jcs: string; expectedHash: string } {
    const jcs = canonicalJcs(envelope.manifest);
    const expectedHash = fastSha256Hex(jcs);
    if (envelope.manifest_hash.toLowerCase() !== expectedHash) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
        'Compatibility manifest hash does not match sha256(JCS(manifest))',
        { retryable: false, params: { expected: expectedHash, actual: envelope.manifest_hash } },
      );
    }
    return { jcs, expectedHash };
  }

  private resolveAnoPublicKey(override?: string): string {
    const anoPubKey = (override ?? config.intercoop.ano_pubkey).trim();
    if (!anoPubKey) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
        'ANO public key (INTERCOOP_ANO_PUBKEY) is not configured',
        { retryable: false },
      );
    }
    return anoPubKey;
  }

  private assertAnoSignature(
    envelope: SignedCompatibilityManifest,
    canonicalManifestJson: string,
    anoPubKey: string,
  ): string {
    if (!envelope.signature) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Missing ANO signature in compatibility manifest',
        { retryable: false },
      );
    }
    if (envelope.signer_public_key) {
      this.assertMatchingSignerKey(envelope.signer_public_key, anoPubKey);
    }
    const matchedKey = verifyIntercoopMessageSignature(canonicalManifestJson, envelope.signature, [anoPubKey]);
    if (!matchedKey) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'ANO signature verification failed for compatibility manifest',
        { retryable: false },
      );
    }
    return matchedKey;
  }

  private assertMatchingSignerKey(signerKey: string, expectedKey: string): void {
    let normalizedSigner: string;
    let normalizedAno: string;
    try {
      normalizedSigner = normalizeAntelopePublicKey(signerKey);
      normalizedAno = normalizeAntelopePublicKey(expectedKey);
    } catch {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Invalid public key format in compatibility manifest',
        { retryable: false },
      );
    }
    if (normalizedSigner !== normalizedAno) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Manifest signer_public_key does not match INTERCOOP_ANO_PUBKEY',
        { retryable: false },
      );
    }
  }

  private assertMonotonicVersion(incomingVersion: number, minVersion?: number): void {
    if (minVersion !== undefined && incomingVersion < minVersion) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
        `Compatibility manifest downgrade rejected: version ${incomingVersion} < ${minVersion}`,
        {
          retryable: false,
          params: { incoming_version: incomingVersion, current_version: minVersion },
        },
      );
    }
  }

  /**
   * Проверяет и сохраняет парно закреплённый манифест (`PINNED_CUSTOM`, FR12):
   * сверяет `sha256(JCS(manifest))` с `expectedHash` из цепи / решения Совета.
   */
  async verifyAndStorePinnedManifest(
    rawManifest: unknown,
    expectedHash: string,
    sourceUrl: string | null = null,
  ): Promise<SignedCompatibilityManifest> {
    const parsed = compatibilityManifestSchema.safeParse(rawManifest);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
        `Invalid custom manifest structure: ${parsed.error.issues[0]?.message ?? 'schema error'}`,
        { retryable: false },
      );
    }

    const normalizedExpected = expectedHash.trim().toLowerCase();
    const computedHash = this.computeManifestHash(parsed.data);
    if (computedHash !== normalizedExpected) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
        'Pinned custom manifest hash mismatch against on-chain record',
        { retryable: false, params: { expected: normalizedExpected, actual: computedHash } },
      );
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.intercoop.manifest_cache_ttl_sec * 1000);
    await this.manifestCacheRepo.upsert({
      manifest_hash: computedHash,
      mode: IntercoopManifestMode.PINNED_CUSTOM,
      version: parsed.data.version,
      payload_json: parsed.data,
      signature: null,
      signer_public_key: null,
      source_url: sourceUrl,
      fetched_at: now,
      expires_at: expiresAt,
    });

    return {
      manifest: parsed.data,
      manifest_hash: computedHash,
    };
  }

  /**
   * Возвращает актуальный подписанный манифест АНО из памяти, БД-кэша (TTL 6 ч)
   * либо при истечении/принудительном обновлении загружает с зеркал / активных соседей.
   */
  async getActiveAnoManifest(options?: { forceRefresh?: boolean; nowMs?: number }): Promise<SignedCompatibilityManifest | null> {
    const nowMs = options?.nowMs ?? Date.now();
    if (!options?.forceRefresh && this.activeMemoryCache && this.activeMemoryCache.expiresAtMs > nowMs) {
      return this.activeMemoryCache.envelope;
    }

    const cached = await this.manifestCacheRepo.findLatestByMode(IntercoopManifestMode.ANO_SIGNED);
    if (!options?.forceRefresh && cached && cached.expires_at.getTime() > nowMs) {
      const envelope = this.cacheItemToEnvelope(cached);
      this.activeMemoryCache = { envelope, expiresAtMs: cached.expires_at.getTime() };
      return envelope;
    }

    const minVersion = cached?.version;
    const refreshed = await this.fetchAnoManifestSingleFlight(minVersion, nowMs);
    if (refreshed) return refreshed;

    // Если все внешние источники временно недоступны — отдаём последнюю проверенную
    // локальную копию, чтобы не ломать локальную работу узла (FR11, NFR5).
    if (cached) {
      const envelope = this.cacheItemToEnvelope(cached);
      this.activeMemoryCache = {
        envelope,
        expiresAtMs: nowMs + Math.min(60_000, config.intercoop.manifest_cache_ttl_sec * 1000),
      };
      return envelope;
    }

    return null;
  }

  /**
   * Разрешает манифест для конкретного ребра с учётом его режима (`ANO_SIGNED` или `PINNED_CUSTOM`).
   */
  async resolveManifestForLink(
    mode: IntercoopManifestMode,
    expectedHash: string,
  ): Promise<SignedCompatibilityManifest | null> {
    if (mode === IntercoopManifestMode.PINNED_CUSTOM) {
      const cached = await this.manifestCacheRepo.findByHash(expectedHash);
      if (!cached) return null;
      const computed = this.computeManifestHash(cached.payload_json);
      if (computed !== expectedHash.toLowerCase()) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
          'Cached pinned custom manifest failed integrity check',
          { retryable: false },
        );
      }
      return this.cacheItemToEnvelope(cached);
    }

    return this.getActiveAnoManifest();
  }

  /** Сохраняет предварительно проверенный манифест АНО в локальный кэш (TTL 6 ч). */
  async storeAnoSignedManifest(
    raw: unknown,
    sourceUrl: string | null = null,
    nowMs = Date.now(),
  ): Promise<SignedCompatibilityManifest> {
    const existing = await this.manifestCacheRepo.findLatestByMode(IntercoopManifestMode.ANO_SIGNED);
    const verified = this.verifyAnoSignedManifest(raw, { minVersion: existing?.version });

    const fetchedAt = new Date(nowMs);
    const expiresAt = new Date(nowMs + config.intercoop.manifest_cache_ttl_sec * 1000);
    await this.manifestCacheRepo.upsert({
      manifest_hash: verified.manifest_hash,
      mode: IntercoopManifestMode.ANO_SIGNED,
      version: verified.manifest.version,
      payload_json: verified.manifest,
      signature: verified.signature ?? null,
      signer_public_key: verified.signer_public_key ?? null,
      source_url: sourceUrl,
      fetched_at: fetchedAt,
      expires_at: expiresAt,
    });

    this.activeMemoryCache = { envelope: verified, expiresAtMs: expiresAt.getTime() };
    return verified;
  }

  /**
   * Локальная проверка системных контрактов Уровня 1 по манифесту (FR10, FR13).
   */
  verifyLevel1Contracts(params: {
    manifest: CompatibilityManifest;
    jurisdiction: string;
    protocolMin: number;
    protocolMax: number;
    actualCodeHashes: Record<string, string | null>;
  }): AttestationContractCheckResult {
    const { manifest, protocolMin, protocolMax, actualCodeHashes } = params;
    const overlapMin = Math.max(manifest.protocol_min, protocolMin);
    const overlapMax = Math.min(manifest.protocol_max, protocolMax);
    if (overlapMin > overlapMax) {
      return {
        ok: false,
        reasonCode: IntercoopErrorCode.INTERCOOP_PROTOCOL_INCOMPATIBLE,
        details: {
          manifest_range: [manifest.protocol_min, manifest.protocol_max],
          peer_range: [protocolMin, protocolMax],
        },
      };
    }

    const jurisdictionRule =
      manifest.jurisdictions[params.jurisdiction.toUpperCase()] ?? manifest.jurisdictions.GLOBAL;
    if (!jurisdictionRule) {
      return {
        ok: false,
        reasonCode: IntercoopErrorCode.INTERCOOP_MANIFEST_MISMATCH,
        details: { jurisdiction: params.jurisdiction },
      };
    }

    const contractsCheck = this.verifyContractRuleMap(jurisdictionRule.core_contracts, actualCodeHashes);
    if (!contractsCheck.ok) return contractsCheck;

    return this.verifyLogicalRules(manifest, overlapMax, actualCodeHashes);
  }

  /**
   * Локальная проверка прикладного приложения Уровня 2 (хэши контрактов + версии DTO, FR13).
   */
  verifyLevel2App(params: {
    manifest: CompatibilityManifest;
    app: string;
    peerDtoVersions: readonly string[];
    localDtoVersions: readonly string[];
    actualAppCodeHashes: Record<string, string | null>;
    jurisdiction: string;
  }): AttestationContractCheckResult {
    const appRule = params.manifest.apps[params.app];
    if (!appRule) {
      return {
        ok: false,
        reasonCode: IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        details: { app: params.app, reason: 'app_not_in_manifest' },
      };
    }

    if (this.isJurisdictionRestricted(appRule.jurisdictions, params.jurisdiction)) {
      return {
        ok: false,
        reasonCode: IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        details: { app: params.app, jurisdiction: params.jurisdiction },
      };
    }

    const commonDto = this.negotiateDtoVersion(
      appRule.allowed_dto_versions,
      params.peerDtoVersions,
      params.localDtoVersions,
    );
    if (!commonDto) {
      return {
        ok: false,
        reasonCode: IntercoopErrorCode.INTERCOOP_APP_NOT_ATTESTED,
        details: {
          app: params.app,
          peer_dto_versions: params.peerDtoVersions,
          local_dto_versions: params.localDtoVersions,
          allowed_dto_versions: appRule.allowed_dto_versions,
        },
      };
    }

    const contractsCheck = this.verifyContractRuleMap(appRule.contracts, params.actualAppCodeHashes, {
      app: params.app,
    });
    if (!contractsCheck.ok) return contractsCheck;

    return { ok: true, details: { negotiated_dto_version: commonDto } };
  }

  private verifyContractRuleMap(
    rules: Record<string, { allowed_code_hashes: string[]; deprecated_code_hashes?: string[] }>,
    actualCodeHashes: Record<string, string | null>,
    extraDetails?: Record<string, unknown>,
  ): AttestationContractCheckResult {
    for (const [contractName, rule] of Object.entries(rules)) {
      const actualHash = actualCodeHashes[contractName]?.toLowerCase() ?? null;
      const allowed = new Set([
        ...rule.allowed_code_hashes.map((h) => h.toLowerCase()),
        ...(rule.deprecated_code_hashes ?? []).map((h) => h.toLowerCase()),
      ]);
      if (!actualHash || !allowed.has(actualHash)) {
        return {
          ok: false,
          reasonCode: IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED,
          details: { ...extraDetails, contract: contractName, actual_hash: actualHash },
        };
      }
    }
    return { ok: true };
  }

  private verifyLogicalRules(
    manifest: CompatibilityManifest,
    overlapMax: number,
    actualCodeHashes: Record<string, string | null>,
  ): AttestationContractCheckResult {
    for (const logicalRule of manifest.rules ?? []) {
      if (logicalRule.min_protocol_version && overlapMax < logicalRule.min_protocol_version) {
        continue;
      }
      const missing = (logicalRule.requires_contracts ?? []).find((name) => !actualCodeHashes[name]);
      if (missing) {
        return {
          ok: false,
          reasonCode: IntercoopErrorCode.INTERCOOP_CONTRACT_HASH_NOT_ALLOWED,
          details: { rule_id: logicalRule.id, missing_contract: missing },
        };
      }
    }
    return { ok: true };
  }

  private isJurisdictionRestricted(allowed: string[] | undefined, jurisdiction: string): boolean {
    return Boolean(allowed && allowed.length > 0 && !allowed.includes(jurisdiction.toUpperCase()));
  }

  private negotiateDtoVersion(
    allowedVersions: readonly string[],
    peerVersions: readonly string[],
    localVersions: readonly string[],
  ): string | undefined {
    const allowedSet = new Set(allowedVersions);
    const localSet = new Set(localVersions);
    return peerVersions.find((v) => allowedSet.has(v) && localSet.has(v));
  }

  /** Сбрасывает in-memory кэш (для тестов и ручного обновления). */
  clearMemoryCache(): void {
    this.activeMemoryCache = null;
    this.refreshInFlight = null;
  }

  private async fetchAnoManifestSingleFlight(
    minVersion: number | undefined,
    nowMs: number,
  ): Promise<SignedCompatibilityManifest | null> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const pending = this.fetchAnoManifestFromSources(minVersion, nowMs).finally(() => {
      if (this.refreshInFlight === pending) this.refreshInFlight = null;
    });
    this.refreshInFlight = pending;
    return pending;
  }

  private async fetchAnoManifestFromSources(
    minVersion: number | undefined,
    nowMs: number,
  ): Promise<SignedCompatibilityManifest | null> {
    const urls = await this.collectManifestCandidateUrls();
    for (const url of urls) {
      try {
        const raw = await this.fetchJsonUrl(url);
        const verified = this.verifyAnoSignedManifest(raw, { minVersion });
        const fetchedAt = new Date(nowMs);
        const expiresAt = new Date(nowMs + config.intercoop.manifest_cache_ttl_sec * 1000);
        await this.manifestCacheRepo.upsert({
          manifest_hash: verified.manifest_hash,
          mode: IntercoopManifestMode.ANO_SIGNED,
          version: verified.manifest.version,
          payload_json: verified.manifest,
          signature: verified.signature ?? null,
          signer_public_key: verified.signer_public_key ?? null,
          source_url: url,
          fetched_at: fetchedAt,
          expires_at: expiresAt,
        });
        this.activeMemoryCache = { envelope: verified, expiresAtMs: expiresAt.getTime() };
        return verified;
      } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Compatibility manifest fetch/verify failed from ${url}: ${reason}`);
      }
    }
    return null;
  }

  private async collectManifestCandidateUrls(): Promise<string[]> {
    const urls: string[] = [...config.intercoop.manifest_urls];
    try {
      const activeLinks = await this.linkRepo.findByStatuses(config.coopname, [IntercoopLinkStatus.ACTIVE]);
      for (const link of activeLinks) {
        if (!link.endpoint_url) continue;
        const base = link.endpoint_url.replace(/\/+$/, '');
        urls.push(`${base}/intercoop/manifest`);
      }
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Failed to collect active peer manifest URLs: ${reason}`);
    }
    return [...new Set(urls)];
  }

  private async fetchJsonUrl(url: string): Promise<unknown> {
    const controller = new AbortController();
    // timing: timeout — ограничение длительности загрузки манифеста совместимости с зеркала или соседа
    const timer = setTimeout(() => controller.abort(), config.intercoop.http_timeout_ms);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  private cacheItemToEnvelope(item: IntercoopManifestCacheItem): SignedCompatibilityManifest {
    return {
      manifest: item.payload_json,
      manifest_hash: item.manifest_hash,
      ...(item.signature ? { signature: item.signature } : {}),
      ...(item.signer_public_key ? { signer_public_key: item.signer_public_key } : {}),
    };
  }
}
