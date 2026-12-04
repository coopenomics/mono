import {
  BadGatewayException,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Headers,
  HttpCode,
  Injectable,
  Logger,
  NotFoundException,
  Param,
  Post,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { DomainError } from '@coopenomics/extension-kit';
import type { IncomingMessage, Server } from 'node:http';
import { connect } from 'node:net';
import type { Duplex } from 'node:stream';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { APPS_DEV_VERSION, AppDevSessionService } from '../services/app-dev-session.service';
import { sameSecret } from './app-ports.controller';

const NAME_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Запрос `app-kit dev`: манифест, описатель фронта и исходники на машине узла. */
export interface AppDevStartBody {
  coopenomics?: unknown;
  descriptor?: unknown;
  backend?: unknown;
  frontend?: { sourceDir?: unknown; image?: unknown; user?: unknown; links?: unknown; config?: unknown } | null;
}

/**
 * Режим разработки приложений каталога (`app-kit dev`, решение владельца
 * 04.12.2026): разработчик на стенде разработки подключает приложение из
 * исходников, правка видна через секунды, без выпуска.
 *
 * Вход — межсервисный `server-secret`, как у остальных служебных адресов ядра:
 * nginx стенда `/v1/internal/` наружу не публикует, команда работает на машине
 * узла. Без `APPS_DEV_MODE=true` маршрут неотличим от несуществующего.
 *
 * Порядок важен для согласия председателя: подключение ядро открывает до
 * запроса к оркестратору (заявка контейнера из исходников проходит без
 * согласия), а закрывает до снятия — выпуск, который оркестратор вернёт
 * следующим опросом, снова проходит согласие.
 */
@Controller('v1/internal/apps-dev')
export class AppDevController {
  constructor(
    private readonly sessions: AppDevSessionService,
    private readonly catalog: AppsCatalogHttpService,
    private readonly config: ConfigService,
  ) {}

  private packageOf(secret: string | undefined, scope: string, name: string): { scope: string; name: string; packageId: string } {
    if (!this.sessions.enabled) throw new NotFoundException();
    if (!sameSecret(secret, this.config.get<string>('SERVER_SECRET'))) {
      throw DomainError.unauthorized('APPS_CATALOG_PROXY_APP_GRANT_SERVICE_ONLY');
    }
    const bare = scope.replace(/^@/, '');
    // i18n-ignore: отказ режима разработки для разработчика в терминале app-kit и журнале запуска узла, пайщику не показывается
    if (!NAME_REGEX.test(bare) || !NAME_REGEX.test(name)) throw new BadRequestException('неверное имя пакета');
    return { scope: bare, name, packageId: `@${bare}/${name}` };
  }

  /**
   * Подключить приложение из исходников. Ответ — путь рамки и исход запуска
   * бэкенда у оркестратора.
   *
   * @throws BadRequestException — описатель фронта не рамка.
   * @throws BadGatewayException — оркестратор отказал (текст отказа — разработчику).
   */
  @Post(':scope/:name')
  @HttpCode(200)
  async start(
    @Headers('server-secret') secret: string | undefined,
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Body() body: AppDevStartBody | undefined,
  ): Promise<{ version: string; frontend_base: string | null; backend: unknown }> {
    const pkg = this.packageOf(secret, scope, name);
    try {
      this.sessions.open(pkg.scope, pkg.name, { coopenomics: body?.coopenomics, descriptor: body?.descriptor, backend: Boolean(body?.backend) });
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : String(e));
    }
    const base = body?.frontend ? this.sessions.frontendBase(pkg.scope, pkg.name) : null;
    try {
      const backend = await this.catalog.startDevApp(pkg.packageId, {
        coopenomics: body?.coopenomics ?? {},
        ...(body?.backend ? { backend: body.backend } : {}),
        ...(body?.frontend && base ? { frontend: { ...body.frontend, base } } : {}),
      });
      return { version: APPS_DEV_VERSION, frontend_base: base, backend };
    } catch (e) {
      // Оркестратор не запустил исходники: стол остаётся на выпуске.
      this.sessions.close(pkg.packageId);
      await this.catalog.stopDevApp(pkg.packageId);
      throw new BadGatewayException(e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Бэкенд перезапущен после правки: дождаться готовности и пересобрать
   * схему шлюза. Новый манифест обновляет права и описатель фронта.
   */
  @Post(':scope/:name/reload')
  @HttpCode(200)
  async reload(
    @Headers('server-secret') secret: string | undefined,
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Body() body: Pick<AppDevStartBody, 'coopenomics' | 'descriptor'> | undefined,
  ): Promise<{ backend: unknown }> {
    const pkg = this.packageOf(secret, scope, name);
    const session = this.sessions.get(pkg.packageId);
    // i18n-ignore: отказ режима разработки для разработчика в терминале app-kit и журнале запуска узла, пайщику не показывается
    if (session === null) throw new NotFoundException('приложение не подключено из исходников');
    if (body?.coopenomics !== undefined) {
      try {
        this.sessions.open(pkg.scope, pkg.name, { coopenomics: body.coopenomics, descriptor: body.descriptor });
      } catch (e) {
        throw new BadRequestException(e instanceof Error ? e.message : String(e));
      }
    }
    // Только фронт: описатель обновлён, оркестратору перезапускать нечего.
    if (!session.backend) return { backend: null };
    try {
      return { backend: await this.catalog.reloadDevApp(pkg.packageId) };
    } catch (e) {
      throw new BadGatewayException(e instanceof Error ? e.message : String(e));
    }
  }

  /** Выключить режим разработки: стол возвращается к выпущенной версии. */
  @Delete(':scope/:name')
  @HttpCode(200)
  async stop(
    @Headers('server-secret') secret: string | undefined,
    @Param('scope') scope: string,
    @Param('name') name: string,
  ): Promise<{ stopped: boolean }> {
    const pkg = this.packageOf(secret, scope, name);
    const stopped = this.sessions.close(pkg.packageId);
    await this.catalog.stopDevApp(pkg.packageId);
    return { stopped };
  }
}

/** Путь рамки версии `dev` (за ядром — после пути nginx стенда): пакет, файл, параметры. */
const DEV_FRAME_PATH = /^(?:\/[^/?]+)*?\/v1\/apps-frontend\/([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})\/dev\/([^?]*)(\?.*)?$/;

/** Разбор адреса вебсокета рамки; `null` — адрес не рамки режима разработки. */
export function parseDevFrameUrl(url: string): { scope: string; name: string; rest: string; query: string } | null {
  const match = DEV_FRAME_PATH.exec(url);
  if (!match) return null;
  if (match[3].split('/').some((part) => part === '..')) return null;
  return { scope: match[1], name: match[2], rest: match[3], query: match[4] ?? '' };
}

/** Начало запроса смены протокола к оркестратору: путь фронта режима разработки и секрет узла. */
export function orchestratorUpgradeHead(
  target: { scope: string; name: string; rest: string; query: string },
  orchestratorHost: string,
  headers: IncomingMessage['headers'],
  serverSecret: string | undefined,
): string {
  const lines = [`GET /v1/internal/extensions/dev/${target.scope}/${target.name}/frontend/${target.rest}${target.query} HTTP/1.1`, `host: ${orchestratorHost}`];
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || key === 'host' || key === 'server-secret') continue;
    lines.push(`${key}: ${Array.isArray(value) ? value.join(', ') : value}`);
  }
  if (serverSecret) lines.push(`server-secret: ${serverSecret}`);
  return `${lines.join('\r\n')}\r\n\r\n`;
}

/**
 * Вебсокет горячей замены модулей Vite для рамки приложения из исходников.
 * Ядро в сеть приложений не входит: соединение идёт оркестратору, тот
 * передаёт его dev-серверу. Без флага режима обработчика нет.
 */
@Injectable()
export class AppDevUpgradeProxy implements OnApplicationBootstrap {
  private readonly logger = new Logger(AppDevUpgradeProxy.name);

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly sessions: AppDevSessionService,
    private readonly catalog: AppsCatalogHttpService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.sessions.enabled) return;
    const server = this.adapterHost.httpAdapter?.getHttpServer() as Server | undefined;
    server?.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => this.handle(req, socket, head));
  }

  /** @internal открыт для юнит-тестов. */
  handle(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const target = parseDevFrameUrl(req.url ?? '');
    // Чужие адреса смены протокола (подписки GraphQL) обслуживают другие слушатели.
    if (target === null) return;
    const endpoint = this.catalog.orchestratorEndpoint();
    if (!this.sessions.isActive(`@${target.scope}/${target.name}`) || endpoint === null) {
      socket.destroy();
      return;
    }
    const port = Number(endpoint.url.port || (endpoint.url.protocol === 'https:' ? 443 : 80));
    const upstream = connect(port, endpoint.url.hostname, () => {
      upstream.write(orchestratorUpgradeHead(target, endpoint.url.host, req.headers, endpoint.serverSecret));
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    const close = () => {
      upstream.destroy();
      socket.destroy();
    };
    upstream.on('error', (e) => {
      this.logger.warn(`вебсокет фронта @${target.scope}/${target.name}: ${e.message}`);
      close();
    });
    socket.on('error', close);
    upstream.on('close', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
  }
}
