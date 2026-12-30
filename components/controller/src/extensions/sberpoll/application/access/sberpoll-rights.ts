import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
  EXTENSION_REPOSITORY,
  desktopGrantsOf,
  memberRolesOf,
  platformSettings,
  type AppRights,
  type AttachedRole,
  type ExtensionDomainRepository,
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
import { isSberpollCredentialsConfigured } from '../../domain/entities/sberpoll.records';
import { SberpollRepository } from '../../infrastructure/database/sberpoll.repository';
import { t } from '../../i18n';

export type SberpollRole = MemberRole | 'cashier' | 'accountant';
export type SberpollCondition = 'configured';

/**
 * Права расширения «Робот Сбер-платежей» (`sberpoll`):
 * - Пока расширение выключено или не установлено — доступ закрыт всем ролям.
 * - `chairman`: всегда доступен шлюз настройки (`manage`), а после завершения
 *   подключения (`configured`) открывается реестр автоплатежей (`read`, `sync`, `resolve`).
 * - `cashier`: реестр автоплатежей, ручная синхронизация и разбор — после завершения настройки.
 * - `accountant`: просмотр реестра автоплатежей — после завершения настройки.
 * - `council`: просмотр реестра автоплатежей — после завершения настройки.
 * - `participant`: доступ закрыт.
 */
export const sberpollRightsTable: RightsTable<SberpollRole, SberpollCondition> = {
  participant: [],
  council: [{ when: ['configured'], rights: { Sberpoll: ['read'] } }],
  cashier: [{ when: ['configured'], rights: { Sberpoll: ['read', 'sync', 'resolve'] } }],
  accountant: [{ when: ['configured'], rights: { Sberpoll: ['read'] } }],
  chairman: [
    { when: [], rights: { Sberpoll: ['manage'] } },
    { when: ['configured'], rights: { Sberpoll: ['read', 'sync', 'resolve'] } },
  ],
};

@Injectable()
export class SberpollRights implements AppRights<SberpollRole, SberpollCondition>, OnModuleInit {
  readonly extensionName = 'sberpoll';
  readonly table = sberpollRightsTable;
  readonly attachedRoles: readonly AttachedRole<'cashier' | 'accountant'>[] = [
    {
      key: 'cashier',
      permissions: [
        { title: t('sberpoll.roles.cashier.permissions.read'), access: 'read', rights: ['Sberpoll:read'] },
        { title: t('sberpoll.roles.cashier.permissions.sync'), access: 'write', rights: ['Sberpoll:sync'] },
        { title: t('sberpoll.roles.cashier.permissions.resolve'), access: 'write', rights: ['Sberpoll:resolve'] },
      ],
    },
    {
      key: 'accountant',
      permissions: [
        { title: t('sberpoll.roles.accountant.permissions.read'), access: 'read', rights: ['Sberpoll:read'] },
      ],
    },
  ];
  readonly conditionDenials: Record<SberpollCondition, string> = {
    configured: 'SBERPOLL_NOT_CONFIGURED',
  };

  constructor(
    @Inject(DESKTOP_GRANTS_REGISTRY_PORT)
    private readonly grantsRegistry: IDesktopGrantsRegistryPort,
    @Inject(ROLE_ASSIGNMENTS_PORT)
    private readonly roleAssignments: IRoleAssignmentsPort,
    @Inject(EXTENSION_REPOSITORY)
    private readonly extensionRepository: ExtensionDomainRepository,
    private readonly repository: SberpollRepository
  ) {}

  onModuleInit(): void {
    this.roleAssignments.attach(this.extensionName, this.attachedRoles);
    this.grantsRegistry.register(desktopGrantsOf(this));
  }

  async roles(caller: RightsCaller): Promise<SberpollRole[]> {
    const ext = await this.extensionRepository.findByName(this.extensionName);
    if (!ext?.enabled) return [];

    const member: SberpollRole[] = memberRolesOf(caller);
    if (caller.status !== MonoAccountStatus.Active) return member;
    const assigned = await this.roleAssignments.rolesOf(this.extensionName, caller.username);
    const roles = assigned.filter((role): role is 'cashier' | 'accountant' => role === 'cashier' || role === 'accountant');
    return [...member, ...roles];
  }

  async conditions(
    _caller: RightsCaller,
    _roles: SberpollRole[],
    wanted: SberpollCondition[]
  ): Promise<Set<SberpollCondition>> {
    const held = new Set<SberpollCondition>();
    if (!wanted.includes('configured')) return held;
    const creds = await this.repository.findCredentials(platformSettings().coopname);
    if (isSberpollCredentialsConfigured(creds)) {
      held.add('configured');
    }
    return held;
  }
}
