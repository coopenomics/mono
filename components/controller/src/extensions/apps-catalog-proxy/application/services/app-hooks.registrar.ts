import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import {
  EXTENSION_REPOSITORY,
  processContentRegistry,
  type ExtensionDomainRepository,
  type TableStore,
} from '@coopenomics/extension-kit';
import {
  DESKTOP_GRANTS_FILTER_REGISTRY_PORT,
  DESKTOP_GRANTS_REGISTRY_PORT,
  GLOBAL_SEARCH_REGISTRY_PORT,
  MEMBER_EXIT_REGISTRY_PORT,
  ProgramKey,
  REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT,
  REGISTRATION_OFFER_FILTER_REGISTRY_PORT,
  type IDesktopGrantsFilterRegistryPort,
  type IDesktopGrantsRegistryPort,
  type IGlobalSearchRegistryPort,
  type IMemberExitRegistryPort,
  type IRegistrationDocumentParametersRegistryPort,
  type IRegistrationOfferFilterRegistryPort,
} from '@coopenomics/innercoop';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { APP_PORT_GRANT_STORE, CATALOG_APP_STORE } from '../../infrastructure/database/apps-catalog-proxy-stores';
import { AppPortGrantRecord } from '../../infrastructure/records/app-port-grant.record';
import { CatalogAppRecord } from '../../infrastructure/records/catalog-app.record';
import { AppPortMarketplaceDesktopGrants } from './app-port-marketplace-desktop-grants';
import { AppPortMarketplaceOffer } from './app-port-marketplace-offer';
import { AppPortMarketplaceProcessContent, MARKETPLACE_CONTENT_PROCESS_TYPES } from './app-port-marketplace-process-content';
import { AppPortEdubridgeDesktopGrants } from './app-port-edubridge-desktop-grants';
import { AppPortEdubridgeOffer } from './app-port-edubridge-offer';
import { AppPortEdubridgeProcessContent, EDUBRIDGE_CONTENT_PROCESS_TYPES } from './app-port-edubridge-process-content';
import { AppPortEdubridgeExitBlockers } from './app-port-edubridge-exit-blockers';
import { AppPortEdubridgeGlobalSearch } from './app-port-edubridge-global-search';
import { AppPortEdubridgeCapitalNarrowing } from './app-port-edubridge-capital-narrowing';
import { AppPortCapitalDesktopGrants } from './app-port-capital-desktop-grants';
import { AppPortSberkassaDesktopGrants } from './app-port-sberkassa-desktop-grants';
import { AppPortCapitalDocumentParameters } from './app-port-capital-document-parameters';
import { AppPortCapitalGlobalSearch } from './app-port-capital-global-search';
import { AppPortCapitalProcessContent, CAPITAL_CONTENT_PROCESS_TYPES } from './app-port-capital-process-content';
import { AppPackageGrantsService } from './app-package-grants.service';
import { t } from '../../i18n';

/**
 * Хуки ядра, которые после выноса расширения реализует приложение каталога
 * (03.12.2026, 487-46; 487-44). Ядро кладёт в реестры сетевые хуки при
 * запуске модуля; если расширение не установлено — хук возвращает пустой
 * ответ и не мешает остальному ядру.
 */
@Injectable()
export class AppHooksRegistrar implements OnModuleInit {
  constructor(
    @Inject(REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT)
    private readonly parameters: IRegistrationDocumentParametersRegistryPort,
    @Inject(DESKTOP_GRANTS_REGISTRY_PORT)
    private readonly grants: IDesktopGrantsRegistryPort,
    private readonly catalog: AppsCatalogHttpService,
    private readonly packageGrants: AppPackageGrantsService,
    @Inject(APP_PORT_GRANT_STORE) private readonly grantStore: TableStore<AppPortGrantRecord>,
    @Inject(CATALOG_APP_STORE) private readonly catalogAppStore: TableStore<CatalogAppRecord>,
    @Inject(EXTENSION_REPOSITORY) private readonly extensions: ExtensionDomainRepository,
    @Optional() @Inject(MEMBER_EXIT_REGISTRY_PORT) private readonly memberExit: IMemberExitRegistryPort | null = null,
    @Optional() @Inject(GLOBAL_SEARCH_REGISTRY_PORT) private readonly globalSearch: IGlobalSearchRegistryPort | null = null,
    @Optional() @Inject(DESKTOP_GRANTS_FILTER_REGISTRY_PORT) private readonly grantsFilters: IDesktopGrantsFilterRegistryPort | null = null,
    @Optional() @Inject(REGISTRATION_OFFER_FILTER_REGISTRY_PORT) private readonly offerFilters: IRegistrationOfferFilterRegistryPort | null = null,
  ) {}

  onModuleInit(): void {
    // «Стол заказов» (@voskhod/marketplace)
    this.parameters.registerMarketplaceHook(new AppPortMarketplaceOffer(this.catalog));
    const marketGrants = new AppPortMarketplaceDesktopGrants(this.catalog);
    this.grants.register(marketGrants);
    this.packageGrants.register(marketGrants);
    processContentRegistry.register(MARKETPLACE_CONTENT_PROCESS_TYPES, new AppPortMarketplaceProcessContent(this.catalog));

    // «Стол образования» (@voskhod/edubridge, 487-44)
    this.parameters.registerProgramOfferHook(new AppPortEdubridgeOffer(ProgramKey.EDUCATION, this.catalog));
    this.parameters.registerProgramOfferHook(new AppPortEdubridgeOffer(ProgramKey.EDUCATION_TEACHING, this.catalog));
    const eduGrants = new AppPortEdubridgeDesktopGrants(this.catalog);
    this.grants.register(eduGrants);
    this.packageGrants.register(eduGrants);
    processContentRegistry.register(EDUBRIDGE_CONTENT_PROCESS_TYPES, new AppPortEdubridgeProcessContent(this.catalog));
    this.memberExit?.registerExitBlockers(new AppPortEdubridgeExitBlockers(this.catalog));
    if (this.globalSearch) {
      this.globalSearch.register(
        new AppPortEdubridgeGlobalSearch(
          { key: 'edubridge-members', title: t('appsCatalogProxy.edubridgeSearch.membersGroup'), icon: 'groups', order: 40 },
          this.catalog,
        ),
      );
      this.globalSearch.register(
        new AppPortEdubridgeGlobalSearch(
          { key: 'edubridge-teachers', title: t('appsCatalogProxy.edubridgeSearch.teachersGroup'), icon: 'co_present', order: 41 },
          this.catalog,
        ),
      );
    }
    const capitalNarrowing = new AppPortEdubridgeCapitalNarrowing(
      this.catalog,
      this.grantStore,
      this.extensions,
      this.catalogAppStore,
    );
    this.grantsFilters?.register(capitalNarrowing);
    this.offerFilters?.register(capitalNarrowing);
    void capitalNarrowing.refreshOfferPolicy();

    // «Благорост» (@voskhod/capital, 487-45)
    this.parameters.registerProgramHook(new AppPortCapitalDocumentParameters(this.catalog));
    const capitalGrants = new AppPortCapitalDesktopGrants(this.catalog);
    this.grants.register(capitalGrants);
    this.packageGrants.register(capitalGrants);
    processContentRegistry.register(CAPITAL_CONTENT_PROCESS_TYPES, new AppPortCapitalProcessContent(this.catalog));
    // «Сберкасса» (@voskhod/sberkassa) — робот Сбер-платежей.
    const sberkassaGrants = new AppPortSberkassaDesktopGrants(this.catalog);
    this.grants.register(sberkassaGrants);
    this.packageGrants.register(sberkassaGrants);
    if (this.globalSearch) {
      this.globalSearch.register(
        new AppPortCapitalGlobalSearch(
          { key: 'capital-projects', title: t('appsCatalogProxy.capitalSearch.projectsGroup'), icon: 'work_outline', order: 30 },
          this.catalog,
        ),
      );
      this.globalSearch.register(
        new AppPortCapitalGlobalSearch(
          { key: 'capital-components', title: t('appsCatalogProxy.capitalSearch.componentsGroup'), icon: 'account_tree', order: 31 },
          this.catalog,
        ),
      );
      this.globalSearch.register(
        new AppPortCapitalGlobalSearch(
          { key: 'capital-issues', title: t('appsCatalogProxy.capitalSearch.issuesGroup'), icon: 'task_alt', order: 32 },
          this.catalog,
        ),
      );
      this.globalSearch.register(
        new AppPortCapitalGlobalSearch(
          { key: 'capital-artifacts', title: t('appsCatalogProxy.capitalSearch.artifactsGroup'), icon: 'description', order: 33 },
          this.catalog,
        ),
      );
    }
  }
}
