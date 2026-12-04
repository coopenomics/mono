import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { devServerHeaders, fetchDevFile, parseDevFrontendUrl, upgradeRequestHead } from './dev-frontend-proxy';

describe('Связь ядра с dev-сервером фронта', () => {
  it('[apps.dev-mode.proxy.happy.01] адрес файла фронта разобран: пакет, путь, параметры Vite', () => {
    expect(parseDevFrontendUrl('/v1/internal/extensions/dev/voskhod/marketplace/frontend/src/main.ts?t=1&import')).toEqual({
      packageId: '@voskhod/marketplace',
      rest: 'src/main.ts',
      query: '?t=1&import',
    });
    expect(parseDevFrontendUrl('/v1/internal/extensions/dev/voskhod/marketplace/frontend/@vite/client')).toMatchObject({ rest: '@vite/client', query: '' });
  });

  it('[apps.dev-mode.proxy.break.01] выход за путь рамки и чужие адреса — не фронт режима разработки', () => {
    expect(parseDevFrontendUrl('/v1/internal/extensions/dev/voskhod/marketplace/frontend/../../etc/passwd')).toBeNull();
    expect(parseDevFrontendUrl('/v1/internal/extensions/install')).toBeNull();
    expect(parseDevFrontendUrl('/v1/internal/extensions/dev/Voskhod/marketplace/frontend/x')).toBeNull();
  });

  it('[apps.dev-mode.proxy.side.01] запрос к dev-серверу — имя localhost вместо имени узла, секрет узла не передаётся', () => {
    const headers = devServerHeaders(
      { host: 'orchestrator:4000', 'server-secret': 'SECRET', upgrade: 'websocket', 'sec-websocket-protocol': 'vite-hmr' },
      5173,
    );
    expect(headers).toEqual({ host: 'localhost:5173', upgrade: 'websocket', 'sec-websocket-protocol': 'vite-hmr' });
    expect(upgradeRequestHead('/backend/v1/apps-frontend/voskhod/marketplace/dev/?token=a', headers)).toBe(
      'GET /backend/v1/apps-frontend/voskhod/marketplace/dev/?token=a HTTP/1.1\r\nhost: localhost:5173\r\nupgrade: websocket\r\nsec-websocket-protocol: vite-hmr\r\n\r\n',
    );
  });

  it('[apps.dev-mode.proxy.happy.02] файл фронта — с dev-сервера по пути рамки, статус и тип ответа сохранены', async () => {
    const seen: Array<{ url?: string; host?: string }> = [];
    const server = createServer((req, res) => {
      seen.push({ url: req.url, host: req.headers.host });
      res.writeHead(req.url?.includes('missing') ? 404 : 200, { 'content-type': 'text/javascript' });
      res.end('export {}');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const file = await fetchDevFile(origin, '/backend/v1/apps-frontend/voskhod/marketplace/dev/src/main.ts?t=1', { host: 'localhost:5173' });
      expect(file).toEqual({ status: 200, contentType: 'text/javascript', body: Buffer.from('export {}') });
      expect(seen[0]).toEqual({ url: '/backend/v1/apps-frontend/voskhod/marketplace/dev/src/main.ts?t=1', host: 'localhost:5173' });
      await expect(fetchDevFile(origin, '/missing', { host: 'localhost:5173' })).resolves.toMatchObject({ status: 404 });
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  // 04.12.2026: кэш браузера в режиме разработки — по заголовкам Vite.
  it('[apps.dev-mode.proxy.cache.happy] заголовки кэша Vite и сверка по метке — переданы, неизменённый модуль — 304 без тела', async () => {
    const seen: Array<string | undefined> = [];
    const server = createServer((req, res) => {
      seen.push(req.headers['if-none-match'] as string | undefined);
      if (req.headers['if-none-match'] === 'W/"1"') {
        res.writeHead(304, { etag: 'W/"1"', 'cache-control': 'no-cache' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/javascript', etag: 'W/"1"', 'cache-control': 'no-cache' });
      res.end('export {}');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const first = await fetchDevFile(origin, '/src/main.ts', { host: 'localhost:5173' });
      expect(first).toMatchObject({ status: 200, cacheControl: 'no-cache', etag: 'W/"1"' });
      const again = await fetchDevFile(origin, '/src/main.ts', { host: 'localhost:5173', 'if-none-match': 'W/"1"' });
      expect(again.status).toBe(304);
      expect(again.body.length).toBe(0);
      expect(seen).toEqual([undefined, 'W/"1"']);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it('[apps.dev-mode.proxy.cache.side] dev-сервер без заголовков кэша — полей кэша нет', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/javascript' });
      res.end('export {}');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const file = await fetchDevFile(origin, '/src/main.ts', { host: 'localhost:5173' });
      expect(file.cacheControl).toBeUndefined();
      expect(file.etag).toBeUndefined();
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});
