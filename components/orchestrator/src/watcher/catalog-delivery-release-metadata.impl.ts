/**
 * @fileoverview Реальный импл {@link ReleaseMetadataPort} — Story 10.5b.
 *
 * Откуда берётся install-spec: npm-манифест пакета в catalog-delivery pull-registry
 * (`GET /registry/:scope/:name`) содержит package.json каждой версии, а в
 * нём — секцию `coopenomics.backend` (image, subgraphPort, healthcheck;
 * Story 10.7a). Доступ к registry — по per-package JWT, который выдаётся
 * `POST /v1/package/:scope/:name/token` ТОЛЬКО при активной подписке
 * кооператива. Вход — tenant JWT кооператива, который оркестратору передаёт
 * ядро: ключ входа в каталог у оркестратора не хранится (487-34).
 *
 * Тот же JWT возвращается в spec'е как `pullJwt` — им же делается
 * docker login/pull. Так подписка кооператива остаётся единственным
 * источником доступа и к метаданным, и к артефактам.
 *
 * Если у версии нет `coopenomics.backend` — пакет frontend-only,
 * возвращаем `null` (desktop подхватит install.js своим поллингом).
 */
import { Logger } from '@nestjs/common';
import { parseFederationManifest } from '@coopenomics/intercoop';
import type { FrontendManifestVerifierPort } from '../frontend-cache/ports';
import { extensionContainerName } from '../orchestrator/install-orchestrator.service';
import type { ReleaseInstallSpec, ReleaseMetadataPort } from './ports';
import type { CatalogTenantToken } from './catalog-tenant-token';
import type { LatestVersionPort } from './catalog-delivery-event-stream.impl';

const REQUEST_TIMEOUT_MS = 10_000;

export interface CatalogDeliveryReleaseMetadataConfig {
  catalogDeliveryBaseUrl: string;
  coopname: string;
  /** Docker-сеть, в которой поднимаются расширения (для containerEnv/DNS). */
  extensionsNetwork?: string;
}

export interface NpmVersionManifest {
  coopenomics?: {
    backend?: {
      image?: string;
      subgraphPort?: number;
      healthcheck?: string;
      /** Своя база приложения: `{}` или `true` (487-42). */
      database?: unknown;
    };
    /** Порты ядра, которые приложение вызывает по сети. */
    ports?: string[];
    /** Действия цепи, которые ядро подписывает по просьбе приложения: `контракт::действие`. */
    chainActions?: string[];
    /** Шаги совета, документы, оферта и программа наследника в реестрах ядра (487-46). */
    coreRegistries?: unknown;
    /** Порты приложений, которые приложение даёт ядру и другим приложениям. */
    provides?: unknown;
    /** Порты других приложений, которыми приложение пользуется. */
    uses?: unknown;
    /** Публичные пути приложения (вебхуки, ленты): `/public/<путь>` контейнера. */
    publicPaths?: unknown;
    /** Декларация поддержки Федерации v4.0 (`app`, `dtoVersions`, `ports`, `hooks`). */
    federation?: unknown;
    frontend?: {
      tarball?: string;
      installSha256?: string;
    };
  };
}

interface NpmPackumentLike {
  'dist-tags'?: Record<string, string>;
  versions?: Record<string, NpmVersionManifest>;
}

/** Массив строк из манифеста; всё прочее — пусто. */
/**
 * Запрос своей базы в манифесте: объект (параметры базы, сейчас пустой) или
 * `true`. Прочие значения — `false`, `null`, строка — базы не дают.
 */
export function isDatabaseRequested(value: unknown): boolean {
  return value === true || (typeof value === 'object' && value !== null && !Array.isArray(value));
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/**
 * Спецификация установки по манифесту версии: адрес подграфа, имя контейнера,
 * окружение, заявка на порты ядра, база и порты приложений. Одна функция на
 * выпущенную версию и на режим разработки (`app-kit dev`): ядро и стол не
 * отличают приложение из исходников от выпущенного ни по имени службы, ни по
 * окружению.
 */
export function installSpecFromManifest(
  packageId: string,
  manifest: NpmVersionManifest,
  version: string,
  coopname: string,
): Omit<ReleaseInstallSpec, 'imageRef' | 'pullJwt'> {
  const backend = manifest.coopenomics?.backend ?? {};
  const port = backend.subgraphPort ?? 3001;
  const containerName = extensionContainerName(packageId);
  const healthPath = backend.healthcheck ?? '/_health';
  const federation = parseFederationManifest(manifest.coopenomics?.federation);
  const basePorts = strings(manifest.coopenomics?.ports);
  const mergedPorts = federation ? [...new Set([...basePorts, ...federation.ports])] : basePorts;
  const baseRegistries = registriesOf(manifest.coopenomics?.coreRegistries);
  const mergedRegistries = federation ? { ...(baseRegistries ?? {}), federation } : baseRegistries;
  return {
    version,
    url: `http://${containerName}:${port}/v1/graphql`,
    healthUrl: `http://${containerName}:${port}${healthPath.startsWith('/') ? healthPath : `/${healthPath}`}`,
    containerName,
    // Секрет ядра (JWT_SECRET) в контейнер не передаётся: с ним чужой код
    // выпускал бы токен любого пайщика. Пайщика приложение опознаёт через
    // порт ядра accessToken; токен приложения добавляет установка.
    containerEnv: {
      SUBGRAPH_PORT: String(port),
      COOPNAME: coopname,
      // Часовой пояс кооператива — тот же, что у ядра (TIMEZONE узла): дата
      // письма, срока и отчёта приложения совпадает с датой ядра.
      TIMEZONE: process.env.TIMEZONE || 'Europe/Moscow',
    },
    corePorts: {
      ports: mergedPorts,
      chainActions: strings(manifest.coopenomics?.chainActions),
      // Объявления наследника в реестрах ядра (487-46) и декларация федерации (99D-4): разбирает и проверяет ядро.
      registries: mergedRegistries,
    },
    // Своя база: поле — объект (будущие параметры базы) или true.
    database: isDatabaseRequested(backend.database),
    // Порты приложений (01.12.2026): имена вида `organization-lookup`;
    // чужие значения отбрасываются — имя идёт в адрес вызова.
    appPorts: {
      provides: portNames(manifest.coopenomics?.provides),
      uses: portNames(manifest.coopenomics?.uses),
      // Публичные адреса (02.12.2026, 487-42): вебхуки внешних служб и
      // ленты, которые зовут из интернета без входа пайщика.
      publicPaths: publicPaths(manifest.coopenomics?.publicPaths),
    },
  };
}

export class CatalogDeliveryReleaseMetadata
  implements ReleaseMetadataPort, FrontendManifestVerifierPort, LatestVersionPort
{
  private readonly logger = new Logger(CatalogDeliveryReleaseMetadata.name);

  constructor(
    private readonly cfg: CatalogDeliveryReleaseMetadataConfig,
    private readonly token: CatalogTenantToken,
  ) {}

  /** `dist-tags.latest` пакета для этого кооператива; `null` — выпуска нет. */
  async latestVersion(packageId: string): Promise<string | null> {
    const coords = splitPackageId(packageId);
    if (coords === null) return null;
    const packument = await this.fetchPackument(coords, await this.issuePackageJwt(coords));
    return packument['dist-tags']?.latest ?? null;
  }

  async fetchInstallSpec(opts: {
    packageId: string;
    version: string;
  }): Promise<ReleaseInstallSpec | null> {
    const coords = splitPackageId(opts.packageId);
    if (coords === null) {
      this.logger.warn(`packageId без @scope/name-формы: ${opts.packageId} → skip`);
      return null;
    }

    const jwt = await this.issuePackageJwt(coords);
    const packument = await this.fetchPackument(coords, jwt);

    const version =
      opts.version && opts.version !== 'active'
        ? opts.version
        : packument['dist-tags']?.latest;
    if (!version) {
      this.logger.warn(`${opts.packageId}: нет dist-tags.latest → skip`);
      return null;
    }
    const manifest = packument.versions?.[version];
    if (!manifest) {
      this.logger.warn(`${opts.packageId}@${version}: версии нет в registry → skip`);
      return null;
    }

    const backend = manifest.coopenomics?.backend;
    if (!backend?.image) {
      // frontend-only пакет: install.js подхватит desktop, контейнер не нужен.
      return null;
    }

    return {
      ...installSpecFromManifest(opts.packageId, manifest, version, this.cfg.coopname),
      imageRef: backend.image,
      pullJwt: jwt,
    };
  }

  /**
   * Декларированный sha256 install.js версии (E12-2,
   * {@link FrontendManifestVerifierPort}): `coopenomics.frontend.installSha256`
   * из npm-манифеста в catalog-delivery registry. `null` — пакет/версия не
   * декларирует sha (поле опционально). Транспортная ошибка — throw:
   * кэш фронт-частей обязан fail-closed.
   */
  async fetchInstallSha256(packageId: string, version: string): Promise<string | null> {
    const coords = splitPackageId(packageId);
    if (coords === null) return null;
    const jwt = await this.issuePackageJwt(coords);
    const packument = await this.fetchPackument(coords, jwt);
    return packument.versions?.[version]?.coopenomics?.frontend?.installSha256 ?? null;
  }

  private async issuePackageJwt(coords: { scope: string; name: string }): Promise<string> {
    const path = `/v1/package/@${coords.scope}/${coords.name}/token`;
    const body = (await this.request('POST', path, {
      Authorization: `Bearer ${this.token.require()}`,
    })) as { token?: string };
    if (typeof body.token !== 'string' || body.token.length === 0) {
      throw new Error(`catalog-delivery ${path}: пустой token`);
    }
    return body.token;
  }

  private async fetchPackument(
    coords: { scope: string; name: string },
    jwt: string,
  ): Promise<NpmPackumentLike> {
    const path = `/registry/@${coords.scope}/${coords.name}`;
    return (await this.request('GET', path, {
      Authorization: `Bearer ${jwt}`,
    })) as NpmPackumentLike;
  }

  private async request(
    method: string,
    path: string,
    headers: Record<string, string>,
  ): Promise<unknown> {
    const ctrl = new AbortController();
    // timing: timeout — запрос к каталогу не держит установку дольше 10 секунд
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const resp = await fetch(`${this.cfg.catalogDeliveryBaseUrl}${path}`, {
        method,
        headers,
        signal: ctrl.signal,
      });
      if (!resp.ok) {
        throw new CatalogDeliveryHttpError(method, path, resp.status);
      }
      return await resp.json();
    } finally {
      clearTimeout(timer);
    }
  }
}

/** `@scope/name` → {scope, name}; null для неподдерживаемых форм. */
export function splitPackageId(
  packageId: string,
): { scope: string; name: string } | null {
  const match = /^@([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})$/.exec(packageId);
  if (!match) return null;
  return { scope: match[1], name: match[2] };
}

/**
 * Отказ catalog-delivery с кодом ответа (487-42): 401/403/404 — у кооператива
 * нет доступа к пакету (подписка отменена или не оформлена), это не сбой.
 * Вызывающий различает такой отказ и падение каталога по `status`.
 */
export class CatalogDeliveryHttpError extends Error {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
  ) {
    super(`catalog-delivery ${method} ${path} → HTTP ${status}`);
    this.name = 'CatalogDeliveryHttpError';
  }

  /** Нет доступа к пакету: подписки нет либо пакета нет в каталоге. */
  get noAccess(): boolean {
    return this.status === 401 || this.status === 403 || this.status === 404;
  }
}

/** Имя порта приложения: латиница, цифры и дефис, с буквы. */
export const APP_PORT_NAME_RE = /^[a-z][a-z0-9-]{1,63}$/;

/**
 * Публичный путь приложения: сегменты из латиницы, цифр, точки, дефиса и
 * подчёркивания через `/`, без `..` и пустых сегментов. Путь идёт в адрес
 * запроса к контейнеру, поэтому выход за `/public/` исключён разбором.
 */
export const APP_PUBLIC_PATH_RE = /^(?!.*\.\.)[a-z0-9][a-z0-9._-]{0,63}(\/[a-z0-9][a-z0-9._-]{0,63}){0,3}$/;

/** Публичные пути из манифеста; не строки и неверные пути отбрасываются. */
function publicPaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && APP_PUBLIC_PATH_RE.test(v)))];
}

/** Имена портов приложений из манифеста; не строки и неверные имена отбрасываются. */
function portNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && APP_PORT_NAME_RE.test(v)))];
}

/** Объявления в реестрах ядра — объект манифеста как есть; прочее отбрасывается. */
function registriesOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
