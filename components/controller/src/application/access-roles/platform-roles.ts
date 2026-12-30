import { t } from '~/i18n';

/** Ключи общих ролей платформы: их назначает председатель, приложения к ним привязывают права. */
export type PlatformRoleKey = 'cashier' | 'accountant' | 'auditor';

export interface PlatformRoleDefinition {
  key: PlatformRoleKey;
  title: string;
  description: string;
}

/** Служебная область назначения общей роли: в базе хранится пустой областью приложения. */
export const PLATFORM_ROLE_SCOPE = 'platform';

/**
 * Справочник общих ролей кооператива (решение владельца 30.12.2026).
 *
 * Роль принадлежит платформе, а не приложению: приложения добавляют к ней
 * свои полномочия и при выключении забирают их, сама роль остаётся.
 */
export const PLATFORM_ROLES: readonly PlatformRoleDefinition[] = [
  {
    key: 'cashier',
    title: t('accessRoles.roles.cashier.title'),
    description: t('accessRoles.roles.cashier.description'),
  },
  {
    key: 'accountant',
    title: t('accessRoles.roles.accountant.title'),
    description: t('accessRoles.roles.accountant.description'),
  },
  {
    key: 'auditor',
    title: t('accessRoles.roles.auditor.title'),
    description: t('accessRoles.roles.auditor.description'),
  },
];

export const PLATFORM_ROLE_KEYS: ReadonlySet<string> = new Set(PLATFORM_ROLES.map((role) => role.key));

export function platformRole(key: string): PlatformRoleDefinition | undefined {
  return PLATFORM_ROLES.find((role) => role.key === key);
}
