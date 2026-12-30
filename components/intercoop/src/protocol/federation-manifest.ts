/**
 * Декларация поддержки федерации в манифесте контейнерного приложения
 * (`package.json -> coopenomics.federation`, FR37).
 *
 * Единый разбор и валидация для оркестратора, `apps-catalog-proxy`
 * (`AppRegistriesService`, `AppPortGrantsController`) и `@coopenomics/extension-sdk`.
 */

import {
  FEDERATION_CLEARING_REMOTE_PORT,
  FEDERATION_ROUTE_REMOTE_PORT,
  FEDERATION_SYNC_REMOTE_PORT,
} from '../ports';
import { INTERCOOP_HOOKS_METHODS } from '../hooks/intercoop-hooks.contract';

/** Имя прикладного приложения федерации — `eosio::name` (1..12 символов). */
export const FEDERATION_APP_NAME_RE = /^[a-z][a-z1-5.]{0,11}$/;

/** Версия DTO приложения (semver или major.minor, например `"1.0"` или `"1.0.0"`). */
export const FEDERATION_DTO_VERSION_RE = /^\d+\.\d+(?:\.\d+)?$/;

/** Все допустимые имена исходящих федеративных портов ядра. */
export const FEDERATION_REMOTE_PORT_NAMES: ReadonlySet<string> = new Set([
  FEDERATION_SYNC_REMOTE_PORT,
  FEDERATION_ROUTE_REMOTE_PORT,
  FEDERATION_CLEARING_REMOTE_PORT,
]);

/** Все допустимые имена входящих хуков приложения `intercoop-hooks`. */
export const FEDERATION_HOOK_NAMES: ReadonlySet<string> = new Set(INTERCOOP_HOOKS_METHODS);

/** Декларация секции `package.json -> coopenomics.federation`. */
export interface AppFederationManifestDeclaration {
  /** Имя федеративного приложения (`eosio::name`), связываемое с `packageId`. */
  app: string;
  /** Поддерживаемые версии DTO приложения. */
  dtoVersions: string[];
  /** Требуемые исходящие порты федерации (`federation.sync`, `federation.route`, `federation.clearing`). */
  ports: string[];
  /** Реализуемые приложением хуки (`onSync`, `onRoute`, `onClearingEvent`). */
  hooks: string[];
}

/**
 * Разбирает и нормализует секцию `coopenomics.federation`.
 *
 * Возвращает `null`, если секция отсутствует, не является объектом или
 * содержит недопустимое имя `app` / пустой список `dtoVersions`.
 * Неизвестные порты и хуки отбрасываются, списки дедуплицируются и сортируются.
 */
export function parseFederationManifest(raw: unknown): AppFederationManifestDeclaration | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.app !== 'string' || !FEDERATION_APP_NAME_RE.test(v.app)) return null;

  const rawVersions = Array.isArray(v.dtoVersions) ? v.dtoVersions : [];
  const dtoVersions = [
    ...new Set(rawVersions.filter((item): item is string => typeof item === 'string' && FEDERATION_DTO_VERSION_RE.test(item))),
  ].sort();
  if (dtoVersions.length === 0) return null;

  const rawPorts = Array.isArray(v.ports) ? v.ports : [];
  const ports = [
    ...new Set(rawPorts.filter((item): item is string => typeof item === 'string' && FEDERATION_REMOTE_PORT_NAMES.has(item))),
  ].sort();

  const rawHooks = Array.isArray(v.hooks) ? v.hooks : [];
  const hooks = [
    ...new Set(rawHooks.filter((item): item is string => typeof item === 'string' && FEDERATION_HOOK_NAMES.has(item))),
  ].sort();

  return {
    app: v.app,
    dtoVersions,
    ports,
    hooks,
  };
}
