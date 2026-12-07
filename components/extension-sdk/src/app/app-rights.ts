import {
  createParamDecorator,
  Inject,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { GqlExecutionContext } from '@nestjs/graphql';
import type { ExtensionIdentity } from '../auth/extension-access.guard';
import { AppError } from './app-error';

/**
 * Права операций приложения — та же схема, что таблица прав каркаса ядра
 * (C28-87), в объёме, который нужен приложениям каталога: роль пайщика →
 * ресурс → действия. Приложение объявляет таблицу и код отказа один раз
 * (`AppPlatformModule.forRoot({ rights })`), операция называет право
 * `@RequireRight` и стоит под `RightsGuard`.
 */

/** Пайщик запроса — так его отдаёт ядро при опознании (`ExtensionAccessGuard`). */
export type IMonoAccount = ExtensionIdentity;

/** Роль пайщика в приложении: принятый пайщик, член совета, председатель. */
export type MemberRole = 'participant' | 'council' | 'chairman';

/** Таблица прав: роль → ресурс → действия. Роли без прав можно не писать. */
export type RightsTable = Partial<Record<MemberRole, Record<string, string[]>>>;

/** Описание прав приложения: таблица и код отказа из словаря приложения. */
export interface AppRightsConfig {
  table: RightsTable;
  /** Код отказа при нехватке прав, например `CARDCOOP_INSUFFICIENT_RIGHTS`. */
  deniedCode: string;
}

/** Токен описания прав приложения. */
export const APP_RIGHTS = Symbol.for('ExtensionSdk.AppRights');

/**
 * Источник «своего» объекта: операция действует только над вызывающим —
 * охват `:own` подтверждён самой операцией.
 */
export const SELF = { self: true } as const;

/** Источник «своего» объекта — путь к имени владельца в аргументах (`data.username`). */
export interface OwnerSource {
  owner: string;
}

export interface RightRequirement {
  resource: string;
  actions: string[];
  self?: boolean;
  owner?: string;
}

const REQUIRE_RIGHT = 'extension-sdk:require-right';
/**
 * Ключ метаданных декоратора `RequireRight` из `@coopenomics/extension-kit`.
 * Пакеты друг от друга не зависят, поэтому ключ записан строкой.
 */
const KIT_RIGHT_METADATA_KEY = 'required_right';

/**
 * Право операции. Охват «своё» (`:own`) подтверждает источник объекта:
 * `SELF` — операция берёт пайщика только у вызывающего; `{ owner: 'data.username' }`
 * — имя в аргументах обязано совпасть с вызывающим. Источник не назван —
 * «своё» не подтверждается.
 */
export function RequireRight(resource: string, action: string | string[], source?: typeof SELF | OwnerSource) {
  const requirement: RightRequirement = {
    resource,
    actions: Array.isArray(action) ? action : [action],
    self: source !== undefined && 'self' in source,
    owner: source !== undefined && 'owner' in source ? source.owner : undefined,
  };
  return SetMetadata(REQUIRE_RIGHT, requirement);
}

/**
 * Роли пайщика — как `memberRolesOf` каркаса ядра: `participant` — принятый
 * пайщик (кандидат и вышедший прав пайщика не имеют), роли совета — по роли
 * узла в любом статусе.
 */
export function memberRolesOf(identity: Pick<IMonoAccount, 'role' | 'status'>): MemberRole[] {
  const roles: MemberRole[] = identity.status === 'active' ? ['participant'] : [];
  const core = String(identity.role ?? '').toLowerCase();
  if (core === 'chairman') roles.push('council', 'chairman');
  if (core === 'member') roles.push('council');
  return roles;
}

function valueAt(args: Record<string, unknown>, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), args);
}

/**
 * Даёт ли таблица пайщику операцию. Действие без охвата и охват «все»
 * (`:all`) проходят сразу; охват «своё» (`:own`) — когда источник объекта
 * подтверждает самого пайщика.
 */
export function hasRight(
  table: RightsTable,
  identity: Pick<IMonoAccount, 'username' | 'role' | 'status'>,
  requirement: RightRequirement,
  args: Record<string, unknown> = {},
): boolean {
  const granted = new Set(memberRolesOf(identity).flatMap((role) => table[role]?.[requirement.resource] ?? []));
  return requirement.actions.some((action) => {
    if (!granted.has(action)) return false;
    if (!action.endsWith(':own')) return true;
    if (requirement.self) return true;
    return Boolean(requirement.owner) && valueAt(args, requirement.owner as string) === identity.username;
  });
}

function identityOf(context: ExecutionContext): IMonoAccount | undefined {
  const req = context.getType<string>() === 'graphql' ? GqlExecutionContext.create(context).getContext().req : context.switchToHttp().getRequest();
  return req?.user as IMonoAccount | undefined;
}

/** Пайщик запроса, опознанный ядром. */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): IMonoAccount | undefined =>
  identityOf(context),
);

/**
 * Гард прав операции. Стоит после `ExtensionAccessGuard`: пайщика опознало
 * ядро. `@RequireRight` на методе действует для операции, на классе — для
 * всех операций класса без своего требования. Операция без требования проходит.
 */
@Injectable()
export class RightsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(APP_RIGHTS) private readonly rights: AppRightsConfig,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const requirement = this.reflector.getAllAndOverride<RightRequirement | undefined>(REQUIRE_RIGHT, [context.getHandler(), context.getClass()]);
    if (!requirement) {
      // Декоратор права каркаса ядра под этим гардом не читается: без отказа
      // операция открылась бы всем (находка Б5 аудита каталога, 07.12.2026).
      if (this.reflector.getAllAndOverride(KIT_RIGHT_METADATA_KEY, [context.getHandler(), context.getClass()]) !== undefined) {
        throw AppError.forbidden(this.rights.deniedCode);
      }
      return true;
    }
    const user = identityOf(context);
    const args = context.getType<string>() === 'graphql' ? GqlExecutionContext.create(context).getArgs<Record<string, unknown>>() : {};
    if (!user || !hasRight(this.rights.table, user, requirement, args)) throw AppError.forbidden(this.rights.deniedCode);
    return true;
  }
}
