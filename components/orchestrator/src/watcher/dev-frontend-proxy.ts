/**
 * @fileoverview Связь ядра с dev-сервером Vite фронта в режиме разработки.
 *
 * Ядро в сеть приложений не входит, оркестратор — входит. Файлы фронта ядро
 * берёт у оркестратора маршрутом `GET /v1/internal/extensions/dev/<scope>/<name>/frontend/<путь>`,
 * горячую замену модулей (вебсокет Vite) — тем же адресом с заголовком
 * Upgrade. Оркестратор передаёт запрос dev-серверу на путь рамки.
 */
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { connect } from 'node:net';
import type { Duplex } from 'node:stream';
import { timingSafeEqual } from 'node:crypto';

/** Адрес маршрута фронта в режиме разработки: пакет и путь файла. */
const DEV_FRONTEND_PATH = /^\/v1\/internal\/extensions\/dev\/([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})\/frontend\/([^?]*)(\?.*)?$/;

/** Разбор адреса запроса; `null` — адрес не фронта режима разработки. */
export function parseDevFrontendUrl(url: string): { packageId: string; rest: string; query: string } | null {
  const match = DEV_FRONTEND_PATH.exec(url);
  if (!match) return null;
  const rest = match[3];
  // Путь файла не выходит за путь рамки dev-сервера.
  if (rest.split('/').some((part) => part === '..')) return null;
  return { packageId: `@${match[1]}/${match[2]}`, rest, query: match[4] ?? '' };
}

/**
 * Заголовок Host для dev-сервера. Vite отвечает только известным именам
 * (`server.allowedHosts`); `localhost` разрешён всегда, имя контейнера — нет.
 */
const DEV_SERVER_HOST = 'localhost';

/** Заголовки запроса к dev-серверу: имя сервера Vite, без секрета узла. */
export function devServerHeaders(headers: IncomingHttpHeaders, port: number): Record<string, string> {
  const out: Record<string, string> = { host: `${DEV_SERVER_HOST}:${port}` };
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || key === 'server-secret' || key === 'host') continue;
    out[key] = Array.isArray(value) ? value.join(', ') : value;
  }
  return out;
}

/** Начало запроса на смену протокола для следующего звена. */
export function upgradeRequestHead(path: string, headers: Record<string, string>): string {
  const lines = [`GET ${path} HTTP/1.1`, ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`)];
  return `${lines.join('\r\n')}\r\n\r\n`;
}

/** Соединить вебсокет клиента со следующим звеном: байты в обе стороны без разбора. */
export function pipeUpgrade(client: Duplex, head: Buffer, target: { host: string; port: number }, requestHead: string): void {
  const upstream = connect(target.port, target.host, () => {
    upstream.write(requestHead);
    if (head.length > 0) upstream.write(head);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  const close = () => {
    upstream.destroy();
    client.destroy();
  };
  upstream.on('error', close);
  client.on('error', close);
  upstream.on('close', () => client.destroy());
  client.on('close', () => upstream.destroy());
}

/** Файл с dev-сервера: статус, тип, тело и заголовки кэша Vite. */
export interface DevFile {
  status: number;
  contentType: string;
  body: Buffer;
  /**
   * Кэш браузера по правилам Vite: библиотеки с меткой версии — `immutable`,
   * свои модули — `no-cache` со сверкой по `etag` (ответ 304 без тела).
   */
  cacheControl?: string;
  etag?: string;
}

/** Строка заголовка ответа; прочее — нет. */
function headerText(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Файл с dev-сервера: статус, тип, тело и заголовки кэша. */
export function fetchDevFile(
  origin: string,
  path: string,
  headers: Record<string, string>,
): Promise<DevFile> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(`${origin}${path}`, { method: 'GET', headers }, (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 502,
          contentType: typeof res.headers['content-type'] === 'string' ? res.headers['content-type'] : 'application/octet-stream',
          body: Buffer.concat(chunks),
          cacheControl: headerText(res.headers['cache-control']),
          etag: headerText(res.headers.etag),
        }),
      );
      res.on('error', reject);
    });
    // timing: timeout — первая сборка модуля Vite долгая, но не бесконечная
    req.setTimeout(120_000, () => req.destroy(new Error('dev-сервер фронта не ответил за 120 с')));
    req.on('error', reject);
    req.end();
  });
}

/** Сравнение секретов за постоянное время. */
export function sameSecret(provided: string | string[] | undefined, expected: string): boolean {
  if (typeof provided !== 'string' || provided.length === 0) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
