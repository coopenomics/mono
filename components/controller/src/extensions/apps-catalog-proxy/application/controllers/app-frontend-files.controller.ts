import { Controller, Get, HttpException, HttpStatus, Param, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

const NAME_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VERSION_REGEX = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/;

/**
 * Политика содержимого страницы приложения в рамке. Сценарии, стили,
 * картинки и шрифты — только с узла; сеть (`fetch`, WebSocket) закрыта
 * целиком: запросы к бэкенду приложение делает командой моста стола.
 * `'self'` в изолированной рамке (непрозрачное происхождение) по CSP3
 * означает происхождение адреса страницы — узел, а не рамку.
 */
const FRAME_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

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
  constructor(private readonly catalog: AppsCatalogHttpService) {}

  @Get(':scope/:name/:version/*')
  async file(
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Param('version') version: string,
    @Param('0') file: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    if (!NAME_REGEX.test(scope) || !NAME_REGEX.test(name) || !VERSION_REGEX.test(version)) {
      throw new HttpException('Invalid package coordinates', HttpStatus.NOT_FOUND);
    }
    const found = await this.catalog.fetchFrontendFile(scope, name, version, file);
    if (found === null) throw new HttpException('frontend file not found', HttpStatus.NOT_FOUND);
    res.setHeader('Content-Type', found.contentType);
    // Адрес содержит версию: файл по нему не меняется никогда.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    // Модули сценариев рамка с непрозрачным происхождением грузит в режиме CORS.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', FRAME_POLICY);
    return new StreamableFile(found.content);
  }
}
