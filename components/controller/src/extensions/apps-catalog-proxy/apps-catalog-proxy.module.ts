import './i18n';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_RIGHTS, RightsGuard } from '@coopenomics/extension-kit';
import { DeveloperLiveFeedService } from './application/services/developer-live-feed.service';
import { AppsPublishersService } from './application/services/apps-publishers.service';
import { CatalogAppsStateService } from './application/services/catalog-apps-state.service';
import { DeveloperExtension } from './developer-extension';
import { DeveloperRights } from './application/access/developer-rights';
import { appsCatalogProxyStoreProviders } from './infrastructure/database/apps-catalog-proxy-stores';
import { AppsCatalogHttpService } from './infrastructure/apps-catalog-http.service';
import { AppsCatalogInstallScriptController } from './application/controllers/install-script.controller';
import { AppFrontendFilesController } from './application/controllers/app-frontend-files.controller';
import { AppInstallProgressController, AppPortGrantsController, AppPortsController } from './application/controllers/app-ports.controller';
import { AppPortGrantsService } from './application/services/app-port-grants.service';
import { MemberTransactService } from './application/services/member-transact.service';
import { AppRightsConsentService } from './application/services/app-rights-consent.service';
import { AppRightsNotifierService } from './application/services/app-rights-notifier.service';
import { AppSessionService } from './application/services/app-session.service';
import { RemotePortsService } from './application/services/remote-ports.service';
import { AppPublicController } from './application/controllers/app-public.controller';
import { CapitalProjectRoomsRemote } from './application/services/capital-project-rooms.remote';
import { CoopCredentialRemote } from './application/services/coop-credential.remote';
import { MarketplaceRemote } from './application/services/marketplace.remote';
import { EdubridgeRemote } from './application/services/edubridge.remote';
import { CapitalRemote } from './application/services/capital.remote';
import { SberkassaRemote } from './application/services/sberkassa.remote';
import { LegacyDataService } from './application/services/legacy-data.service';
import { AppHooksRegistrar } from './application/services/app-hooks.registrar';
import { AppPackageGrantsService, heirExtensionsProvider } from './application/services/app-package-grants.service';
import { AppFrameCapabilitiesService } from './application/services/app-frame-capabilities.service';
import { AppRegistriesService } from './application/services/app-registries.service';
import { IntercoopAppHooksDispatcher } from './application/services/intercoop-hooks.dispatcher';
import { AppSilentSignService } from './application/services/app-silent-sign.service';
import { MemberIdentityRemote } from './application/services/member-identity.remote';
import { AppsCatalogProxyResolver } from './application/resolvers/apps-catalog-proxy.resolver';
import { AppDevSessionService } from './application/services/app-dev-session.service';
import { AppDevController, AppDevUpgradeProxy } from './application/controllers/app-dev.controller';

/**
 * Story 9.5.b + 9.4.b — модуль-прокси для публичного каталога apps-catalog.
 *
 * GraphQL `Query.appsCatalogRemotePackages` (9.5.b) + REST
 * `GET /v1/apps-catalog/install/:scope/:name` (9.4.b) + HTTP-клиент к
 * catalog-operator. Своя таблица — назначения издателей (`apps_publishers`).
 * Включается в `ExtensionsModule` в общий imports/exports список.
 */
@Module({
  imports: [ConfigModule],
  controllers: [AppsCatalogInstallScriptController, AppFrontendFilesController, AppPortsController, AppPortGrantsController, AppInstallProgressController, AppPublicController, AppDevController],
  providers: [
    AppsCatalogHttpService,
    AppsCatalogProxyResolver,
    AppsPublishersService,
    DeveloperLiveFeedService,
    CatalogAppsStateService,
    AppPortGrantsService,
    AppRightsConsentService,
    AppRightsNotifierService,
    AppSessionService,
    RemotePortsService,
    MemberTransactService,
    CapitalProjectRoomsRemote,
    CoopCredentialRemote,
    MarketplaceRemote,
    EdubridgeRemote,
    CapitalRemote,
    SberkassaRemote,
    LegacyDataService,
    AppHooksRegistrar,
    AppPackageGrantsService,
    AppFrameCapabilitiesService,
    heirExtensionsProvider,
    AppRegistriesService,
    IntercoopAppHooksDispatcher,
    AppSilentSignService,
    AppDevSessionService,
    AppDevUpgradeProxy,
    MemberIdentityRemote,
    DeveloperExtension,
    ...appsCatalogProxyStoreProviders,
    DeveloperRights,
    { provide: APP_RIGHTS, useExisting: DeveloperRights },
    RightsGuard,
  ],
  exports: [
    AppsCatalogHttpService,
    CatalogAppsStateService,
    AppRightsConsentService,
    AppRegistriesService,
    IntercoopAppHooksDispatcher,
    DeveloperExtension,
  ],
})
export class AppsCatalogProxyModule {
  constructor(private readonly developerExtension: DeveloperExtension) {}

  /** Ядро вызывает initialize у экземпляра модуля при установке и включении расширения. */
  async initialize(): Promise<void> {
    await this.developerExtension.initialize();
  }
}
