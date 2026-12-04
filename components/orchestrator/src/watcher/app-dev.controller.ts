/**
 * @fileoverview Режим разработки приложений каталога (`app-kit dev`).
 *
 * Выпуск приложения — сборка образа с тестами, модерация, установка — занимает
 * минуты на каждую правку. На стенде разработки (`APPS_DEV_MODE=true`) ядро
 * поручает оркестратору запустить бэкенд приложения из исходников разработчика:
 * тот же контейнер `ext-<кооператив>-<имя>`, та же сеть и то же окружение, но
 * исходники примонтированы и процесс сам перезапускается при сохранении файла.
 * Выключение режима снимает контейнер, опрос каталога устанавливает выпущенную версию.
 *
 * Без флага маршруты отвечают 404: на узле тестовой и основной сети режима
 * нет вовсе, а оркестратор с флагом там не стартует (config/app-config.ts).
 */
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { isAbsolute, normalize } from 'node:path';
import {
  DEV_FRONTEND_PORT,
  DEV_VERSION,
  InstallOrchestratorService,
  type AppDevFrontend,
  type AppDevLink,
  type AppDevSource,
  type InstallOutcome,
} from '../orchestrator/install-orchestrator.service';
import { devServerHeaders, fetchDevFile, parseDevFrontendUrl, pipeUpgrade, sameSecret, upgradeRequestHead } from './dev-frontend-proxy';
import { SupergraphRefreshService } from '../gateway/supergraph-refresh.service';
import { appsDevModeRequested, loadAppConfig } from '../config/app-config';
import { installSpecFromManifest, splitPackageId, type NpmVersionManifest } from './catalog-delivery-release-metadata.impl';
import { APPS_CONTRACT_EVENT_STREAM, type AppsContractEventStreamPort } from './ports';


/** Первая сборка и подъём из исходников дольше подъёма готового образа. */
const DEV_HEALTH_TIMEOUT_MS = 240_000;

/** Образ: `node:22-slim`, `registry.host/scope/name:tag`, с дайджестом. */
const IMAGE_RE = /^[a-z0-9][a-z0-9._/:@-]{0,200}$/;
/** Пользователь процесса: `uid` либо `uid:gid`. */
const USER_RE = /^\d{1,10}(:\d{1,10})?$/;

export interface DevStartBody {
  coopenomics?: unknown;
  backend?: { sourceDir?: unknown; command?: unknown; image?: unknown; user?: unknown };
  frontend?: { sourceDir?: unknown; image?: unknown; user?: unknown; base?: unknown; links?: unknown; config?: unknown };
}

/** Путь рамки фронта: `<путь ядра>/v1/apps-frontend/<scope>/<name>/dev/`. */
const FRONTEND_BASE_RE = /^(\/[a-z0-9._-]+)*\/v1\/apps-frontend\/[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9-]{0,63}\/dev\/$/;

/**
 * Папка машины узла: абсолютный путь без `..` и запятых (запятая разделяет
 * поля `--mount`); при заданном `APPS_DEV_SOURCE_ROOT` — только внутри неё.
 */
function sourceDirOf(value: unknown, part: string, env: NodeJS.ProcessEnv): string {
  const sourceDir = typeof value === 'string' ? normalize(value).replace(/\/+$/, '') : '';
  if (!isAbsolute(sourceDir) || sourceDir.includes('..') || sourceDir.includes(',') || sourceDir === '') {
    throw new Error(`папка исходников ${part} — абсолютный путь машины узла без «..» и запятых`);
  }
  const root = (env.APPS_DEV_SOURCE_ROOT ?? '').replace(/\/+$/, '');
  if (root.length > 0 && sourceDir !== root && !sourceDir.startsWith(`${root}/`)) {
    throw new Error(`папка исходников вне ${root} (APPS_DEV_SOURCE_ROOT)`);
  }
  return sourceDir;
}

/** Образ и пользователь процесса контейнера режима разработки. */
function imageAndUser(value: { image?: unknown; user?: unknown } | undefined, part: string): { image: string; user?: string } {
  const image = typeof value?.image === 'string' ? value.image : '';
  if (!IMAGE_RE.test(image)) throw new Error(`образ ${part} не задан либо записан неверно`);
  const user = typeof value?.user === 'string' && value.user.length > 0 ? value.user : undefined;
  if (user !== undefined && !USER_RE.test(user)) throw new Error('пользователь процесса — uid или uid:gid');
  return { image, user };
}

/**
 * Разбор запроса на запуск бэкенда из исходников.
 *
 * @throws Error — запрос неполный либо папка вне разрешённой.
 */
export function parseDevSource(body: DevStartBody | undefined, env: NodeJS.ProcessEnv = process.env): AppDevSource {
  const backend = body?.backend;
  const sourceDir = sourceDirOf(backend?.sourceDir, 'бэкенда', env);
  const command = Array.isArray(backend?.command) ? backend.command.filter((part): part is string => typeof part === 'string') : [];
  if (command.length === 0 || command.length !== (backend?.command as unknown[]).length) {
    throw new Error('команда запуска бэкенда — непустой список строк');
  }
  return { sourceDir, command, ...imageAndUser(backend, 'бэкенда') };
}

/**
 * Разбор запроса на запуск dev-сервера фронта.
 *
 * @throws Error — запрос неполный, папка вне разрешённой либо путь рамки чужого пакета.
 */
export function parseDevFrontend(packageId: string, body: DevStartBody | undefined, env: NodeJS.ProcessEnv = process.env): AppDevFrontend {
  const frontend = body?.frontend;
  const sourceDir = sourceDirOf(frontend?.sourceDir, 'фронта', env);
  const base = typeof frontend?.base === 'string' ? frontend.base : '';
  if (!FRONTEND_BASE_RE.test(base) || !base.endsWith(`/v1/apps-frontend/${packageId.slice(1)}/dev/`)) {
    throw new Error('путь рамки фронта — <путь ядра>/v1/apps-frontend/<scope>/<name>/dev/ этого пакета');
  }
  const links = devLinksOf(frontend?.links, sourceDir, env);
  const config = devConfigOf(frontend?.config);
  if (links.length > 0 && !config) throw new Error('связка исходников пакетов без конфига Vite режима связки');
  return { sourceDir, base, ...imageAndUser(frontend, 'фронта'), ...(links.length > 0 ? { links, config } : {}) };
}

/** Предел связок исходников пакетов mono в одном запросе. */
const DEV_LINKS_MAX = 8;
/** Конфиг Vite режима связки пишет `app-kit dev` в node_modules фронта. */
const DEV_CONFIG_RE = /^node_modules\/\.app-kit\/[a-z0-9.-]+\.mjs$/;

/**
 * Связки исходников пакетов mono (`app-kit dev --link`): папка исходников —
 * по тем же правилам, что папка приложения; место связки — папка `src`
 * пакета внутри node_modules этого фронта, иначе отказ.
 */
function devLinksOf(value: unknown, sourceDir: string, env: NodeJS.ProcessEnv): AppDevLink[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > DEV_LINKS_MAX) throw new Error(`связки исходников — список до ${DEV_LINKS_MAX} записей`);
  return value.map((item: { source?: unknown; target?: unknown } | null) => {
    const source = sourceDirOf(item?.source, 'пакета mono', env);
    const target = typeof item?.target === 'string' ? normalize(item.target).replace(/\/+$/, '') : '';
    if (!target.startsWith(`${sourceDir}/node_modules/`) || !target.endsWith('/src') || target.includes('..') || target.includes(',')) {
      throw new Error('место связки — папка src пакета в node_modules этого фронта');
    }
    return { source, target };
  });
}

function devConfigOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !DEV_CONFIG_RE.test(value)) throw new Error('конфиг Vite режима связки — node_modules/.app-kit/<имя>.mjs');
  return value;
}

@Controller('v1/internal/extensions/dev')
export class AppDevController {
  constructor(
    private readonly orchestrator: InstallOrchestratorService,
    private readonly refresh: SupergraphRefreshService,
    @Inject(APPS_CONTRACT_EVENT_STREAM) private readonly stream: AppsContractEventStreamPort,
  ) {}

  /** Без флага узла режима нет: маршрут неотличим от несуществующего. */
  private packageOf(scope: string, name: string): string {
    if (!appsDevModeRequested()) throw new NotFoundException();
    const packageId = `@${scope.replace(/^@/, '')}/${name}`;
    if (splitPackageId(packageId) === null) throw new BadRequestException('неверное имя пакета');
    return packageId;
  }

  /** Запустить бэкенд приложения из исходников: манифест — из папки разработчика. */
  @Post(':scope/:name')
  @HttpCode(200)
  async start(@Param('scope') scope: string, @Param('name') name: string, @Body() body: DevStartBody): Promise<InstallOutcome> {
    const packageId = this.packageOf(scope, name);
    let dev: AppDevSource | undefined;
    let frontend: AppDevFrontend | undefined;
    try {
      dev = body?.backend ? parseDevSource(body) : undefined;
      frontend = body?.frontend ? parseDevFrontend(packageId, body) : undefined;
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : String(e));
    }
    if (!dev && !frontend) throw new BadRequestException('в запросе нет ни бэкенда, ни фронта');
    if (frontend) await this.orchestrator.startDevFrontend(packageId, frontend);
    // Приложение без бэкенда: контейнера подграфа нет, режим — только фронт.
    if (!dev) return { status: 'applied', packageId, healthAfterMs: 0, containerReplaced: false };
    const coopenomics = body?.coopenomics && typeof body.coopenomics === 'object' ? body.coopenomics : {};
    const manifest = { coopenomics } as NpmVersionManifest;
    const cfg = loadAppConfig();
    const outcome = await this.orchestrator.install({
      ...installSpecFromManifest(packageId, manifest, DEV_VERSION, cfg.coopname),
      packageId,
      version: DEV_VERSION,
      containerNetwork: process.env.EXTENSIONS_DOCKER_NETWORK,
      coopname: cfg.coopname,
      healthcheckTimeoutMs: DEV_HEALTH_TIMEOUT_MS,
      dev,
    });
    if (outcome.status === 'applied') await this.refresh.trigger(true);
    return outcome;
  }

  /**
   * Файл фронта с dev-сервера Vite: ядро в сеть приложений не входит и
   * получает файлы через оркестратор. Заголовки ответа задаёт ядро.
   */
  @Get(':scope/:name/frontend/*')
  async frontendFile(
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Req() req: IncomingMessage,
    @Res() res: { setHeader(name: string, value: string): void; status(code: number): { type(t: string): { send(b: Buffer): void } } },
  ): Promise<void> {
    const packageId = this.packageOf(scope, name);
    const parsed = parseDevFrontendUrl(req.url ?? '');
    const front = this.orchestrator.devFrontend(packageId);
    if (parsed === null || parsed.packageId !== packageId || front === null) throw new NotFoundException();
    const ifNoneMatch = req.headers['if-none-match'];
    const file = await fetchDevFile(front.origin, `${front.base}${parsed.rest}${parsed.query}`, {
      accept: typeof req.headers.accept === 'string' ? req.headers.accept : '*/*',
      host: `localhost:${DEV_FRONTEND_PORT}`,
      // Сверка браузера с dev-сервером: неизменённый модуль — 304 без тела.
      ...(typeof ifNoneMatch === 'string' && ifNoneMatch.length > 0 ? { 'if-none-match': ifNoneMatch } : {}),
    });
    if (file.cacheControl) res.setHeader('Cache-Control', file.cacheControl);
    if (file.etag) res.setHeader('ETag', file.etag);
    res.status(file.status).type(file.contentType).send(file.body);
  }

  /** Процесс бэкенда перезапустился: дождаться здоровья и пересобрать схему шлюза. */
  @Post(':scope/:name/reload')
  @HttpCode(200)
  async reload(@Param('scope') scope: string, @Param('name') name: string): Promise<InstallOutcome> {
    const outcome = await this.orchestrator.devReload(this.packageOf(scope, name));
    if (outcome.status === 'applied') await this.refresh.trigger(true);
    return outcome;
  }

  /** Выключить режим: контейнер из исходников снимается, опрос каталога устанавливает выпуск. */
  @Delete(':scope/:name')
  @HttpCode(200)
  async stop(@Param('scope') scope: string, @Param('name') name: string): Promise<{ ok: true; stopped: boolean }> {
    const packageId = this.packageOf(scope, name);
    const stopped = await this.orchestrator.devStop(packageId);
    if (stopped) {
      this.stream.forget?.(packageId);
      await this.refresh.trigger();
    }
    return { ok: true, stopped };
  }
}

/**
 * Вебсокет горячей замены модулей: ядро передаёт его на маршрут фронта
 * режима разработки, оркестратор — dev-серверу Vite. Служебный секрет узла
 * проверяется здесь: промежуточный слой Nest смену протокола не видит.
 */
@Injectable()
export class AppDevUpgradeProxy implements OnApplicationBootstrap {
  private readonly logger = new Logger(AppDevUpgradeProxy.name);

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly orchestrator: InstallOrchestratorService,
  ) {}

  onApplicationBootstrap(): void {
    if (!appsDevModeRequested()) return;
    const server = this.adapterHost.httpAdapter?.getHttpServer() as Server | undefined;
    server?.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => this.handle(req, socket, head));
  }

  /** @internal открыт для юнит-тестов. */
  handle(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const parsed = parseDevFrontendUrl(req.url ?? '');
    // Чужие адреса смены протокола не трогаем: их обслуживают другие слушатели.
    if (parsed === null) return;
    const secret = process.env.SERVER_SECRET ?? '';
    const front = this.orchestrator.devFrontend(parsed.packageId);
    if ((secret.length > 0 && !sameSecret(req.headers['server-secret'], secret)) || front === null) {
      socket.destroy();
      return;
    }
    const target = new URL(front.origin);
    const path = `${front.base}${parsed.rest}${parsed.query}`;
    this.logger.debug(`вебсокет фронта ${parsed.packageId} → ${target.host}${path}`);
    pipeUpgrade(socket, head, { host: target.hostname, port: Number(target.port) }, upgradeRequestHead(path, devServerHeaders(req.headers, DEV_FRONTEND_PORT)));
  }
}
