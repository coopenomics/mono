/**
 * Посредник портов приложений (01.12.2026): «ядро → приложение» и
 * «приложение → приложение» через оркестратор. Вызывающее приложение
 * обязано объявить порт (`uses`), поставщик — установлен и включён; вызов
 * передаётся поставщику с его входящим токеном, отказ — с кодом.
 */
import { AppPortError, AppPortsBroker } from './app-ports.broker';
import type { AppPortsRecord, AppPortsStorePort } from './app-ports.store';
import type { StoppedAppsPort } from '../orchestrator/stopped-apps.store';
import { inboundToken, outboundToken, sameToken, secretsKey } from './app-port-credentials';

const DADATA: AppPortsRecord = { packageId: '@voskhod/dadata', provides: ['organization-lookup'], uses: [], baseUrl: 'http://ext-dadata:3011', publicPaths: [] };
const CAPITAL: AppPortsRecord = { packageId: '@voskhod/capital', provides: [], uses: ['matrix-room-messaging'], baseUrl: 'http://ext-capital:3011', publicPaths: [] };
const CHATCOOP: AppPortsRecord = { packageId: '@voskhod/chatcoop', provides: ['matrix-room-messaging'], uses: [], baseUrl: 'http://ext-chatcoop:3011', publicPaths: ['livekit-webhook', 'calendar/feed.ics'] };

class MemoryStore implements AppPortsStorePort {
  constructor(private readonly rows: AppPortsRecord[]) {}
  async save(): Promise<void> {}
  async remove(): Promise<void> {}
  async get(packageId: string): Promise<AppPortsRecord | null> {
    return this.rows.find((r) => r.packageId === packageId) ?? null;
  }
  async providersOf(port: string): Promise<AppPortsRecord[]> {
    return this.rows.filter((r) => r.provides.includes(port));
  }
}

function build(opts: { rows?: AppPortsRecord[]; stopped?: string[]; reply?: () => Promise<Response> } = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return opts.reply ? opts.reply() : new Response(JSON.stringify({ result: ['Russia'] }), { status: 200 });
  }) as unknown as typeof fetch;
  const stopped: StoppedAppsPort = { list: async () => opts.stopped ?? [], add: async () => {}, remove: async () => {} };
  const broker = new AppPortsBroker(new MemoryStore(opts.rows ?? [DADATA, CAPITAL, CHATCOOP]), stopped, fetchFn);
  return { broker, calls };
}

describe('посредник портов приложений', () => {
  beforeAll(() => {
    process.env.SERVER_SECRET = 'node-secret';
  });

  it('happy: ядро вызывает порт приложения — вызов передаётся поставщику с его входящим токеном', async () => {
    const { broker, calls } = build();
    expect(await broker.call({ kind: 'core' }, 'organization-lookup', 'countries', [])).toEqual(['Russia']);
    expect(calls[0].url).toBe('http://ext-dadata:3011/app-ports/organization-lookup/countries');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${inboundToken('node-secret', '@voskhod/dadata')}`);
    expect(headers['x-app-caller']).toBe('core');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ args: [] });
  });

  it('happy: приложение вызывает объявленный порт другого приложения', async () => {
    const { broker, calls } = build();
    await broker.call({ kind: 'app', packageId: '@voskhod/capital' }, 'matrix-room-messaging', 'send', ['room', 'текст']);
    expect(calls[0].url).toBe('http://ext-chatcoop:3011/app-ports/matrix-room-messaging/send');
    expect((calls[0].init.headers as Record<string, string>)['x-app-caller']).toBe('@voskhod/capital');
  });

  it('break: приложение не объявило порт в uses — 403, поставщик не вызывается', async () => {
    const { broker, calls } = build();
    await expect(broker.call({ kind: 'app', packageId: '@voskhod/capital' }, 'organization-lookup', 'countries', [])).rejects.toMatchObject({
      status: 403,
      code: 'APP_PORT_NOT_DECLARED',
    });
    expect(calls).toHaveLength(0);
  });

  it('side: поставщик выключен председателем или не установлен — 503 «не подключено»', async () => {
    await expect(build({ stopped: ['@voskhod/dadata'] }).broker.call({ kind: 'core' }, 'organization-lookup', 'countries', [])).rejects.toMatchObject({
      status: 503,
      code: 'APP_PORT_NOT_CONNECTED',
    });
    expect(await build({ rows: [] }).broker.connected('organization-lookup')).toBe(false);
  });

  it('break: поставщик не ответил — 502; отказ поставщика — его статус и код', async () => {
    const silent = build({ reply: () => Promise.reject(new Error('ECONNREFUSED')) });
    await expect(silent.broker.call({ kind: 'core' }, 'organization-lookup', 'countries', [])).rejects.toMatchObject({ status: 502 });
    const refused = build({ reply: async () => new Response(JSON.stringify({ code: 'DADATA_KEY_MISSING', message: 'ключ не задан' }), { status: 409 }) });
    await expect(refused.broker.call({ kind: 'core' }, 'organization-lookup', 'findByInn', ['Russia', '7707083893'])).rejects.toMatchObject({
      status: 409,
      code: 'DADATA_KEY_MISSING',
    });
  });

  it('break: имя порта или метода с чужими знаками — 400, в адрес не подставляется', async () => {
    const { broker, calls } = build();
    await expect(broker.call({ kind: 'core' }, '../internal', 'x', [])).rejects.toBeInstanceOf(AppPortError);
    await expect(broker.call({ kind: 'core' }, 'organization-lookup', 'a/b', [])).rejects.toMatchObject({ status: 400 });
    expect(calls).toHaveLength(0);
  });
});

describe('учётные данные приложения', () => {
  it('happy: адресный вызов ядра — порт настроек названного пакета, даже если его дают несколько приложений', async () => {
    const settings = (r: AppPortsRecord) => ({ ...r, provides: [...r.provides, 'app-settings'] });
    const { broker, calls } = build({ rows: [settings(CHATCOOP), settings(DADATA)] });
    await broker.call({ kind: 'core' }, 'app-settings', 'form', [], '@voskhod/dadata');
    expect(calls[0].url).toBe('http://ext-dadata:3011/app-ports/app-settings/form');
  });

  it('break: адресный вызов пакету, который порт не объявил или выключен, — 503, другим не передаётся', async () => {
    const { broker, calls } = build({ rows: [{ ...CHATCOOP, provides: ['app-settings'] }, DADATA] });
    await expect(broker.call({ kind: 'core' }, 'app-settings', 'form', [], '@voskhod/dadata')).rejects.toMatchObject({ status: 503 });
    const stoppedCase = build({ rows: [{ ...DADATA, provides: ['app-settings'] }], stopped: ['@voskhod/dadata'] });
    await expect(stoppedCase.broker.call({ kind: 'core' }, 'app-settings', 'form', [], '@voskhod/dadata')).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(0);
    expect(stoppedCase.calls).toHaveLength(0);
  });

  it('happy: токены и ключ выводятся из секрета узла — у каждого приложения свои, повторяемые', () => {
    expect(outboundToken('s', '@a/x')).toBe(outboundToken('s', '@a/x'));
    expect(outboundToken('s', '@a/x')).not.toBe(outboundToken('s', '@a/y'));
    expect(outboundToken('s', '@a/x')).not.toBe(inboundToken('s', '@a/x'));
    expect(Buffer.from(secretsKey('s', '@a/x'), 'base64')).toHaveLength(32);
  });

  it('break: чужой или обрезанный токен не проходит сверку', () => {
    const token = outboundToken('s', '@a/x');
    expect(sameToken(token, token)).toBe(true);
    expect(sameToken(token.slice(0, -1), token)).toBe(false);
    expect(sameToken(outboundToken('other', '@a/x'), token)).toBe(false);
  });
});
