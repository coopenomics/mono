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
import {
  COOPERATIVE_VARS_PORT,
  LOGGER_PORT,
  USER_DIRECTORY_PORT,
  type ICooperativeVarsPort,
  type ILoggerPort,
  type IUserDirectoryPort,
} from '@coopenomics/innercoop';
import { z } from 'zod';
import { AppsPublishersService } from './application/services/apps-publishers.service';
import { firstPartyPackagesOf } from './application/services/first-party-publishers';
import { AppsCatalogHttpService } from './infrastructure/apps-catalog-http.service';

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
    @Inject(COOPERATIVE_VARS_PORT) private readonly vars: ICooperativeVarsPort,
    @Inject(AppsCatalogHttpService) private readonly catalog: AppsCatalogHttpService,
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
    await this.sendPublisherName();
    await this.assignFirstPartyPublishers();
  }

  /**
   * Каталог показывает издателя сокращённым наименованием кооператива
   * (487-42): узел передаёт его своим токеном при каждом запуске стола —
   * переименование кооператива доходит до карточек само. Каталог принимает
   * наименование только у кооператива из списка издателей; отказ и сбой
   * запуск стола не роняют.
   */
  private async sendPublisherName(): Promise<void> {
    try {
      const vars = await this.vars.get();
      if (!vars?.name) return;
      const displayName = publisherDisplayName(vars.shortAbbr, vars.name);
      await this.catalog.setPublisherDisplayName(displayName);
    } catch (error) {
      this.logger.warn(`наименование издателя не передано каталогу: ${(error as Error).message}`);
    }
  }

  private async assignFirstPartyPublishers(): Promise<void> {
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

/** Сокращённое наименование кооператива: «ПК «ВОСХОД»», как в документах. */
export function publisherDisplayName(shortAbbr: string, name: string): string {
  const title = name.trim().replace(/^[«"](.*)[»"]$/, '$1');
  const abbr = shortAbbr.trim();
  return abbr ? `${abbr} «${title}»` : title;
}
