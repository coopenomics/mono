/**
 * Публичные адреса приложений (02.12.2026, 487-42).
 *
 * Внешние службы зовут приложение без входа пайщика: LiveKit присылает
 * вебхук о звонке, календарь пайщика забирает ленту `feed.ics` по ссылке с
 * секретом. Контейнер приложения в интернет не смотрит, ядро в сеть
 * приложений не входит. Запрос проходит цепочкой nginx → ядро → оркестратор
 * → контейнер, на `/public/<путь>` приложения.
 *
 * Правила:
 * - путь объявлен в манифесте версии (`coopenomics.publicPaths`) и сверяется
 *   точно: прочие адреса приложения из интернета не видны;
 * - тело передаётся байт в байт — подпись вебхука считается по нему;
 * - заголовки в обе стороны — только из белых списков: служебные заголовки
 *   узла (секрет узла, адреса сети) приложению не передаются;
 * - выключенное приложение отвечает 503, неустановленное — 404.
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { APP_PUBLIC_PATH_RE } from '../watcher/catalog-delivery-release-metadata.impl';
import { STOPPED_APPS, type StoppedAppsPort } from '../orchestrator/stopped-apps.store';
import { APP_PORTS_STORE, type AppPortsStorePort } from './app-ports.store';

/** Заголовки запроса, которые получает приложение. */
// x-cardcoop-signature — подпись уведомления сети card.coop (487-41): приложение
// «Карта кооператора» сверяет её с ключом сети в цепи.
const REQUEST_HEADERS = ['content-type', 'authorization', 'user-agent', 'accept', 'if-none-match', 'if-modified-since', 'x-cardcoop-signature'];
/** Заголовки ответа приложения, которые получает внешняя служба. */
// location — переадресация браузера: вход с картой кооператора ведёт пайщика в
// сеть карт и возвращает на стол (487-41).
const RESPONSE_HEADERS = ['content-type', 'content-disposition', 'cache-control', 'etag', 'last-modified', 'location'];

/** Предел ожидания приложения, мс. */
export const APP_PUBLIC_TIMEOUT_MS = 30_000;
/** Предел тела ответа приложения: лента календаря и ответ вебхука укладываются с запасом. */
export const APP_PUBLIC_RESPONSE_MAX_BYTES = 5 * 1024 * 1024;

const PACKAGE_ID_RE = /^@[a-z0-9][a-z0-9-]{0,63}\/[a-z0-9][a-z0-9._-]{0,127}$/;

export interface PublicRequest {
  method: string;
  /** Строка запроса вместе с `?`, либо пусто. */
  search: string;
  headers: Record<string, string | string[] | undefined>;
  body?: Buffer;
  /** Адрес клиента, как его видит ядро (`X-Forwarded-For`). */
  forwardedFor?: string;
}

export interface PublicResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

@Injectable()
export class AppPublicForwarder {
  private readonly logger = new Logger(AppPublicForwarder.name);

  constructor(
    @Inject(APP_PORTS_STORE) private readonly store: AppPortsStorePort,
    @Optional() @Inject(STOPPED_APPS) private readonly stopped?: StoppedAppsPort,
    @Optional() @Inject('APP_PORTS_FETCH') private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async forward(packageId: string, path: string, request: PublicRequest): Promise<PublicResponse> {
    if (!PACKAGE_ID_RE.test(packageId) || !APP_PUBLIC_PATH_RE.test(path)) return text(404, 'адрес не найден');
    const record = await this.store.get(packageId);
    if (!record?.publicPaths.includes(path)) return text(404, 'адрес не найден');
    if (((await this.stopped?.list()) ?? []).includes(packageId)) return text(503, 'приложение выключено');

    const headers: Record<string, string> = {};
    for (const name of REQUEST_HEADERS) {
      const value = request.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    if (request.forwardedFor) headers['x-forwarded-for'] = request.forwardedFor;
    const method = request.method.toUpperCase();
    const withBody = method !== 'GET' && method !== 'HEAD' && request.body !== undefined && request.body.length > 0;

    let res: Response;
    try {
      res = await this.fetchFn(`${record.baseUrl}/public/${path}${request.search}`, {
        method,
        headers,
        body: withBody ? new Uint8Array(request.body!) : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(APP_PUBLIC_TIMEOUT_MS),
      });
    } catch (e) {
      this.logger.warn(`приложение ${packageId} не ответило на /public/${path}: ${e instanceof Error ? e.message : String(e)}`);
      return text(502, 'приложение не ответило');
    }
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > APP_PUBLIC_RESPONSE_MAX_BYTES) {
      this.logger.warn(`ответ ${packageId} на /public/${path} больше ${APP_PUBLIC_RESPONSE_MAX_BYTES} байт — не передан`);
      return text(502, 'ответ приложения слишком большой');
    }
    const out: Record<string, string> = {};
    for (const name of RESPONSE_HEADERS) {
      const value = res.headers.get(name);
      if (value !== null) out[name] = value;
    }
    return { status: res.status, headers: out, body };
  }
}

function text(status: number, message: string): PublicResponse {
  return { status, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: Buffer.from(message) };
}
