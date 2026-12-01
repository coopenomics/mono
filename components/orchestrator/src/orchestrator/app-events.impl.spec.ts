/**
 * Роль Redis приложения для шины событий узла (487-42): команда ACL, имена
 * потоков, адрес для контейнера. Соединение подменено записью команд.
 */
import { RedisAppEvents, appEventsPassword, type RedisAdminCall } from './app-events.impl';
import { eventTopicsOf } from './ports';

const ADMIN = 'redis://:admin-pw@redis:6379';
const ROLE = 'ext_voskhod_voskhod_greetings';

function harness(appHost?: string) {
  const commands: string[][] = [];
  const call: RedisAdminCall = async (command, ...args) => {
    commands.push([command, ...args]);
    return 'OK';
  };
  return { commands, events: new RedisAppEvents({ adminUrl: ADMIN, appHost, secret: 'node-secret', coopname: 'voskhod', call }) };
}

describe('eventTopicsOf', () => {
  it('happy: темы шины берутся из заявки портов манифеста', () => {
    expect(eventTopicsOf(['account', 'events.chain', 'notification', 'events.core'])).toEqual(['chain', 'core']);
  });

  it('side: заявка без тем и пустая заявка — тем нет', () => {
    expect(eventTopicsOf(['account'])).toEqual([]);
    expect(eventTopicsOf(undefined)).toEqual([]);
  });
});

describe('RedisAppEvents', () => {
  it('happy: роль читает только потоки заявленных тем и только командами чтения', async () => {
    const h = harness();
    const env = await h.events.ensure('@voskhod/greetings', ['core']);
    const [command, sub, role, ...rules] = h.commands[0];
    expect([command, sub, role]).toEqual(['ACL', 'SETUSER', ROLE]);
    // Прежние права стираются: тема, снятая из манифеста, закрывается.
    expect(rules[0]).toBe('reset');
    expect(rules).toContain('on');
    expect(rules).toContain(`>${appEventsPassword('node-secret', ROLE)}`);
    expect(rules.filter((rule) => rule.includes('~'))).toEqual(['%R~bus:voskhod:core']);
    expect(rules.filter((rule) => rule.startsWith('+'))).toEqual(['+xread', '+xrange', '+xrevrange', '+xlen', '+ping']);
    // Записи в поток и доступа ко всем ключам у роли нет.
    expect(rules.join(' ')).not.toMatch(/xadd|allkeys|~\*|\+@all/);

    expect(env.EVENTS_STREAM_PREFIX).toBe('bus:voskhod:');
    expect(env.EVENTS_TOPICS).toBe('core');
    const url = new URL(env.EVENTS_REDIS_URL);
    expect(url.username).toBe(ROLE);
    expect(url.password).toBe(appEventsPassword('node-secret', ROLE));
    expect(url.host).toBe('redis:6379');
  });

  it('happy: повторный вызов даёт тот же адрес — работающий контейнер не теряет вход', async () => {
    const h = harness();
    const first = await h.events.ensure('@voskhod/greetings', ['chain', 'core']);
    const second = await h.events.ensure('@voskhod/greetings', ['chain', 'core']);
    expect(second).toEqual(first);
    expect(h.commands[1]).toEqual(h.commands[0]);
  });

  it('side: приложение видит Redis по другому адресу — хост из APPS_REDIS_HOST', async () => {
    const env = await harness('apps-redis:6379').events.ensure('@voskhod/greetings', ['chain']);
    expect(new URL(env.EVENTS_REDIS_URL).host).toBe('apps-redis:6379');
  });

  it('break: темы нет в перечне шины — роль не заводится', async () => {
    const h = harness();
    await expect(h.events.ensure('@voskhod/greetings', ['core', 'sessions'])).rejects.toThrow(/sessions/);
    expect(h.commands).toEqual([]);
  });

  it('happy: снятие приложения стирает роль', async () => {
    const h = harness();
    await h.events.revoke('@voskhod/greetings');
    expect(h.commands).toEqual([['ACL', 'DELUSER', ROLE]]);
  });
});
