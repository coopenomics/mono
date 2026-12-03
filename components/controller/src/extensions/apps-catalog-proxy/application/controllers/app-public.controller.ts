import { All, Controller, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { LEGACY_PUBLIC_PREFIXES } from '../../app-public.prefixes';

const NAME_REGEX = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Публичный путь приложения: сегменты без `..`, как в манифесте (`coopenomics.publicPaths`). */
const PATH_REGEX = /^(?!.*\.\.)[a-z0-9][a-z0-9._-]{0,63}(\/[a-z0-9][a-z0-9._-]{0,63}){0,3}$/;
/** Заголовки запроса, которые получает приложение. */
// x-cardcoop-signature — подпись уведомления сети card.coop для «Карты кооператора» (487-41).
const REQUEST_HEADERS = ['content-type', 'authorization', 'user-agent', 'accept', 'if-none-match', 'if-modified-since', 'x-cardcoop-signature'];

/**
 * Публичные адреса приложений каталога (02.12.2026, 487-42).
 *
 * Внешние службы зовут приложение без входа пайщика: LiveKit присылает
 * вебхук о звонке, календарь пайщика забирает ленту по ссылке с секретом.
 * Адрес — `…/v1/app-public/<scope>/<name>/<путь>`; ядро передаёт запрос
 * оркестратору, тот сверяет путь с манифестом и передаёт его контейнеру.
 * Подлинность запроса проверяет само приложение: подпись вебхука, секрет
 * ссылки. Ядро пайщика не опознаёт и ничего не добавляет к запросу.
 */
@Controller()
export class AppPublicController {
  constructor(private readonly catalog: AppsCatalogHttpService) {}

  @All('v1/app-public/:scope/:name/*')
  async forward(
    @Param('scope') scope: string,
    @Param('name') name: string,
    @Param('0') path: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await forwardPublic(this.catalog, `@${scope}/${name}`, path, req, res);
  }

  /** Прежние адреса «Стола связи»: вебхук LiveKit и лента календаря пайщика. */
  @All('v1/extensions/chatcoop/*')
  async forwardChatcoop(@Param('0') path: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    await forwardPublic(this.catalog, LEGACY_PUBLIC_PREFIXES['/v1/extensions/chatcoop/'], path, req, res);
  }

  /** Прежние адреса «Карты кооператора»: вход с картой, вебхук сети и выдача анкеты по гранту. */
  @All('v1/extensions/cardcoop/*')
  async forwardCardcoop(@Param('0') path: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    await forwardPublic(this.catalog, LEGACY_PUBLIC_PREFIXES['/v1/extensions/cardcoop/'], path, req, res);
  }
}

/**
 * Передать запрос приложению и вернуть его ответ. Общий путь для публичных
 * адресов и для прежних адресов снятых расширений.
 */
export async function forwardPublic(
  catalog: AppsCatalogHttpService,
  packageId: string,
  path: string,
  req: Request,
  res: Response,
): Promise<void> {
  if (!isPublicAddress(packageId, path)) {
    // Отказ внешней службе — статусом, без тела.
    res.status(404).end();
    return;
  }
  const queryAt = req.originalUrl.indexOf('?');
  const out = await catalog.forwardAppPublic(packageId, path, {
    method: req.method,
    search: queryAt >= 0 ? req.originalUrl.slice(queryAt) : '',
    headers: pickHeaders(req),
    body: Buffer.isBuffer(req.body) ? req.body : undefined,
    forwardedFor: req.ip,
  });
  res.status(out.status).set(out.headers).send(out.body);
}

/** Имя пакета и путь допустимы: строчные сегменты, без выхода наверх. */
function isPublicAddress(packageId: string, path: string): boolean {
  const [scope, name] = packageId.replace(/^@/, '').split('/');
  return NAME_REGEX.test(scope ?? '') && NAME_REGEX.test(name ?? '') && PATH_REGEX.test(path ?? '');
}

/** Заголовки запроса из разрешённого перечня. */
function pickHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const header of REQUEST_HEADERS) {
    const value = req.headers[header];
    if (typeof value === 'string') headers[header] = value;
  }
  return headers;
}
