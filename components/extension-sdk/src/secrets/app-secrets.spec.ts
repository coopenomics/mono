/**
 * Секретные настройки приложения (01.12.2026): шифротекст в базе, ключ от
 * оркестратора, подмена обнаруживается, в браузер — только маска.
 * Клиент портов приложений: вход посредника с именем пакета и токеном,
 * отказы с кодом.
 */
import { randomBytes } from 'node:crypto';
import { AppSecrets, AppSecretsError } from './app-secrets';
import { AppPortError, AppPortsClient, appPort } from '../ports/app-ports.client';

const KEY = randomBytes(32).toString('base64');

describe('секретные настройки приложения', () => {
  it('happy: значение шифруется и читается тем же ключом; шифротекст не содержит значения', () => {
    const secrets = new AppSecrets(KEY);
    const sealed = secrets.seal('dadata-token-1234');
    expect(sealed.startsWith('v1:')).toBe(true);
    expect(sealed).not.toContain('dadata-token');
    expect(secrets.open(sealed)).toBe('dadata-token-1234');
    // Каждое шифрование — свой вектор: одинаковые ключи не видны по базе.
    expect(secrets.seal('dadata-token-1234')).not.toBe(sealed);
  });

  it('break: другой ключ узла или подменённый шифротекст — отказ, а не мусор', () => {
    const sealed = new AppSecrets(KEY).seal('secret');
    expect(() => new AppSecrets(randomBytes(32).toString('base64')).open(sealed)).toThrow(AppSecretsError);
    const parts = sealed.split(':');
    parts[3] = Buffer.from('другое').toString('base64');
    expect(() => new AppSecrets(KEY).open(parts.join(':'))).toThrow(AppSecretsError);
    expect(() => new AppSecrets(KEY).open('открытый текст')).toThrow(AppSecretsError);
  });

  it('break: узел не выдал ключ — отказ при создании, секрет не пишется открытым', () => {
    expect(() => new AppSecrets(undefined)).toThrow(/APP_SECRETS_KEY/);
    expect(() => new AppSecrets(Buffer.from('short').toString('base64'))).toThrow(/32 байта/);
  });

  it('side: маска для страницы — последние четыре знака, короткое значение не раскрывается', () => {
    expect(AppSecrets.mask('0123456789abcd')).toBe('…abcd');
    expect(AppSecrets.mask('1234')).toBe('…');
    expect(AppSecrets.mask('')).toBeNull();
  });
});

describe('клиент портов приложений', () => {
  it('happy: вызов идёт посреднику с токеном и именем пакета; объект порта — только перечисленные методы', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ result: 'ok' }), { status: 200 });
    }) as unknown as typeof fetch;
    const client = new AppPortsClient({ baseUrl: 'http://core-ports:8090/', token: 'apo_x', packageId: '@voskhod/capital', fetchFn });
    const rooms = appPort<{ send(room: string, text: string): Promise<string> }>(client, 'matrix-room-messaging', ['send']);
    expect(await rooms.send('!room', 'текст')).toBe('ok');
    expect(calls[0].url).toBe('http://core-ports:8090/v1/app-ports/matrix-room-messaging/send');
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer apo_x');
    expect(headers['x-app-package']).toBe('@voskhod/capital');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ args: ['!room', 'текст'] });
    expect((rooms as unknown as Record<string, unknown>).then).toBeUndefined();
  });

  it('side: поставщика нет — отказ с признаком «не подключено», приложение работает без связи', async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ code: 'APP_PORT_NOT_CONNECTED', message: 'порт не подключён' }), { status: 503 })) as unknown as typeof fetch;
    const client = new AppPortsClient({ baseUrl: 'http://core-ports:8090', token: 't', packageId: '@a/b', fetchFn });
    const error = await client.call('matrix-room-messaging', 'send', []).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppPortError);
    expect((error as AppPortError).notConnected).toBe(true);
    expect((error as AppPortError).status).toBe(503);
  });

  it('break: посредник не ответил — статус 0 и код недоступности', async () => {
    const fetchFn = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    const client = new AppPortsClient({ baseUrl: 'http://core-ports:8090', token: 't', packageId: '@a/b', fetchFn });
    await expect(client.call('p-x', 'm', [])).rejects.toMatchObject({ status: 0, code: 'APP_PORTS_UNREACHABLE' });
  });
});
