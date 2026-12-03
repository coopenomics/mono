/**
 * Публичные адреса приложений (02.12.2026, 487-42): вебхук LiveKit и лента
 * календаря доходят до контейнера только по путям из манифеста, тело — байт
 * в байт, заголовки — из белых списков.
 */
import { AppPublicForwarder } from './app-public.forwarder';
import type { AppPortsRecord, AppPortsStorePort } from './app-ports.store';

const CHATCOOP: AppPortsRecord = {
  packageId: '@voskhod/chatcoop',
  provides: [],
  uses: [],
  baseUrl: 'http://ext-chatcoop:3011',
  publicPaths: ['livekit-webhook', 'calendar/feed.ics'],
};

function harness(opts: { stopped?: string[]; reply?: Response | Error } = {}) {
  const store: AppPortsStorePort = {
    save: jest.fn(),
    remove: jest.fn(),
    get: jest.fn(async (id: string) => (id === CHATCOOP.packageId ? CHATCOOP : null)),
    providersOf: jest.fn(async () => []),
  };
  const fetchFn = jest.fn(async () => {
    if (opts.reply instanceof Error) throw opts.reply;
    return opts.reply ?? new Response('ok', { status: 200, headers: { 'content-type': 'text/calendar', 'set-cookie': 'a=b', 'x-internal': '1' } });
  });
  const stopped = { list: jest.fn(async () => opts.stopped ?? []) };
  return { fetchFn, forwarder: new AppPublicForwarder(store, stopped as any, fetchFn as unknown as typeof fetch) };
}

const POST = (body: string) => ({
  method: 'POST',
  search: '',
  headers: { 'content-type': 'application/webhook+json', authorization: 'Bearer jwt', 'server-secret': 'SECRET', cookie: 'sid=1' },
  body: Buffer.from(body),
  forwardedFor: '203.0.113.7',
});

describe('публичные адреса приложений', () => {
  it('happy: вебхук доходит до /public/<путь> контейнера с телом байт в байт и подписью', async () => {
    const h = harness();
    const body = '{"event":"room_finished","room":{"name":"Комната"}}';
    await h.forwarder.forward('@voskhod/chatcoop', 'livekit-webhook', POST(body));
    const [url, init] = h.fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://ext-chatcoop:3011/public/livekit-webhook');
    expect(Buffer.from(init.body as Uint8Array).toString('utf8')).toBe(body);
    expect(init.headers).toEqual({
      'content-type': 'application/webhook+json',
      authorization: 'Bearer jwt',
      'x-forwarded-for': '203.0.113.7',
    });
  });

  it('happy: лента календаря — строка запроса с секретом передаётся, ответ — только разрешённые заголовки', async () => {
    const h = harness();
    const out = await h.forwarder.forward('@voskhod/chatcoop', 'calendar/feed.ics', { method: 'GET', search: '?token=abc', headers: {} });
    expect((h.fetchFn.mock.calls[0] as unknown as [string])[0]).toBe('http://ext-chatcoop:3011/public/calendar/feed.ics?token=abc');
    expect(out.status).toBe(200);
    expect(out.headers).toEqual({ 'content-type': 'text/calendar' });
    expect(out.body.toString()).toBe('ok');
  });

  it('break: путь не объявлен в манифесте, выход наверх, чужой пакет — 404, контейнер не вызывается', async () => {
    const h = harness();
    for (const [pkg, path] of [
      ['@voskhod/chatcoop', 'graphql'],
      ['@voskhod/chatcoop', '../app-ports/x/y'],
      ['@voskhod/chatcoop', 'calendar/feed.ics/../../_health'],
      ['@voskhod/greetings', 'livekit-webhook'],
      ['voskhod/chatcoop', 'livekit-webhook'],
    ]) {
      expect((await h.forwarder.forward(pkg, path, POST('{}'))).status).toBe(404);
    }
    expect(h.fetchFn).not.toHaveBeenCalled();
  });

  it('side: приложение выключено председателем — 503, запрос в контейнер не передан', async () => {
    const h = harness({ stopped: ['@voskhod/chatcoop'] });
    expect((await h.forwarder.forward('@voskhod/chatcoop', 'livekit-webhook', POST('{}'))).status).toBe(503);
    expect(h.fetchFn).not.toHaveBeenCalled();
  });

  it('break: контейнер не ответил — 502; ответ больше 5 МБ — 502 без тела приложения', async () => {
    expect((await harness({ reply: new Error('ECONNREFUSED') }).forwarder.forward('@voskhod/chatcoop', 'livekit-webhook', POST('{}'))).status).toBe(502);
    const big = new Response(Buffer.alloc(5 * 1024 * 1024 + 1), { status: 200 });
    const out = await harness({ reply: big }).forwarder.forward('@voskhod/chatcoop', 'calendar/feed.ics', { method: 'GET', search: '', headers: {} });
    expect(out.status).toBe(502);
  });

  it('happy: подпись уведомления сети карт доходит до приложения, переадресация входа с картой — до браузера', async () => {
    // 487-41: вебхук card.coop подписан заголовком x-cardcoop-signature; вход с
    // картой отвечает 302 с адресом сети или стола в location.
    const h = harness({ reply: new Response(null, { status: 302, headers: { location: 'https://id.card.coop/enter/voskhod', 'x-internal': '1' } }) });
    const out = await h.forwarder.forward('@voskhod/chatcoop', 'livekit-webhook', {
      ...POST('{}'),
      headers: { 'content-type': 'application/json', 'x-cardcoop-signature': 'SIG_K1_abc' },
    });
    const init = (h.fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)['x-cardcoop-signature']).toBe('SIG_K1_abc');
    expect(out.status).toBe(302);
    expect(out.headers).toEqual({ location: 'https://id.card.coop/enter/voskhod' });
  });

  it('side: GET без тела — тело не передаётся, отказ приложения передаётся своим статусом', async () => {
    const h = harness({ reply: new Response('forbidden', { status: 403 }) });
    const out = await h.forwarder.forward('@voskhod/chatcoop', 'calendar/feed.ics', { method: 'GET', search: '', headers: {}, body: Buffer.from('x') });
    expect((h.fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body).toBeUndefined();
    expect(out.status).toBe(403);
  });
});
