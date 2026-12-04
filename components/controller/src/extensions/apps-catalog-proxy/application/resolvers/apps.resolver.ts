/**
 * GraphQL приложения «Приложения» (26.10.2026): витрина каталога, подписка и
 * отмена, переключатель, подписки и кошелёк узла у провайдера.
 *
 * Чтение — совету и председателю (`Apps:read`), действия — председателю
 * (`Apps:manage`). Пайщик видит страницы подключения у оператора по праву
 * `Connection:read:own`, их данные отдают резолверы ядра.
 */
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { CurrentUser, GqlJwtAuthGuard, RequireRight, RightsGuard } from '@coopenomics/extension-kit';
import { type IMonoAccount } from '@coopenomics/innercoop';
import { NodeAppsService } from '../services/node-apps.service';
import { CatalogAppSettingsService } from '../services/catalog-app-settings.service';
import { CatalogAppSettingsDTO, SaveCatalogAppSettingsInputDTO } from '../dto/catalog-app-settings.dto';
import { AppsCatalogRemotePackageDTO } from '../dto/apps-catalog-remote-package.dto';
import { AppsNodeBillingDTO } from '../dto/apps-node-billing.dto';
import { CatalogAppAboutDTO } from '../dto/catalog-app-about.dto';
import { SubscribePackageInputDTO } from '../dto/subscribe-package-input.dto';
import { SubscribePackageResultDTO } from '../dto/subscribe-package-result.dto';
import { SetCatalogAppEnabledInputDTO, UnsubscribePackageResultDTO, UpdateCatalogAppInputDTO } from '../dto/catalog-app-input.dto';
import {
  CatalogAppRightsDTO,
  GrantCatalogAppRightsInputDTO,
  SetCatalogAppRightsAutoAcceptInputDTO,
} from '../dto/catalog-app-rights.dto';

@Resolver()
export class AppsResolver {
  constructor(
    private readonly apps: NodeAppsService,
    private readonly settings: CatalogAppSettingsService,
  ) {}

  @Query(() => CatalogAppSettingsDTO, {
    name: 'catalogAppSettings',
    nullable: true,
    description:
      'Настройки приложения каталога для страницы приложения: форма, значения и завершена ли установка. ' +
      'Пусто — у приложения нет настроек либо оно не установлено или выключено.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'read')
  async catalogAppSettings(
    @Args('packageId', { type: () => String }) packageId: string,
  ): Promise<CatalogAppSettingsDTO | null> {
    return this.settings.form(packageId);
  }

  @Mutation(() => CatalogAppSettingsDTO, {
    name: 'saveCatalogAppSettings',
    description:
      'Сохраняет настройки приложения каталога. Значения хранит приложение, секреты — шифротекстом; ' +
      'обязательные настройки заполнены — установка завершена.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'manage')
  async saveCatalogAppSettings(
    @Args('data', { type: () => SaveCatalogAppSettingsInputDTO }) data: SaveCatalogAppSettingsInputDTO,
    @CurrentUser() currentUser: IMonoAccount,
  ): Promise<CatalogAppSettingsDTO> {
    return this.settings.save(data.packageId, data.values, currentUser.username);
  }

  @Query(() => [AppsCatalogRemotePackageDTO], {
    name: 'appsCatalogRemotePackages',
    description:
      'Приложения каталога для этого узла: цена и пробный срок у провайдера подключения, подписка кооператива, ' +
      'получен ли фронт и включено ли приложение. Пакет без цены у провайдера не показывается.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'read')
  async appsCatalogRemotePackages(
    @Args('page', { type: () => Number, defaultValue: 1 }) page: number,
    @Args('pageSize', { type: () => Number, defaultValue: 50 }) pageSize: number,
  ): Promise<AppsCatalogRemotePackageDTO[]> {
    return this.apps.listCatalogApps(page, pageSize);
  }

  @Query(() => CatalogAppAboutDTO, {
    name: 'appsCatalogPackageAbout',
    description:
      'О приложении каталога: страница приложения, шаги после установки и издатель действующей версии. ' +
      'Подписка не требуется.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'read')
  async appsCatalogPackageAbout(@Args('packageId', { type: () => String }) packageId: string): Promise<CatalogAppAboutDTO> {
    return this.apps.about(packageId);
  }

  @Query(() => AppsNodeBillingDTO, {
    name: 'appsNodeBilling',
    description:
      'Подписки кооператива у провайдера подключения, сумма к оплате и кошелёк у оператора — только для показа. ' +
      'Пополнение и смена тарифа — на столе пайщика у оператора.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'read')
  async appsNodeBilling(): Promise<AppsNodeBillingDTO> {
    return this.apps.nodeBilling();
  }

  @Mutation(() => SubscribePackageResultDTO, {
    name: 'subscribePackage',
    description:
      'Оформляет подписку кооператива на приложение из каталога у провайдера подключения. ' +
      'С пробным сроком из публикации подписка стартует пробной. Только председатель.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'manage')
  async subscribePackage(
    @Args('data', { type: () => SubscribePackageInputDTO }) data: SubscribePackageInputDTO,
  ): Promise<SubscribePackageResultDTO> {
    return this.apps.subscribe(data.packageId);
  }

  @Mutation(() => UnsubscribePackageResultDTO, {
    name: 'unsubscribePackage',
    description: 'Отменяет подписку кооператива на приложение: строка счёта снимается, доступ к пакету закрывается.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'manage')
  async unsubscribePackage(
    @Args('data', { type: () => SubscribePackageInputDTO }) data: SubscribePackageInputDTO,
  ): Promise<UnsubscribePackageResultDTO> {
    return this.apps.unsubscribe(data.packageId);
  }

  @Mutation(() => Boolean, {
    name: 'setCatalogAppEnabled',
    description: 'Включает или выключает приложение каталога на рабочем столе; подписка при этом не меняется.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'manage')
  async setCatalogAppEnabled(
    @Args('data', { type: () => SetCatalogAppEnabledInputDTO }) data: SetCatalogAppEnabledInputDTO,
  ): Promise<boolean> {
    return this.apps.setEnabled(data.packageId, data.enabled);
  }

  @Mutation(() => Boolean, {
    name: 'updateCatalogApp',
    description:
      'Обновляет приложение каталога сейчас: узел сверяет версию с каталогом и устанавливает новую, ' +
      'не дожидаясь плановой проверки. Ход установки отражается на странице приложения.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'manage')
  async updateCatalogApp(
    @Args('data', { type: () => UpdateCatalogAppInputDTO }) data: UpdateCatalogAppInputDTO,
  ): Promise<boolean> {
    return this.apps.requestUpdate(data.packageId);
  }

  @Query(() => CatalogAppRightsDTO, {
    name: 'catalogAppRights',
    description:
      'Права ядра приложения каталога на этом узле: что просит действующая версия, с чем председатель согласился ' +
      'и какой запрос новых прав ждёт ответа.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'read')
  async catalogAppRights(@Args('packageId', { type: () => String }) packageId: string): Promise<CatalogAppRightsDTO> {
    return this.apps.rights(packageId);
  }

  @Mutation(() => CatalogAppRightsDTO, {
    name: 'grantCatalogAppRights',
    description:
      'Согласие председателя на права ядра приложения. Без согласия ядро не выдаёт приложению ключ: ' +
      'новое приложение не ставится, обновление с новыми правами ждёт на прежней версии.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'manage')
  async grantCatalogAppRights(
    @Args('data', { type: () => GrantCatalogAppRightsInputDTO }) data: GrantCatalogAppRightsInputDTO,
    @CurrentUser() currentUser: IMonoAccount,
  ): Promise<CatalogAppRightsDTO> {
    return this.apps.grantRights(data.packageId, { ports: data.ports, chainActions: data.chainActions }, currentUser.username);
  }

  @Mutation(() => CatalogAppRightsDTO, {
    name: 'setCatalogAppRightsAutoAccept',
    description:
      'Переключатель «Принимать новые права после одобрения модератора каталога»: включён — обновления ' +
      'с новыми правами ставятся без вопроса.',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Apps', 'manage')
  async setCatalogAppRightsAutoAccept(
    @Args('data', { type: () => SetCatalogAppRightsAutoAcceptInputDTO }) data: SetCatalogAppRightsAutoAcceptInputDTO,
    @CurrentUser() currentUser: IMonoAccount,
  ): Promise<CatalogAppRightsDTO> {
    return this.apps.setRightsAutoAccept(data.packageId, data.enabled, currentUser.username);
  }
}
