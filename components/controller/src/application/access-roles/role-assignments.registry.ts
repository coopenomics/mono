import { Global, Inject, Injectable, Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { InnerAssignableRole, InnerAttachedRole, InnerRolePermission, IRoleAssignmentsPort } from '@coopenomics/innercoop';
import config from '~/config/config';
import {
  ROLE_ASSIGNMENT_REPOSITORY,
  type RoleAssignmentRepository,
} from '~/domain/access-roles/role-assignment.repository';
import { PLATFORM_ROLE_KEYS, PLATFORM_ROLES, type PlatformRoleDefinition } from './platform-roles';

/**
 * Роли узла: их даёт состав совета и статус пайщика, назначить их нельзя.
 * Приложение с ролью под таким ключом выдало бы её держателю права совета
 * или председателя, поэтому объявление останавливает запуск.
 */
export const NODE_ROLE_KEYS: ReadonlySet<string> = new Set(['account', 'participant', 'council', 'chairman', 'user', 'member']);

/** Собственная роль приложения: что о ней сказало приложение. */
export interface DeclaredRole extends InnerAssignableRole {
  extensionName: string;
}

/** Вклад приложения в общую роль: полномочия из его таблицы прав. */
export interface RoleAttachment {
  extensionName: string;
  permissions: readonly InnerRolePermission[];
  appTitle?: string;
}

/**
 * Реестр назначаемых ролей (C28-90, решение владельца 30.12.2026).
 *
 * Общие роли (кассир, бухгалтер, ревизор) принадлежат платформе: приложения
 * привязывают к ним свои полномочия и при выключении забирают их, а само
 * назначение пайщика остаётся на роль. Собственные роли приложения (например,
 * администратор приложения или преподаватель) объявляет само приложение;
 * назначение такой роли хранит и приложение, поэтому ключ одного приложения
 * не открывает права другого.
 */
@Injectable()
export class RoleAssignmentsRegistry implements IRoleAssignmentsPort, OnApplicationBootstrap {
  private readonly declared = new Map<string, DeclaredRole>();
  /** Общая роль → приложения, которые дали ей полномочия в своей таблице прав. */
  private readonly attached = new Map<string, RoleAttachment[]>();

  constructor(@Inject(ROLE_ASSIGNMENT_REPOSITORY) private readonly assignments: RoleAssignmentRepository) {}

  /** Справочник общих ролей платформы. */
  platformRoles(): readonly PlatformRoleDefinition[] {
    return PLATFORM_ROLES;
  }

  declare(extensionName: string, roles: readonly InnerAssignableRole[]): void {
    const seen = new Set<string>();
    for (const role of roles) {
      if (NODE_ROLE_KEYS.has(role.key)) {
        // i18n-ignore: ошибка разработчика — узел не запускается, пайщик этот текст не видит
        throw new Error(`Ключ «${role.key}» занят ролью узла: приложение «${extensionName}» объявить его назначаемой ролью не может`);
      }
      if (PLATFORM_ROLE_KEYS.has(role.key)) {
        // i18n-ignore: ошибка разработчика — узел не запускается, пайщик этот текст не видит
        throw new Error(`Ключ «${role.key}» занят общей ролью платформы: приложение «${extensionName}» может только дополнить её полномочиями`);
      }
      if (seen.has(role.key)) {
        // i18n-ignore: ошибка разработчика — узел не запускается, пайщик этот текст не видит
        throw new Error(`Ключ назначаемой роли «${role.key}» объявлен дважды в приложении «${extensionName}»`);
      }
      seen.add(role.key);
      const known = this.declared.get(role.key);
      if (known && known.extensionName !== extensionName) {
        // i18n-ignore: ошибка разработчика — узел не запускается, пайщик этот текст не видит
        throw new Error(`Ключ назначаемой роли «${role.key}» объявлен дважды: приложениями «${known.extensionName}» и «${extensionName}»`);
      }
    }
    // Повторное объявление заменяет весь прежний перечень приложения;
    // проверки выше уже прошли, поэтому отказ не оставит половину новых ролей.
    for (const [key, known] of this.declared) {
      if (known.extensionName === extensionName) this.declared.delete(key);
    }
    for (const role of roles) this.declared.set(role.key, { ...role, extensionName });
  }

  /** Снять собственные роли приложения при удалении приложения каталога. */
  undeclare(extensionName: string): void {
    for (const [key, role] of this.declared) {
      if (role.extensionName === extensionName) this.declared.delete(key);
    }
  }

  attach(extensionName: string, roles: readonly InnerAttachedRole[]): void {
    for (const role of roles) {
      if (!PLATFORM_ROLE_KEYS.has(role.key)) {
        // i18n-ignore: ошибка разработчика — узел не запускается, пайщик этот текст не видит
        throw new Error(`Приложение «${extensionName}» дополняет неизвестную общую роль «${role.key}»`);
      }
    }
    // Повторное присоединение тем же приложением заменяет весь прежний
    // перечень, а не задваивает полномочия в карточке роли.
    for (const [key, attachments] of this.attached) {
      const rest = attachments.filter((attachment) => attachment.extensionName !== extensionName);
      if (rest.length === 0) this.attached.delete(key);
      else if (rest.length !== attachments.length) this.attached.set(key, rest);
    }
    for (const role of roles) {
      const known = this.attached.get(role.key) ?? [];
      this.attached.set(role.key, [
        ...known,
        { extensionName, permissions: role.permissions, ...(role.appTitle ? { appTitle: role.appTitle } : {}) },
      ]);
    }
  }

  /**
   * Приложения запускаются в произвольном порядке, поэтому вклады ещё раз
   * сверяются с общим справочником ролей перед началом работы узла.
   */
  onApplicationBootstrap(): void {
    for (const [key, attachments] of this.attached) {
      if (PLATFORM_ROLE_KEYS.has(key)) continue;
      for (const attachment of attachments) {
        // i18n-ignore: ошибка разработчика — узел не запускается, пайщик этот текст не видит
        throw new Error(`Приложение «${attachment.extensionName}» дополняет неизвестную общую роль «${key}»`);
      }
    }
  }

  /** Вклады приложений в общую роль. */
  attachmentsOf(key: string): RoleAttachment[] {
    return this.attached.get(key) ?? [];
  }

  /** Собственные роли приложений. */
  list(): DeclaredRole[] {
    return [...this.declared.values()];
  }

  find(key: string): DeclaredRole | undefined {
    return this.declared.get(key);
  }

  async holdersOf(extensionName: string, role: string): Promise<string[]> {
    const platform = PLATFORM_ROLE_KEYS.has(role);
    if (platform) {
      if (!this.attachmentsOf(role).some((attachment) => attachment.extensionName === extensionName)) return [];
    } else if (this.declared.get(role)?.extensionName !== extensionName) {
      return [];
    }
    const active = await this.assignments.findActive(config.coopname);
    return active
      .filter((row) => row.role === role && (platform ? row.extension_name === null : row.extension_name === extensionName))
      .map((row) => row.username);
  }

  async rolesOf(extensionName: string, username: string): Promise<string[]> {
    const platformKeys = new Set(
      [...this.attached.entries()]
        .filter(([key, attachments]) => PLATFORM_ROLE_KEYS.has(key) && attachments.some((item) => item.extensionName === extensionName))
        .map(([key]) => key)
    );
    const appKeys = new Set(
      [...this.declared.values()].filter((role) => role.extensionName === extensionName).map((role) => role.key)
    );
    if (platformKeys.size === 0 && appKeys.size === 0) return [];
    const active = await this.assignments.findActiveByUser(config.coopname, username);
    const assigned = active.filter((row) =>
      row.extension_name === null
        ? platformKeys.has(row.role)
        : row.extension_name === extensionName && appKeys.has(row.role)
    );
    return [...new Set(assigned.map((row) => row.role))];
  }
}

@Global()
@Module({
  providers: [RoleAssignmentsRegistry],
  exports: [RoleAssignmentsRegistry],
})
export class RoleAssignmentsRegistryModule {}
