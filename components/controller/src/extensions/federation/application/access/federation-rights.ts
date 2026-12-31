import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
  EXTENSION_REPOSITORY,
  desktopGrantsOf,
  memberRolesOf,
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
import { FEDERATION_EXTENSION_NAME } from '../../federation.declarations';
import { t } from '../../i18n';

/** Имя рабочего стола встроенного приложения «Федерация». */
export const FEDERATION_DESKTOP_NAME = FEDERATION_EXTENSION_NAME;

/**
 * Роли приложения «Федерация»:
 * - `participant` — принятый пайщик (просмотр сводки федерации);
 * - `council` — член совета (просмотр графа, связей, статусов и сверок);
 * - `accountant` — бухгалтер (просмотр связей, ведение сверок, Актов сверки и погашений);
 * - `chairman` — председатель совета (полное управление федерацией, связями и сверками).
 */
export type FederationRole = MemberRole | 'accountant';

const ACCOUNTANT_RIGHTS: Record<string, string[]> = {
  Federation: ['read:summary', 'read', 'clearing:read', 'clearing:manage'],
};

/**
 * Матрица прав приложения «Федерация» (`APP_RIGHTS`):
 * по ней работают серверный `RightsGuard` (`@RequireRight('Federation', ...)`)
 * и права страниц рабочего стола (`desktopGrantsOf`).
 */
export const federationRightsTable: RightsTable<FederationRole, never> = {
  participant: [{ when: [], rights: { Federation: ['read:summary'] } }],
  council: [{ when: [], rights: { Federation: ['read:summary', 'read', 'clearing:read'] } }],
  accountant: [{ when: [], rights: ACCOUNTANT_RIGHTS }],
  chairman: [
    {
      when: [],
      rights: {
        Federation: ['read:summary', 'read', 'manage', 'clearing:read', 'clearing:manage'],
      },
    },
  ],
};

/** Полномочия приложения «Федерация» для общей назначаемой роли бухгалтера. */
export const federationAttachedRoles: readonly AttachedRole<'accountant'>[] = [
  {
    key: 'accountant',
    permissions: [
      {
        title: t('federation.roles.accountant.permissions.summary'),
        access: 'read',
        rights: ['Federation:read:summary'],
      },
      {
        title: t('federation.roles.accountant.permissions.links'),
        access: 'read',
        rights: ['Federation:read'],
      },
      {
        title: t('federation.roles.accountant.permissions.clearingRead'),
        access: 'read',
        rights: ['Federation:clearing:read'],
      },
      {
        title: t('federation.roles.accountant.permissions.clearingManage'),
        access: 'write',
        rights: ['Federation:clearing:manage'],
      },
    ],
  },
];

@Injectable()
export class FederationRights implements AppRights<FederationRole, never>, OnModuleInit {
  readonly extensionName = FEDERATION_DESKTOP_NAME;
  readonly table = federationRightsTable;
  readonly attachedRoles = federationAttachedRoles;

  constructor(
    @Inject(DESKTOP_GRANTS_REGISTRY_PORT)
    private readonly grantsRegistry: IDesktopGrantsRegistryPort,
    @Inject(ROLE_ASSIGNMENTS_PORT)
    private readonly roleAssignments: IRoleAssignmentsPort,
    @Inject(EXTENSION_REPOSITORY)
    private readonly extensionRepository: ExtensionDomainRepository,
  ) {}

  onModuleInit(): void {
    this.roleAssignments.attach(FEDERATION_DESKTOP_NAME, this.attachedRoles);
    this.grantsRegistry.register(desktopGrantsOf(this));
  }

  /**
   * Возвращает роли пайщика в приложении «Федерация».
   * Пока председатель не установил и не включил приложение в каталоге «Приложения»,
   * права не выдаются (FR1).
   */
  async roles(caller: RightsCaller): Promise<FederationRole[]> {
    const ext = await this.extensionRepository.findByName(FEDERATION_EXTENSION_NAME);
    if (!ext?.enabled) return [];

    const base: FederationRole[] = memberRolesOf(caller);
    if (caller.status !== MonoAccountStatus.Active) return base;

    const assigned = await this.roleAssignments.rolesOf(FEDERATION_DESKTOP_NAME, caller.username);
    const accountantRoles = assigned.filter((role): role is 'accountant' => role === 'accountant');
    return [...base, ...accountantRoles];
  }
}
