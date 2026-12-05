import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { processContentRegistry } from '@coopenomics/extension-kit';
import {
  DESKTOP_GRANTS_REGISTRY_PORT,
  REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT,
  type IDesktopGrantsRegistryPort,
  type IRegistrationDocumentParametersRegistryPort,
} from '@coopenomics/innercoop';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { AppPortMarketplaceDesktopGrants } from './app-port-marketplace-desktop-grants';
import { AppPortMarketplaceOffer } from './app-port-marketplace-offer';
import { AppPortMarketplaceProcessContent, MARKETPLACE_CONTENT_PROCESS_TYPES } from './app-port-marketplace-process-content';
import { AppPackageGrantsService } from './app-package-grants.service';
import { LEGACY_EXTENSION_DATA } from './legacy-data.catalog';

/**
 * Хуки ядра, которые после выноса расширения реализует приложение каталога
 * (03.12.2026, 487-46). Ядро кладёт в реестр сетевой хук при запуске модуля;
 * расширение, ещё живущее в монолите, позже заменяет его своим в `initialize()`.
 *
 * Права стола реестр не заменяет, а объединяет, поэтому сетевой поставщик прав
 * регистрируется только после выноса: иначе сбор стола ходил бы к
 * несуществующему приложению на каждом входе.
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
  ) {}

  onModuleInit(): void {
    this.parameters.registerMarketplaceHook(new AppPortMarketplaceOffer(this.catalog));
    if (LEGACY_EXTENSION_DATA.market?.embedded) return;
    const marketGrants = new AppPortMarketplaceDesktopGrants(this.catalog);
    this.grants.register(marketGrants);
    // Стол приложения строит рамка, сборка стола его не видит: права страниц
    // ядро прикладывает к списку фронтов (installed-frontends).
    this.packageGrants.register(marketGrants);
    // Описание процессов Стола заказов в отчётах — у приложения: сущности в его базе.
    processContentRegistry.register(MARKETPLACE_CONTENT_PROCESS_TYPES, new AppPortMarketplaceProcessContent(this.catalog));
  }
}
