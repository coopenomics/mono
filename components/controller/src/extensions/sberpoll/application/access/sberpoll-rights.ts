import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
  desktopGrantsOf,
  memberRolesOf,
  type AppRights,
  type MemberRole,
  type RightsCaller,
  type RightsTable,
} from '@coopenomics/extension-kit';
import {
  DESKTOP_GRANTS_REGISTRY_PORT,
  MonoAccountStatus,
  ROLE_ASSIGNMENTS_PORT,
  type IDesktopGrantsRegistryPort,
  type IRoleAssignmentsPort,
} from '@coopenomics/innercoop';

export type SberpollRole = MemberRole | 'cashier';

/**
 * Права расширения «Робот Сбер-платежей» (`sberpoll`):
 * - `chairman`: полная настройка ключей/сертификата, проверка подключения, синхронизация и разбор.
 * - `cashier`: просмотр реестра автоплатежей, ручная синхронизация и разбор.
 * - `council`: просмотр статуса и реестра автоплатежей (read-only).
 * - `participant`: доступ закрыт.
 */
export const sberpollRightsTable: RightsTable<SberpollRole, never> = {
  participant: [],
  council: [{ when: [], rights: { Sberpoll: ['read'] } }],
  cashier: [{ when: [], rights: { Sberpoll: ['read', 'sync', 'resolve'] } }],
  chairman: [{ when: [], rights: { Sberpoll: ['manage', 'read', 'sync', 'resolve'] } }],
};

@Injectable()
export class SberpollRights implements AppRights<SberpollRole, never>, OnModuleInit {
  readonly extensionName = 'sberpoll';
  readonly table = sberpollRightsTable;

  constructor(
    @Inject(DESKTOP_GRANTS_REGISTRY_PORT)
    private readonly grantsRegistry: IDesktopGrantsRegistryPort,
    @Inject(ROLE_ASSIGNMENTS_PORT)
    private readonly roleAssignments: IRoleAssignmentsPort
  ) {}

  onModuleInit(): void {
    this.grantsRegistry.register(desktopGrantsOf(this));
  }

  async roles(caller: RightsCaller): Promise<SberpollRole[]> {
    const member: SberpollRole[] = memberRolesOf(caller);
    if (caller.status !== MonoAccountStatus.Active) return member;
    const assigned = await this.roleAssignments.rolesOf('cashier', caller.username);
    if (assigned.includes('cashier')) {
      return [...member, 'cashier'];
    }
    return member;
  }
}
