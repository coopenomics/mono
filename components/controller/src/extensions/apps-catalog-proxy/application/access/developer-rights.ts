import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { councilRolesOf, desktopGrantsOf, type AppRights, type RightsCaller, type RightsTable } from '@coopenomics/extension-kit';
import { DESKTOP_GRANTS_REGISTRY_PORT, type IDesktopGrantsRegistryPort } from '@coopenomics/innercoop';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

/** Имя рабочего стола расширения: под ним выдаются права страниц. */
export const DEVELOPER_DESKTOP_NAME = 'developer';

/**
 * Председатель — администратор каталога кооператива, издатель — только свои
 * пакеты, оператор — председатель узла оператора каталога.
 */
export type DeveloperRole = 'chairman' | 'operator' | 'publisher';

/**
 * Таблица прав расширения «Стол разработчика» (C28-87): роль → право `Ресурс:действие`.
 *
 *  - `Developer:manage` — все пакеты, цены и издатели кооператива; «Стол
 *    администратора»;
 *  - `CatalogOperator:manage` — модерация выпусков и запись пакета в каталог.
 *    Право есть только на узле оператора каталога: модерацию ведёт оператор,
 *    и ключ оператора каталога держит только его узел (487-37, слово
 *    владельца 27.11.2026: «только у оператора должна быть страница
 *    модерации»). На узле кооператива страницы «Модерация» нет, операции
 *    модерации отвечают отказом в праве;
 *  - `Publisher:manage` — свои пакеты, их цены и ключи каталога; «Стол
 *    разработчика».
 *
 * Столы разработчика и администратора каталога работают только у
 * кооперативов из белого списка издателей каталога (решение владельца
 * 29.11.2026: «оператор ≠ издатель», стол предоставляет каталог; пока это
 * voskhod). Узел спрашивает допуск у каталога (`developerAccess`); без допуска
 * ролей председателя и издателя нет, операции отвечают отказом в праве, а сам
 * каталог отказывает операциям издателя независимо от узла. Право модерации
 * от белого списка не зависит: его даёт ключ оператора каталога.
 *
 * У допущенного кооператива издателем становится любой принятый пайщик: он
 * сам регистрирует пакет на странице «Мои пакеты» (решение владельца
 * 27.11.2026 — прежде издателя назначал председатель, и без него пайщик не
 * мог начать). Выпуск по-прежнему
 * проходит модерацию. Операции издателя сверяют назначение «аккаунт → пакет»
 * в сервисе: право открывает стол, назначение — конкретный пакет.
 */
export const developerRightsTable: RightsTable<DeveloperRole, never> = {
  chairman: [{ when: [], rights: { Developer: ['manage'] } }],
  operator: [{ when: [], rights: { CatalogOperator: ['manage'] } }],
  publisher: [{ when: [], rights: { Publisher: ['manage'] } }],
};

/** Принятый пайщик — по статусу учётной записи узла. */
const ACCEPTED_STATUS = 'active';

/**
 * Описание прав «Стола разработчика»: по нему работают гард операций
 * расширения и права страниц рабочего стола.
 */
@Injectable()
export class DeveloperRights implements AppRights<DeveloperRole, never>, OnModuleInit {
  readonly extensionName = DEVELOPER_DESKTOP_NAME;
  readonly table = developerRightsTable;

  constructor(
    @Inject(DESKTOP_GRANTS_REGISTRY_PORT) private readonly grantsRegistry: IDesktopGrantsRegistryPort,
    private readonly catalog: AppsCatalogHttpService,
  ) {}

  onModuleInit(): void {
    this.grantsRegistry.register(desktopGrantsOf(this));
  }

  async roles(caller: RightsCaller): Promise<DeveloperRole[]> {
    const chairman = councilRolesOf(caller.role).includes('chairman');
    const developer = await this.catalog.developerAccess();
    const roles: DeveloperRole[] = chairman && developer ? ['chairman'] : [];
    // Оператор каталога — председатель узла, у которого есть ключ оператора.
    if (chairman && this.catalog.hasOperatorAccess) roles.push('operator');
    if (developer && caller.status === ACCEPTED_STATUS) roles.push('publisher');
    return roles;
  }
}
