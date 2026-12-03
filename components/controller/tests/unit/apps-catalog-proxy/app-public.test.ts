/**
 * Публичные адреса приложений каталога в ядре (02.12.2026, 487-42): ядро
 * передаёт запрос оркестратору с телом байт в байт и только разрешёнными
 * заголовками; путь с выходом наверх оркестратору не передаётся.
 */
import { AppPublicController, forwardPublic } from '~/extensions/apps-catalog-proxy/application/controllers/app-public.controller';
import { LEGACY_PUBLIC_PREFIXES } from '~/extensions/apps-catalog-proxy/app-public.prefixes';

function response() {
  const res: any = { statusCode: 0, sent: undefined as unknown, headers: {} as Record<string, string> };
  res.status = jest.fn((code: number) => ((res.statusCode = code), res));
  res.type = jest.fn(() => res);
  res.set = jest.fn((h: Record<string, string>) => (Object.assign(res.headers, h), res));
  res.send = jest.fn((body: unknown) => ((res.sent = body), res));
  res.end = jest.fn(() => res);
  return res;
}

function request(over: Record<string, unknown> = {}) {
  return {
    method: 'POST',
    originalUrl: '/v1/app-public/voskhod/chatcoop/livekit-webhook',
    headers: {
      'content-type': 'application/webhook+json',
      authorization: 'Bearer lk-jwt',
      cookie: 'sid=secret',
      'server-secret': 'SECRET',
    },
    body: Buffer.from('{"event":"room_finished"}'),
    ip: '203.0.113.7',
    ...over,
  } as any;
}

describe('публичные адреса приложений в ядре', () => {
  it('happy: вебхук передаётся оркестратору — тело байт в байт, подпись, адрес клиента; ответ приложения возвращается как есть', async () => {
    const catalog = { forwardAppPublic: jest.fn(async () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{}') })) };
    const res = response();
    await forwardPublic(catalog as any, '@voskhod/chatcoop', 'livekit-webhook', request(), res);
    expect(catalog.forwardAppPublic).toHaveBeenCalledWith('@voskhod/chatcoop', 'livekit-webhook', {
      method: 'POST',
      search: '',
      headers: { 'content-type': 'application/webhook+json', authorization: 'Bearer lk-jwt' },
      body: Buffer.from('{"event":"room_finished"}'),
      forwardedFor: '203.0.113.7',
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers).toEqual({ 'content-type': 'application/json' });
  });

  it('happy: лента календаря — строка запроса с секретом ссылки передаётся приложению', async () => {
    const catalog = { forwardAppPublic: jest.fn(async () => ({ status: 200, headers: { 'content-type': 'text/calendar' }, body: Buffer.from('BEGIN:VCALENDAR') })) };
    const res = response();
    await forwardPublic(catalog as any, '@voskhod/chatcoop', 'calendar/feed.ics', request({ method: 'GET', originalUrl: '/v1/app-public/voskhod/chatcoop/calendar/feed.ics?token=abc&u=ant', body: {} }), res);
    const sent = (catalog.forwardAppPublic.mock.calls[0] as unknown as [string, string, { search: string; body?: Buffer }])[2];
    expect(sent.search).toBe('?token=abc&u=ant');
    expect(sent.body).toBeUndefined();
  });

  it('break: выход наверх, абсолютный путь, неверное имя пакета — 404 без обращения к оркестратору', async () => {
    const catalog = { forwardAppPublic: jest.fn() };
    for (const [pkg, path] of [
      ['@voskhod/chatcoop', '../../v1/internal/app-ports/x/y'],
      ['@voskhod/chatcoop', 'calendar/../../x'],
      ['@voskhod/chatcoop', '/etc/passwd'],
      ['@Voskhod/chatcoop', 'livekit-webhook'],
      ['@voskhod/../chatcoop', 'livekit-webhook'],
    ]) {
      const res = response();
      await forwardPublic(catalog as any, pkg, path, request(), res);
      expect(res.statusCode).toBe(404);
    }
    expect(catalog.forwardAppPublic).not.toHaveBeenCalled();
  });

  it('side: оркестратор отказал (путь не объявлен, приложение выключено) — статус отказа возвращается внешней службе', async () => {
    const catalog = { forwardAppPublic: jest.fn(async () => ({ status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: Buffer.from('приложение выключено') })) };
    const res = response();
    await forwardPublic(catalog as any, '@voskhod/chatcoop', 'livekit-webhook', request(), res);
    expect(res.statusCode).toBe(503);
  });

  it('side: прежний адрес расширения ядра передаётся приложению-наследнику тем же путём', async () => {
    expect(LEGACY_PUBLIC_PREFIXES['/v1/extensions/chatcoop/']).toBe('@voskhod/chatcoop');
    const catalog = { forwardAppPublic: jest.fn(async () => ({ status: 200, headers: { 'content-type': 'text/calendar' }, body: Buffer.from('BEGIN:VCALENDAR') })) };
    const res = response();
    const req = request({ method: 'GET', originalUrl: '/v1/extensions/chatcoop/calendar/feed.ics?id=s1&secret=x', body: {} });
    await new AppPublicController(catalog as any).forwardChatcoop('calendar/feed.ics', req, res);
    expect(catalog.forwardAppPublic).toHaveBeenCalledWith('@voskhod/chatcoop', 'calendar/feed.ics', expect.objectContaining({ method: 'GET', search: '?id=s1&secret=x' }));
    expect(res.statusCode).toBe(200);
  });

  it('side: прежние адреса «Карты кооператора» — подпись сети доходит до приложения, переадресация входа — до браузера', async () => {
    // 487-41: вебхук card.coop подписан x-cardcoop-signature, вход с картой
    // отвечает 302 с адресом сети карт.
    expect(LEGACY_PUBLIC_PREFIXES['/v1/extensions/cardcoop/']).toBe('@voskhod/cardcoop');
    const catalog = {
      forwardAppPublic: jest.fn(async () => ({ status: 302, headers: { location: 'https://id.card.coop/enter/voskhod' }, body: Buffer.from('') })),
    };
    const res = response();
    const req = request({
      originalUrl: '/v1/extensions/cardcoop/webhooks',
      headers: { 'content-type': 'application/json', 'x-cardcoop-signature': 'SIG_K1_abc', cookie: 'sid=secret' },
    });
    await new AppPublicController(catalog as any).forwardCardcoop('webhooks', req, res);
    expect(catalog.forwardAppPublic).toHaveBeenCalledWith(
      '@voskhod/cardcoop',
      'webhooks',
      expect.objectContaining({ headers: { 'content-type': 'application/json', 'x-cardcoop-signature': 'SIG_K1_abc' } })
    );
    expect(res.statusCode).toBe(302);
    expect(res.headers).toEqual({ location: 'https://id.card.coop/enter/voskhod' });
  });
});
