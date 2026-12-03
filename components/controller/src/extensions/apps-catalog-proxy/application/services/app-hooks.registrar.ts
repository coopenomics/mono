import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
  DESKTOP_GRANTS_REGISTRY_PORT,
  REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT,
  type IDesktopGrantsRegistryPort,
  type IRegistrationDocumentParametersRegistryPort,
} from '@coopenomics/innercoop';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { AppPortMarketplaceDesktopGrants } from './app-port-marketplace-desktop-grants';
import { AppPortMarketplaceOffer } from './app-port-marketplace-offer';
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
  ) {}

  onModuleInit(): void {
    this.parameters.registerMarketplaceHook(new AppPortMarketplaceOffer(this.catalog));
    if (!LEGACY_EXTENSION_DATA.market?.embedded) this.grants.register(new AppPortMarketplaceDesktopGrants(this.catalog));
  }
}
