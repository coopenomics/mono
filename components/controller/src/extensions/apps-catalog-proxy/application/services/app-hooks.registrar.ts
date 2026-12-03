import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
  REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT,
  type IRegistrationDocumentParametersRegistryPort,
} from '@coopenomics/innercoop';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { AppPortMarketplaceOffer } from './app-port-marketplace-offer';

/**
 * Хуки ядра, которые после выноса расширения реализует приложение каталога
 * (03.12.2026, 487-46). Ядро кладёт в реестр сетевой хук при запуске модуля;
 * расширение, ещё живущее в монолите, позже заменяет его своим в `initialize()`.
 */
@Injectable()
export class AppHooksRegistrar implements OnModuleInit {
  constructor(
    @Inject(REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT)
    private readonly parameters: IRegistrationDocumentParametersRegistryPort,
    private readonly catalog: AppsCatalogHttpService,
  ) {}

  onModuleInit(): void {
    this.parameters.registerMarketplaceHook(new AppPortMarketplaceOffer(this.catalog));
  }
}
