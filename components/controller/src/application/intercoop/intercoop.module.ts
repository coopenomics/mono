import { Module } from '@nestjs/common';
import { VaultDomainModule } from '~/domain/vault/vault-domain.module';
import { RedisModule } from '~/infrastructure/redis/redis.module';
import {
  INTERCOOP_LINK_REPOSITORY,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_MANIFEST_CACHE_REPOSITORY,
} from '~/domain/intercoop/repositories/intercoop-manifest-cache.repository';
import {
  INTERCOOP_CHANGELOG_REPOSITORY,
  INTERCOOP_GRAPH_STATE_REPOSITORY,
  INTERCOOP_HOLD_REPOSITORY,
  INTERCOOP_LEDGER_ENTRY_REPOSITORY,
  INTERCOOP_PEER_CURSOR_REPOSITORY,
  INTERCOOP_RECONCILIATION_REPOSITORY,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import { IntercoopPeerSignatureVerifier } from '~/infrastructure/intercoop/crypto/intercoop-peer-signature.verifier';
import { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import { intercoopStoreProviders } from '~/infrastructure/intercoop/intercoop-stores';
import {
  IntercoopChangelogWatermarkStore,
  IntercoopRateLimitStore,
  IntercoopReplayStore,
  PermissionKeyCache,
} from '~/infrastructure/intercoop/redis/intercoop-redis.stores';
import { IntercoopLinkKyselyRepository } from '~/infrastructure/intercoop/repositories/intercoop-link.kysely-repository';
import { IntercoopManifestCacheKyselyRepository } from '~/infrastructure/intercoop/repositories/intercoop-manifest-cache.kysely-repository';
import {
  IntercoopChangelogKyselyRepository,
  IntercoopGraphStateKyselyRepository,
  IntercoopHoldKyselyRepository,
  IntercoopLedgerEntryKyselyRepository,
  IntercoopPeerCursorKyselyRepository,
  IntercoopReconciliationKyselyRepository,
} from '~/infrastructure/intercoop/repositories/intercoop-storage.kysely-repositories';
import { MultiChainReadClient } from '~/infrastructure/intercoop/rpc/multi-chain-read.client';
import { IntercoopLinkDeltaMapper } from '~/infrastructure/intercoop/sync/intercoop-link-delta.mapper';
import { IntercoopLinkSyncService } from '~/infrastructure/intercoop/sync/intercoop-link-sync.service';
import { FederationSyncPortAdapter } from './adapters/federation-sync.adapter';
import { IntercoopLinkController } from './controllers/intercoop-link.controller';
import { IntercoopPublicController } from './controllers/intercoop-public.controller';
import { IntercoopSyncController } from './controllers/intercoop-sync.controller';
import { WellKnownController } from './controllers/well-known.controller';
import { IntercoopAuthGuard } from './guards/intercoop-auth.guard';
import { ChangelogOutboxService } from './services/changelog-outbox.service';
import { CompatibilityManifestService } from './services/compatibility-manifest.service';
import { DiscoveryAttestationService } from './services/discovery-attestation.service';
import { GraphRouterService } from './services/graph-router.service';
import { IntercoopLinkService } from './services/intercoop-link.service';
import { PeerConsumerService } from './services/peer-consumer.service';

/**
 * Корневой модуль движка Федерации цифровых кооперативов v4.0 в ядре контроллера.
 *
 * Собирает инфраструктурный фундамент (8 таблиц Kysely, форкоустойчивая проекция
 * `intercoop_links`, `MultiChainReadClient`, Redis replay/key-cache/rate-limit/watermark,
 * `IntercoopAuthGuard`, `IntercoopHttpClient`, `CompatibilityManifestService`,
 * `DiscoveryAttestationService`, `ChangelogOutboxService`, `GraphRouterService`,
 * `PeerConsumerService`, `FederationSyncPortAdapter`, контроллеры `WellKnown`, `Public`,
 * `Link` и `Sync`) без `forwardRef` и без импортов из `extensions/`.
 */
@Module({
  // Redis и Vault не глобальные: без явного импорта Nest не найдёт REDIS_PROVIDER
  // и VAULT_DOMAIN_SERVICE при подъёме контроллера.
  imports: [RedisModule, VaultDomainModule],
  controllers: [
    WellKnownController,
    IntercoopPublicController,
    IntercoopLinkController,
    IntercoopSyncController,
  ],
  providers: [
    ...intercoopStoreProviders,
    IntercoopLinkKyselyRepository,
    { provide: INTERCOOP_LINK_REPOSITORY, useExisting: IntercoopLinkKyselyRepository },
    { provide: INTERCOOP_MANIFEST_CACHE_REPOSITORY, useClass: IntercoopManifestCacheKyselyRepository },
    { provide: INTERCOOP_CHANGELOG_REPOSITORY, useClass: IntercoopChangelogKyselyRepository },
    { provide: INTERCOOP_PEER_CURSOR_REPOSITORY, useClass: IntercoopPeerCursorKyselyRepository },
    { provide: INTERCOOP_GRAPH_STATE_REPOSITORY, useClass: IntercoopGraphStateKyselyRepository },
    { provide: INTERCOOP_HOLD_REPOSITORY, useClass: IntercoopHoldKyselyRepository },
    { provide: INTERCOOP_LEDGER_ENTRY_REPOSITORY, useClass: IntercoopLedgerEntryKyselyRepository },
    { provide: INTERCOOP_RECONCILIATION_REPOSITORY, useClass: IntercoopReconciliationKyselyRepository },
    IntercoopLinkDeltaMapper,
    IntercoopLinkSyncService,
    MultiChainReadClient,
    IntercoopReplayStore,
    PermissionKeyCache,
    IntercoopRateLimitStore,
    IntercoopChangelogWatermarkStore,
    IntercoopPeerSignatureVerifier,
    IntercoopHttpClient,
    IntercoopAuthGuard,
    CompatibilityManifestService,
    DiscoveryAttestationService,
    IntercoopLinkService,
    ChangelogOutboxService,
    GraphRouterService,
    PeerConsumerService,
    FederationSyncPortAdapter,
  ],
  exports: [
    INTERCOOP_LINK_REPOSITORY,
    INTERCOOP_MANIFEST_CACHE_REPOSITORY,
    INTERCOOP_CHANGELOG_REPOSITORY,
    INTERCOOP_PEER_CURSOR_REPOSITORY,
    INTERCOOP_GRAPH_STATE_REPOSITORY,
    INTERCOOP_HOLD_REPOSITORY,
    INTERCOOP_LEDGER_ENTRY_REPOSITORY,
    INTERCOOP_RECONCILIATION_REPOSITORY,
    MultiChainReadClient,
    IntercoopReplayStore,
    PermissionKeyCache,
    IntercoopRateLimitStore,
    IntercoopChangelogWatermarkStore,
    IntercoopPeerSignatureVerifier,
    IntercoopHttpClient,
    IntercoopAuthGuard,
    CompatibilityManifestService,
    DiscoveryAttestationService,
    IntercoopLinkService,
    ChangelogOutboxService,
    GraphRouterService,
    PeerConsumerService,
    FederationSyncPortAdapter,
  ],
})
export class IntercoopModule {}
