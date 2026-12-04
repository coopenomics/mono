// ========== ./resolvers/extension.resolver.ts ==========
import { Resolver, Query, Mutation, Args, Context } from '@nestjs/graphql';
import { AppManagementService } from '../services/extension.service';
import { ExtensionDTO } from '../dto/extension-graphql.dto';
import { ExtensionGraphQLInput } from '../dto/extension-graphql-input.dto';
import { ExtensionLogDTO } from '../dto/extension-log.dto';
import { GetExtensionLogsInputDTO } from '../dto/get-extension-logs-input.dto';
import { Inject, UseGuards } from '@nestjs/common';
import {
  APP_RIGHTS,
  type AppRights,
  checkRight,
  GqlJwtAuthGuard,
  createPaginationResult,
  hasServerSecret,
  PaginationInputDTO,
  RequireRight,
  RightsGuard,
} from '@coopenomics/extension-kit';
import { GetExtensionsGraphQLInput } from '../dto/get-extensions-input.dto';
import { UninstallExtensionGraphQLInput } from '../dto/uninstall-extension-input.dto';
const ExtensionLogsPaginationResult = createPaginationResult(ExtensionLogDTO, 'ExtensionLogs');

@Resolver(() => ExtensionDTO)
export class AppStoreResolver<TConfig = any> {
  constructor(
    private readonly appManagementService: AppManagementService<TConfig>,
    @Inject(APP_RIGHTS) private readonly rights: AppRights
  ) {}

  /**
   * Список расширений — по праву ядра `Extension:read`: оно у совета, а значит и у
   * председателя (C28-103: 03.12.2026 член совета открыл стол «Каталог
   * приложений» по `Apps:read`, а список отказал «Недостаточно прав»: запрос
   * требовал `Extension:manage`, которое есть только у председателя). Право
   * `Apps` объявляет расширение «Приложения», гард ядра его не знает. Настройки
   * расширений получает только тот, кто ими управляет: в них лежат параметры
   * платёжных провайдеров; остальным ответ отдаёт `config` пустым.
   */
  @Query(() => [ExtensionDTO], { name: 'getExtensions', description: 'Получить список расширений' })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Extension', 'read')
  async getAppList(
    @Context() ctx: { req?: any },
    @Args('data', { type: () => GetExtensionsGraphQLInput, nullable: true }) data?: GetExtensionsGraphQLInput
  ): Promise<ExtensionDTO<TConfig>[]> {
    const list = await this.appManagementService.getCombinedAppList(data);
    if (await this.canManageExtensions(ctx?.req)) return list;
    return list.map((app) => Object.assign(app, { config: null as unknown as TConfig }));
  }

  /** Та же проверка `Extension:manage`, что у RightsGuard, — без отказа. */
  private async canManageExtensions(request: any): Promise<boolean> {
    if (hasServerSecret(request?.headers)) return true;
    const user = request?.user as { username?: string; role?: string; status?: string } | undefined;
    if (!user?.username) return false;
    const caller = { username: user.username, role: user.role, status: user.status };
    const roles = await this.rights.roles(caller, request);
    const outcome = await checkRight(this.rights, caller, roles, { resource: 'Extension', action: 'manage' }, {});
    return outcome.allowed;
  }

  @Query(() => ExtensionLogsPaginationResult, {
    name: 'getExtensionLogs',
    description: 'Получить логи расширений с фильтрацией и пагинацией',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Extension', 'read')
  async getExtensionLogs(
    @Args('data', { type: () => GetExtensionLogsInputDTO, nullable: true }) data?: GetExtensionLogsInputDTO,
    @Args('options', { type: () => PaginationInputDTO, nullable: true }) options?: PaginationInputDTO
  ): Promise<{ items: ExtensionLogDTO[]; totalCount: number; totalPages: number; currentPage: number }> {
    return this.appManagementService.getExtensionLogs(data, options);
  }

  @Mutation(() => ExtensionDTO, { name: 'installExtension', description: 'Установить расширение' })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Extension', 'manage')
  async installApp(
    @Args('data', { type: () => ExtensionGraphQLInput }) data: ExtensionGraphQLInput<TConfig>
  ): Promise<ExtensionDTO<TConfig>> {
    return this.appManagementService.installApp(data);
  }

  @Mutation(() => ExtensionDTO, { name: 'updateExtension', description: 'Обновить расширение' })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Extension', 'manage')
  async updateExtension(
    @Args('data', { type: () => ExtensionGraphQLInput }) data: ExtensionGraphQLInput<TConfig>
  ): Promise<ExtensionDTO<TConfig>> {
    return this.appManagementService.updateApp(data);
  }

  @Mutation(() => Boolean, { name: 'uninstallExtension', description: 'Удалить расширение' })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('Extension', 'manage')
  async uninstallApp(
    @Args('data', { type: () => UninstallExtensionGraphQLInput }) data: UninstallExtensionGraphQLInput
  ): Promise<boolean> {
    return this.appManagementService.uninstallApp(data);
  }
}
