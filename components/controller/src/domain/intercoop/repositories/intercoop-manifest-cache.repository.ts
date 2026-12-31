import type { CompatibilityManifest } from '@coopenomics/intercoop';
import type { IntercoopManifestMode } from '../enums/intercoop.enums';

export const INTERCOOP_MANIFEST_CACHE_REPOSITORY = Symbol('IntercoopManifestCacheRepository');

export interface IntercoopManifestCacheItem {
  manifest_hash: string;
  mode: IntercoopManifestMode;
  version: number;
  payload_json: CompatibilityManifest;
  signature: string | null;
  signer_public_key: string | null;
  source_url: string | null;
  fetched_at: Date;
  expires_at: Date;
}

/** Доменный порт локального кэша манифестов совместимости (`intercoop_manifest_cache`). */
export interface IntercoopManifestCacheRepository {
  findByHash(manifestHash: string): Promise<IntercoopManifestCacheItem | null>;
  findLatestByMode(mode: IntercoopManifestMode): Promise<IntercoopManifestCacheItem | null>;
  upsert(item: IntercoopManifestCacheItem): Promise<void>;
}
