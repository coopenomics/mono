/**
 * Расширение «apps» — «Приложения» (26.10.2026): каталог приложений,
 * установленные приложения, подписки и кошелёк кооператива у провайдера, а
 * на узле оператора — страницы подключения кооператива-пайщика.
 *
 * Стол ставится каждому кооперативу (`defaults`): каталог встроенных
 * расширений нужен всем, а приложения из каталога и подписки появляются,
 * когда у узла есть канал к провайдеру. Раньше каталог жил в столе
 * председателя, а подключение — в столе пайщика; приложение, которое
 * управляет другими приложениями, поставляется как они.
 *
 * Права — `application/access/apps-rights.ts`. Состояние — таблица
 * `apps_catalog_apps` (миграции — `apps-catalog-proxy.database-migrations.ts`).
 */
import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  BaseExtensionModule,
  EXTENSION_REPOSITORY,
  type ExtensionDomainEntity,
  type ExtensionDomainRepository,
} from '@coopenomics/extension-kit';
import {
  LOGGER_PORT,
  ORGANIZATION_LOOKUP_REGISTRY_PORT,
  ADDRESS_LOOKUP_REGISTRY_PORT,
  type IAddressLookupRegistryPort,
  type ILoggerPort,
  type IOrganizationLookupRegistryPort,
} from '@coopenomics/innercoop';
import { AppsCatalogHttpService } from './infrastructure/apps-catalog-http.service';
import { AppPortAddressLookup } from './application/services/app-port-address-lookup';
import { AppPortOrganizationLookup } from './application/services/app-port-organization-lookup';
import { z } from 'zod';

export const Schema = z.object({});
export type IConfig = z.infer<typeof Schema>;
export const defaultConfig: IConfig = {};

@Injectable()
export class AppsExtension extends BaseExtensionModule {
  constructor(
    @Inject(EXTENSION_REPOSITORY) private readonly extensionRepository: ExtensionDomainRepository,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort,
    @Inject(AppsCatalogHttpService) private readonly catalog: AppsCatalogHttpService,
    @Optional() @Inject(ORGANIZATION_LOOKUP_REGISTRY_PORT) private readonly lookupRegistry?: IOrganizationLookupRegistryPort,
    @Optional() @Inject(ADDRESS_LOOKUP_REGISTRY_PORT) private readonly addressRegistry?: IAddressLookupRegistryPort,
  ) {
    super();
    this.logger.setContext(AppsExtension.name);
  }

  name = 'apps';
  extension!: ExtensionDomainEntity<IConfig>;
  public configSchemas = Schema;
  public defaultConfig = defaultConfig;

  async initialize(): Promise<void> {
    // Таблицу состояния создаёт миграция расширения. Анкета вступления
    // спрашивает сведения по ИНН и у приложения каталога — поставщика порта
    // organization-lookup, через посредника оркестратора (01.12.2026).
    this.lookupRegistry?.registerRemote?.(new AppPortOrganizationLookup(this.catalog));
    // Подсказки и проверка адреса анкеты — порт address-lookup (C28-106).
    this.addressRegistry?.registerRemote(new AppPortAddressLookup(this.catalog));
  }
}
