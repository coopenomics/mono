/**
 * Расширение «developer» (487-27): два стола поверх прокси каталога.
 *
 *  - `developer` — «Стол разработчика» пайщика-издателя: свои пакеты, их
 *    цены и ключи каталога, инструкция выпуска из терминала. Право
 *    `Publisher:manage` есть у каждого принятого пайщика.
 *  - `appsadmin` — «Стол администратора» председателя: модерация, все
 *    пакеты, цены и издатели кооператива. Право `Developer:manage`.
 *
 * Права — `application/access/developer-rights.ts`. Состояние расширения —
 * таблица `apps_publishers` (миграции — `apps-catalog-proxy.database-migrations.ts`).
 * Конфига нет: адреса каталога берутся из env контроллера.
 */
import { Inject, Injectable } from '@nestjs/common';
import {
  BaseExtensionModule,
  EXTENSION_REPOSITORY,
  platformSettings,
  type ExtensionDomainEntity,
  type ExtensionDomainRepository,
} from '@coopenomics/extension-kit';
import { LOGGER_PORT, USER_DIRECTORY_PORT, type ILoggerPort, type IUserDirectoryPort } from '@coopenomics/innercoop';
import { z } from 'zod';
import { AppsPublishersService } from './application/services/apps-publishers.service';
import { firstPartyPackagesOf } from './application/services/first-party-publishers';

export const Schema = z.object({});
export type IConfig = z.infer<typeof Schema>;
export const defaultConfig: IConfig = {};

@Injectable()
export class DeveloperExtension extends BaseExtensionModule {
  constructor(
    @Inject(EXTENSION_REPOSITORY) private readonly extensionRepository: ExtensionDomainRepository,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort,
    @Inject(AppsPublishersService) private readonly publishers: AppsPublishersService,
    @Inject(USER_DIRECTORY_PORT) private readonly users: IUserDirectoryPort,
  ) {
    super();
    this.logger.setContext(DeveloperExtension.name);
  }

  name = 'developer';
  extension!: ExtensionDomainEntity<IConfig>;
  public configSchemas = Schema;
  public defaultConfig = defaultConfig;

  /**
   * Таблицу назначений создаёт миграция расширения. При запуске узел
   * кооператива-владельца scope назначает председателя издателем первых
   * приложений платформы (`first-party-publishers.ts`); повтор назначения —
   * пустая операция. Сбой журналируется и запуск стола не роняет.
   */
  async initialize(): Promise<void> {
    const packages = firstPartyPackagesOf(platformSettings().coopname);
    if (packages.length === 0) return;
    try {
      const chairmen = await this.users.findByRoles(['chairman']);
      for (const chairman of chairmen) {
        for (const packageId of packages) {
          await this.publishers.add({ username: chairman.username, packageId, addedBy: platformSettings().coopname });
        }
      }
    } catch (error) {
      this.logger.warn(`издатель первых приложений не назначен: ${(error as Error).message}`);
    }
  }
}
