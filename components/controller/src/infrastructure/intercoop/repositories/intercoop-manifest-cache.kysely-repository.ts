import { Inject, Injectable } from '@nestjs/common';
import type { Kysely } from 'kysely';
import type { CompatibilityManifest } from '@coopenomics/intercoop';
import type { IntercoopManifestMode } from '~/domain/intercoop/enums/intercoop.enums';
import type {
  IntercoopManifestCacheItem,
  IntercoopManifestCacheRepository,
} from '~/domain/intercoop/repositories/intercoop-manifest-cache.repository';
import { KYSELY } from '~/infrastructure/database/kysely/kysely.tokens';
import type { DB } from '~/infrastructure/database/kysely/database.types';

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

/**
 * Kysely-хранилище локального кэша манифестов совместимости (`intercoop_manifest_cache`).
 */
@Injectable()
export class IntercoopManifestCacheKyselyRepository implements IntercoopManifestCacheRepository {
  constructor(@Inject(KYSELY) private readonly db: Kysely<DB>) {}

  async findByHash(manifestHash: string): Promise<IntercoopManifestCacheItem | null> {
    const row = await this.db
      .selectFrom('intercoop_manifest_cache')
      .selectAll()
      .where('manifest_hash', '=', manifestHash.toLowerCase())
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async findLatestByMode(mode: IntercoopManifestMode): Promise<IntercoopManifestCacheItem | null> {
    const row = await this.db
      .selectFrom('intercoop_manifest_cache')
      .selectAll()
      .where('mode', '=', mode)
      .orderBy('version', 'desc')
      .limit(1)
      .executeTakeFirst();
    return row ? this.mapRow(row) : null;
  }

  async upsert(item: IntercoopManifestCacheItem): Promise<void> {
    const hash = item.manifest_hash.toLowerCase();
    await this.db
      .insertInto('intercoop_manifest_cache')
      .values({
        manifest_hash: hash,
        mode: item.mode,
        version: item.version,
        payload_json: JSON.stringify(item.payload_json),
        signature: item.signature,
        signer_public_key: item.signer_public_key,
        source_url: item.source_url,
        fetched_at: item.fetched_at,
        expires_at: item.expires_at,
      })
      .onConflict((oc) =>
        oc.column('manifest_hash').doUpdateSet({
          mode: item.mode,
          version: item.version,
          payload_json: JSON.stringify(item.payload_json),
          signature: item.signature,
          signer_public_key: item.signer_public_key,
          source_url: item.source_url,
          fetched_at: item.fetched_at,
          expires_at: item.expires_at,
        }),
      )
      .execute();
  }

  private mapRow(row: {
    manifest_hash: string;
    mode: string;
    version: number;
    payload_json: unknown;
    signature: string | null;
    signer_public_key: string | null;
    source_url: string | null;
    fetched_at: Date | string;
    expires_at: Date | string;
  }): IntercoopManifestCacheItem {
    const parsed =
      typeof row.payload_json === 'string'
        ? (JSON.parse(row.payload_json) as CompatibilityManifest)
        : (row.payload_json as CompatibilityManifest);
    return {
      manifest_hash: row.manifest_hash,
      mode: row.mode as IntercoopManifestMode,
      version: Number(row.version),
      payload_json: parsed,
      signature: row.signature,
      signer_public_key: row.signer_public_key,
      source_url: row.source_url,
      fetched_at: toDate(row.fetched_at),
      expires_at: toDate(row.expires_at),
    };
  }
}
