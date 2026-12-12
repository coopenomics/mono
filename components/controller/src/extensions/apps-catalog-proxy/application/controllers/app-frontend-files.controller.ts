import { Controller, Get, HttpException, HttpStatus, Param, Req, Res, StreamableFile } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { AppFrameCapabilitiesService, framePolicy } from '../services/app-frame-capabilities.service';
import { APPS_DEV_VERSION, AppDevSessionService } from '../services/app-dev-session.service';

const NAME_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VERSION_REGEX = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;


/**
 * Файлы сборки фронта приложения каталога для изолированной рамки стола
 * (487-39, решение владельца 30.11.2026: фронт по адресу версии).
 *
 * Рамка открывается по адресу `…/v1/apps-frontend/<scope>/<name>/<версия>/index.html`
 * с `sandbox="allow-scripts"` без `allow-same-origin`: происхождение рамки
 * непрозрачное, памяти стола, ключа и токена пайщика у неё нет. Браузер
 * подгружает файлы страниц по требованию и хранит их в кэше: адрес версии
 * неизменен.
 *
 * Входа пайщика маршрут не требует: рамка загружает адрес без токена. Код
 * фронта и так попадает в браузер каждого пайщика — секрета в нём нет.
 * Узел отдаёт только фронты приложений, установленных у кооператива, и
 * только файлы, сверенные оркестратором по хэшу.
 */
@Controller('v1/apps-frontend')
export class AppFrontendFilesController {
  constructor(
    private readonly catalog: AppsCatalogHttpService,
    private readonly frameCapabilities: AppFrameCapabilitiesService,
    // Модульные тесты файлов фронта собирают контроллер без режима разработки.
    private readonly devSessions?: AppDevSessionService,
  ) {}

  @Get(':scope/:name/:version/*')
  async file(
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Param('version') version: string,
    @Param('0') file: string,
    @Res({ passthrough: true }) res: Response,
    @Req() req?: Request,
  ): Promise<StreamableFile> {
    if (!NAME_REGEX.test(scope) || !NAME_REGEX.test(name) || !VERSION_REGEX.test(version)) {
      throw new HttpException('Invalid package coordinates', HttpStatus.NOT_FOUND);
    }
    if (version === APPS_DEV_VERSION && this.devSessions?.isActive(`@${scope}/${name}`)) {
      return this.devFile(scope, name, file, req, res);
    }
    const found = await this.catalog.fetchFrontendFile(scope, name, version, file);
    if (found === null) throw new HttpException('frontend file not found', HttpStatus.NOT_FOUND);
    res.setHeader('Content-Type', found.contentType);
    // Адрес содержит версию: файл по нему не меняется никогда.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    // Модули сценариев рамка с непрозрачным происхождением грузит в режиме CORS.
    res.setHeader('Access-Control-Allow-Origin', '*');
    // Рамка без allow-same-origin имеет непрозрачное происхождение (null):
    // helmet по умолчанию задаёт same-origin, и Safari/WebKit блокирует шрифты значков.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Политика действует по заголовку страницы: права рамки (карта) нужны
    // только документу, файлам сценариев и стилей хватает закрытой политики.
    const capabilities = /\.html?$/i.test(file) ? await this.frameCapabilities.capabilitiesOf(`@${scope}/${name}`) : [];
    res.setHeader('Content-Security-Policy', framePolicy(capabilities));
    return new StreamableFile(found.content);
  }

  /**
   * Режим разработки (`app-kit dev`): файл с dev-сервера Vite через
   * оркестратор. Кэш — по правилам Vite: библиотеки с меткой версии браузер
   * хранит, свои модули сверяет по метке содержимого (304 без тела), правка
   * меняет метку. Без этого каждое открытие рамки скачивало сотни модулей
   * заново (слово владельца 04.12.2026). Страница рамки получает вебсокет
   * горячей замены модулей к узлу.
   */
  private async devFile(scope: string, name: string, file: string, req: Request | undefined, res: Response): Promise<StreamableFile> {
    const packageId = `@${scope}/${name}`;
    const { query, accept, ifNoneMatch } = devRequestOf(req);
    const found = await this.catalog.fetchDevFrontendFile(packageId, `${file}${query}`, accept, ifNoneMatch);
    if (found === null) throw new HttpException('dev frontend not reachable', HttpStatus.BAD_GATEWAY);
    res.status(found.status);
    res.setHeader('Content-Type', found.contentType);
    // Без заголовка Vite — сверка при каждом открытии, а не хранение вслепую.
    res.setHeader('Cache-Control', found.cacheControl ?? 'no-cache');
    if (found.etag) res.setHeader('ETag', found.etag);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Адрес ядра из настроек узла — тот же, по которому стол строит адрес рамки.
    const host = this.devSessions?.publicHost() ?? devHostOf(req);
    const capabilities = /\.html?$/i.test(file) || file === '' ? await this.frameCapabilities.capabilitiesOf(packageId) : [];
    res.setHeader('Content-Security-Policy', framePolicy(capabilities, { connect: host ? [`wss://${host}`, `ws://${host}`] : [] }));
    return new StreamableFile(found.content);
  }
}

/** Что запрос рамки передаёт dev-серверу: строка запроса, тип и метка содержимого из кэша браузера. */
function devRequestOf(req: Request | undefined): { query: string; accept?: string; ifNoneMatch?: string } {
  const url = req?.originalUrl ?? req?.url ?? '';
  const header = (key: string): string | undefined => {
    const value = req?.headers[key];
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  };
  return { query: url.includes('?') ? url.slice(url.indexOf('?')) : '', accept: header('accept'), ifNoneMatch: header('if-none-match') };
}

/** Имя узла, по которому браузер открыл рамку: за nginx стенда — `X-Forwarded-Host`. */
export function devHostOf(req: Pick<Request, 'headers'> | undefined): string | null {
  const forwarded = req?.headers['x-forwarded-host'];
  const raw = (Array.isArray(forwarded) ? forwarded[0] : forwarded) ?? req?.headers.host;
  const host = typeof raw === 'string' ? raw.split(',')[0].trim() : '';
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? host : null;
}
