import { Inject, Injectable } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  NOTIFICATION_PORT,
  ROLE_ASSIGNMENT_CHANGED_EVENT,
  type INotificationPort,
  type InnerRolePermission,
  type RoleAssignmentChangedEvent,
} from '@coopenomics/innercoop';
import { Workflows } from '@coopenomics/notifications';
import config from '~/config/config';
import { t } from '~/i18n';
import { ExtensionListingInteractor } from '~/application/appstore/interactors/extension-listing.interactor';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { ACCOUNT_DATA_PORT, type AccountDataPort } from '~/domain/account/ports/account-data.port';
import {
  ROLE_ASSIGNMENT_REPOSITORY,
  type RoleAssignmentData,
  type RoleAssignmentRepository,
} from '~/domain/access-roles/role-assignment.repository';
import { USER_REPOSITORY, type UserRepository } from '~/domain/user/repositories/user.repository';
import { AppRegistry } from '~/extensions/extensions.registry';
import { RolePermissionAccess, type AssignableRoleDTO, type RoleAssignmentDTO } from './dto/assignable-role.dto';
import type { RoleAssignmentInputDTO } from './dto/role-assignment-input.dto';
import { PLATFORM_ROLE_SCOPE, platformRole, type PlatformRoleDefinition } from './platform-roles';
import { RoleAssignmentsRegistry, type DeclaredRole } from './role-assignments.registry';

/** Представление роли для карточки управления доступом и назначения. */
interface RoleView {
  key: string;
  title: string;
  description: string;
  scope: 'platform' | 'app';
  extension_name: string;
  extension_title: string;
  permissions: readonly InnerRolePermission[];
  /** Приложение собственной роли; `null` — общая роль платформы. */
  scopeExtension: string | null;
}

/**
 * Управление доступом (C28-90, решение владельца 30.12.2026): общие роли
 * платформы складываются из вкладов установленных приложений, собственные роли
 * приложения объявляет само приложение.
 */
@Injectable()
export class AccessRolesService {
  constructor(
    private readonly registry: RoleAssignmentsRegistry,
    private readonly extensions: ExtensionListingInteractor,
    @Inject(ROLE_ASSIGNMENT_REPOSITORY) private readonly assignments: RoleAssignmentRepository,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(ACCOUNT_DATA_PORT) private readonly accounts: AccountDataPort,
    @Inject(NOTIFICATION_PORT) private readonly notifications: INotificationPort,
    private readonly logger: WinstonLoggerService,
    private readonly events: EventEmitter2
  ) {
    this.logger.setContext(AccessRolesService.name);
  }

  /** Общие роли с вкладами установленных приложений и собственные роли установленных приложений. */
  async list(): Promise<AssignableRoleDTO[]> {
    const [active, installed] = await Promise.all([this.assignments.findActive(config.coopname), this.installedApps()]);
    const platform = this.registry
      .platformRoles()
      .map((role) => this.platformView(role, installed))
      // Общая роль остаётся в перечне, пока у неё есть полномочия или держатели:
      // назначение переживает выключение приложения, и председатель должен
      // видеть его и мочь снять, даже когда вклад приложений временно пуст.
      .filter(
        (role) =>
          role.permissions.length > 0 ||
          active.some((row) => row.role === role.key && row.extension_name === null)
      );
    const own = this.registry
      .list()
      .filter((role) => this.isActive(role.extensionName, installed))
      .map((role) => this.appView(role));
    return Promise.all([...platform, ...own].map((role) => this.present(role, active)));
  }

  /** Встроенные установленные и включённые приложения; приложение каталога живёт в реестре, пока установлено. */
  private async installedApps(): Promise<Set<string>> {
    const apps = await this.extensions.getCombinedAppList({ is_installed: true, is_available: true, enabled: true });
    return new Set(apps.map((app) => app.name));
  }

  private isActive(extensionName: string, installed: ReadonlySet<string>): boolean {
    return installed.has(extensionName) || !(extensionName in AppRegistry);
  }

  /** Назначить роль пайщику. Повторное назначение ничего не меняет. */
  async assign(actor: string, data: RoleAssignmentInputDTO): Promise<AssignableRoleDTO> {
    const installed = await this.installedApps();
    const role = this.assignable(data.role, installed);
    const user = await this.users.findByUsername(data.username);
    if (!user?.isActive()) {
      throw DomainError.unprocessable('ACCESS_ROLE_PARTICIPANT_REQUIRED', { username: data.username });
    }
    const assigned = await this.assignments.assign({
      coopname: config.coopname,
      username: data.username,
      extension_name: role.scopeExtension,
      role: role.key,
      assigned_by: actor,
    });
    if (assigned) {
      this.changed(role, data.username);
      await this.notify(Workflows.AccessRoleAssigned.id, role, data.username);
    }
    return this.present(role, await this.assignments.findActive(config.coopname));
  }

  /** Снять роль с пайщика. Снятие роли, которой у пайщика нет, ничего не меняет. */
  async revoke(actor: string, data: RoleAssignmentInputDTO): Promise<AssignableRoleDTO> {
    const installed = await this.installedApps();
    const role = this.revocable(data.role, installed);
    const revoked = await this.assignments.revoke(
      config.coopname,
      data.username,
      role.key,
      role.scopeExtension,
      actor
    );
    if (revoked) {
      this.changed(role, data.username);
      await this.notify(Workflows.AccessRoleRevoked.id, role, data.username);
    }
    return this.present(role, await this.assignments.findActive(config.coopname));
  }

  /** Сообщить приложениям, что состав держателей роли изменился. */
  private changed(role: RoleView, username: string): void {
    const event: RoleAssignmentChangedEvent = {
      extensionName: role.scope === 'platform' ? PLATFORM_ROLE_SCOPE : role.extension_name,
      role: role.key,
      username,
    };
    this.events.emit(ROLE_ASSIGNMENT_CHANGED_EVENT, event);
  }

  private assignable(key: string, installed: ReadonlySet<string>): RoleView {
    const platform = platformRole(key);
    if (platform) {
      const role = this.platformView(platform, installed);
      if (role.permissions.length === 0) {
        throw DomainError.notFound('ACCESS_ROLE_UNKNOWN', { role: key });
      }
      return role;
    }
    const declared = this.registry.find(key);
    if (!declared || !this.isActive(declared.extensionName, installed)) {
      throw DomainError.notFound('ACCESS_ROLE_UNKNOWN', { role: key });
    }
    return this.appView(declared);
  }

  private revocable(key: string, installed: ReadonlySet<string>): RoleView {
    const platform = platformRole(key);
    if (platform) return this.platformView(platform, installed);
    const declared = this.registry.find(key);
    if (!declared) throw DomainError.notFound('ACCESS_ROLE_UNKNOWN', { role: key });
    return this.appView(declared);
  }

  private platformView(role: PlatformRoleDefinition, installed: ReadonlySet<string>): RoleView {
    const attachments = this.registry
      .attachmentsOf(role.key)
      .filter((attachment) => this.isActive(attachment.extensionName, installed));
    const contributors = [...new Set(attachments.map((attachment) => attachment.extensionName))];
    return {
      key: role.key,
      title: role.title,
      description: role.description,
      scope: 'platform',
      extension_name: PLATFORM_ROLE_SCOPE,
      extension_title: contributors
        .map((extensionName) => this.contributorTitle(extensionName))
        .join(' · ') || t('accessRoles.platformTitle'),
      permissions: attachments.flatMap((attachment) => [...attachment.permissions]),
      scopeExtension: null,
    };
  }

  private appView(role: DeclaredRole): RoleView {
    return {
      key: role.key,
      title: role.title,
      description: role.description,
      scope: 'app',
      extension_name: role.extensionName,
      extension_title: this.appTitle(role.extensionName, role.appTitle),
      permissions: role.permissions,
      scopeExtension: role.extensionName,
    };
  }

  private contributorTitle(extensionName: string): string {
    if (extensionName === 'expenses') return t('accessRoles.contributors.expenses');
    return this.appTitle(extensionName);
  }

  private appTitle(extensionName: string, declaredTitle?: string): string {
    if (extensionName === 'core') return t('accessRoles.platformTitle');
    const titleFromRole = this.registry.list().find((r) => r.extensionName === extensionName && r.appTitle)?.appTitle;
    return declaredTitle ?? titleFromRole ?? AppRegistry[extensionName]?.title ?? extensionName;
  }

  private async present(role: RoleView, active: RoleAssignmentData[]): Promise<AssignableRoleDTO> {
    const holders = active.filter(
      (row) => row.role === role.key && row.extension_name === role.scopeExtension
    );
    const assignments: RoleAssignmentDTO[] = await Promise.all(
      holders.map(async (row) => ({
        username: row.username,
        display_name: await this.displayName(row.username),
        assigned_by: row.assigned_by,
        assigned_by_name: await this.displayName(row.assigned_by),
        assigned_at: row.assigned_at,
      }))
    );
    return {
      key: role.key,
      title: role.title,
      description: role.description,
      extension_name: role.extension_name,
      extension_title: role.extension_title,
      permissions: role.permissions.map((permission) => ({
        title: permission.title,
        access: permission.access === 'write' ? RolePermissionAccess.WRITE : RolePermissionAccess.READ,
      })),
      assignments,
    };
  }

  /** Имя пайщика; учётная запись без данных показывается учётным именем. */
  private async displayName(username: string): Promise<string> {
    try {
      return (await this.accounts.getDisplayName(username)) || username;
    } catch {
      return username;
    }
  }

  /** Сообщить пайщику о роли. Доставка назначение не держит: отказ уходит в журнал. */
  private async notify(workflowId: string, role: RoleView, username: string): Promise<void> {
    try {
      const user = await this.users.findByUsername(username);
      const subscriberId = user?.subscriber_id?.trim();
      if (!user || !subscriberId) return;
      const payload: Workflows.AccessRoleAssigned.IPayload = {
        roleTitle: role.title,
        roleDescription: role.description,
        appTitle: role.extension_title,
      };
      await this.notifications.notify({
        coopname: config.coopname,
        workflowId,
        to: { subscriberId, email: user.email, username },
        payload,
      });
    } catch (error) {
      this.logger.error(`Уведомление о роли «${role.key}» пайщику ${username} не отправлено: ${(error as Error).message}`);
    }
  }
}
