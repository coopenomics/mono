/**
 * Своя база приложения на PostgreSQL узла (487-42): имя, пароль, команды
 * PostgreSQL и адрес для контейнера. Соединение подменено записью команд.
 */
import { appDatabaseName, appDatabasePassword, PostgresAppDatabase, type AdminQuery } from './app-database.impl';

const ADMIN = 'postgres://postgres:admin-pw@postgres:5432/coop?sslmode=disable';

/** Поддельный PostgreSQL: помнит команды, роли и базы. */
function fakePostgres(existing: { roles?: string[]; databases?: string[]; publicOpen?: string[]; loginRoles?: string[] } = {}) {
  const roles = new Set(existing.roles ?? []);
  const databases = new Set(existing.databases ?? []);
  // Базы ядра, куда PUBLIC пока входит, и роли узла с правом входа.
  const publicOpen = new Set(existing.publicOpen ?? []);
  const loginRoles = existing.loginRoles ?? [];
  const log: string[] = [];
  const query: AdminQuery = async (text, params) => {
    log.push(text);
    if (text.startsWith('SELECT datname FROM pg_database')) return { rows: [...publicOpen].map((datname) => ({ datname })) };
    if (text.startsWith('SELECT rolname FROM pg_roles')) return { rows: loginRoles.map((rolname) => ({ rolname })) };
    const revoke = /^REVOKE CONNECT, TEMPORARY ON DATABASE "([^"]+)" FROM PUBLIC/.exec(text);
    if (revoke) publicOpen.delete(revoke[1]);
    if (text.startsWith('SELECT 1 FROM pg_roles')) return { rows: roles.has(String(params?.[0])) ? [1] : [] };
    if (text.startsWith('SELECT 1 FROM pg_database')) return { rows: databases.has(String(params?.[0])) ? [1] : [] };
    const role = /^CREATE ROLE "([^"]+)"/.exec(text);
    if (role) {
      if (roles.has(role[1])) throw Object.assign(new Error('role exists'), { code: '42710' });
      roles.add(role[1]);
    }
    const db = /^CREATE DATABASE "([^"]+)"/.exec(text);
    if (db) {
      if (databases.has(db[1])) throw Object.assign(new Error('database exists'), { code: '42P04' });
      databases.add(db[1]);
    }
    return { rows: [] };
  };
  return { query, log, roles, databases, publicOpen };
}

describe('appDatabaseName', () => {
  it('happy: кооператив, издатель и пакет — в одном имени из [a-z0-9_]', () => {
    expect(appDatabaseName('@voskhod/greetings', 'partner1')).toBe('ext_partner1_voskhod_greetings');
    expect(appDatabaseName('@voskhod/my-app.v2', 'coop')).toBe('ext_coop_voskhod_my_app_v2');
  });

  it('side: одинаковое имя пакета у двух издателей — разные базы', () => {
    expect(appDatabaseName('@alpha/notes', 'coop')).not.toBe(appDatabaseName('@beta/notes', 'coop'));
  });

  it('side: узел не назван — имя без кооператива', () => {
    expect(appDatabaseName('@voskhod/greetings', '')).toBe('ext_voskhod_greetings');
  });

  it('break: длинное имя сокращается до 63 символов, два длинных имени не совпадают', () => {
    const a = appDatabaseName(`@voskhod/${'a'.repeat(80)}`, 'coop');
    const b = appDatabaseName(`@voskhod/${'a'.repeat(79)}b`, 'coop');
    expect(a.length).toBeLessThanOrEqual(63);
    expect(b.length).toBeLessThanOrEqual(63);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[a-z0-9_]+$/);
  });
});

describe('appDatabasePassword', () => {
  it('happy: тот же секрет и имя — тот же пароль; другой секрет — другой пароль', () => {
    expect(appDatabasePassword('s1', 'ext_a')).toBe(appDatabasePassword('s1', 'ext_a'));
    expect(appDatabasePassword('s1', 'ext_a')).not.toBe(appDatabasePassword('s2', 'ext_a'));
    expect(appDatabasePassword('s1', 'ext_a')).not.toBe(appDatabasePassword('s1', 'ext_b'));
    expect(appDatabasePassword('s1', 'ext_a')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('PostgresAppDatabase', () => {
  const NAME = 'ext_voskhod_voskhod_greetings';
  const build = (pg: ReturnType<typeof fakePostgres>, appHost?: string) =>
    new PostgresAppDatabase({ adminUrl: ADMIN, appHost, secret: 'node-secret', coopname: 'voskhod', query: pg.query });

  it('happy: первая установка — роль без привилегий, база во владении роли, вход закрыт для прочих', async () => {
    const pg = fakePostgres();
    const url = await build(pg).ensure('@voskhod/greetings');

    expect(pg.roles.has(NAME)).toBe(true);
    expect(pg.databases.has(NAME)).toBe(true);
    const createRole = pg.log.find((q) => q.startsWith('CREATE ROLE')) ?? '';
    for (const flag of ['NOSUPERUSER', 'NOCREATEDB', 'NOCREATEROLE', 'NOREPLICATION', 'NOBYPASSRLS', 'CONNECTION LIMIT 20']) {
      expect(createRole).toContain(flag);
    }
    expect(pg.log).toContain(`CREATE DATABASE "${NAME}" OWNER "${NAME}"`);
    expect(pg.log).toContain(`REVOKE ALL ON DATABASE "${NAME}" FROM PUBLIC`);

    const parsed = new URL(url);
    expect(parsed.username).toBe(NAME);
    expect(parsed.password).toBe(appDatabasePassword('node-secret', NAME));
    expect(parsed.pathname).toBe(`/${NAME}`);
    expect(parsed.host).toBe('postgres:5432');
    // Параметры соединения администратора переходят приложению.
    expect(parsed.searchParams.get('sslmode')).toBe('disable');
  });

  it('happy: повторная установка — база и роль не создаются заново, пароль выставлен, адрес тот же', async () => {
    const pg = fakePostgres();
    const first = await build(pg).ensure('@voskhod/greetings');
    pg.log.length = 0;
    const second = await build(pg).ensure('@voskhod/greetings');
    expect(second).toBe(first);
    expect(pg.log.some((q) => q.startsWith('CREATE'))).toBe(false);
    expect(pg.log.some((q) => q.startsWith(`ALTER ROLE "${NAME}" WITH LOGIN PASSWORD`))).toBe(true);
  });

  // Решение владельца 30.11.2026: базы приложений в PostgreSQL узла, рядом с ядром.
  it('happy: вход PUBLIC в базы ядра закрыт, роли узла сохраняют вход явным правом', async () => {
    const pg = fakePostgres({ publicOpen: ['voskhod', 'postgres'], loginRoles: ['parser'] });
    await build(pg).ensure('@voskhod/greetings');
    expect(pg.publicOpen.size).toBe(0);
    for (const db of ['voskhod', 'postgres']) {
      const grant = pg.log.indexOf(`GRANT CONNECT, TEMPORARY ON DATABASE "${db}" TO "parser"`);
      const revoke = pg.log.indexOf(`REVOKE CONNECT, TEMPORARY ON DATABASE "${db}" FROM PUBLIC`);
      // Сначала явное право роли узла, затем отзыв у PUBLIC: окна без входа нет.
      expect(grant).toBeGreaterThan(-1);
      expect(revoke).toBeGreaterThan(grant);
    }
    // Отбор баз и ролей исключает базы и роли приложений.
    expect(pg.log.find((q) => q.startsWith('SELECT datname'))).toContain("NOT LIKE 'ext\\_%'");
    expect(pg.log.find((q) => q.startsWith('SELECT rolname'))).toContain("NOT LIKE 'ext\\_%'");
  });

  it('side: базы ядра уже закрыты — повторная выдача прав не выдаёт и не отзывает', async () => {
    const pg = fakePostgres({ loginRoles: ['parser'] });
    await build(pg).ensure('@voskhod/greetings');
    expect(pg.log.some((q) => q.startsWith('SELECT rolname'))).toBe(false);
    expect(pg.log.some((q) => q.includes('FROM PUBLIC') && !q.includes(NAME))).toBe(false);
  });

  it('side: имя базы узла с кавычкой экранируется', async () => {
    const pg = fakePostgres({ publicOpen: ['we"ird'], loginRoles: [] });
    await build(pg).ensure('@voskhod/greetings');
    expect(pg.log).toContain('REVOKE CONNECT, TEMPORARY ON DATABASE "we""ird" FROM PUBLIC');
  });

  it('side: приложение видит PostgreSQL по другому адресу — хост из APPS_DB_HOST', async () => {
    const url = await build(fakePostgres(), 'apps-postgres:5432').ensure('@voskhod/greetings');
    expect(new URL(url).host).toBe('apps-postgres:5432');
  });

  it('side: роль и база созданы параллельным вызовом между проверкой и созданием — отказ «уже есть» не роняет установку', async () => {
    const pg = fakePostgres();
    const racing: AdminQuery = async (text, params) => {
      // Проверка не видит объектов, а создание натыкается на них.
      if (text.startsWith('SELECT 1')) return { rows: [] };
      return pg.query(text, params);
    };
    pg.roles.add(NAME);
    pg.databases.add(NAME);
    const db = new PostgresAppDatabase({ adminUrl: ADMIN, secret: 'node-secret', coopname: 'voskhod', query: racing });
    await expect(db.ensure('@voskhod/greetings')).resolves.toContain(NAME);
  });

  it('break: прочий отказ PostgreSQL — ошибка доходит до установки', async () => {
    const denied: AdminQuery = async (text) => {
      if (text.startsWith('CREATE ROLE')) throw Object.assign(new Error('permission denied to create role'), { code: '42501' });
      return { rows: [] };
    };
    const db = new PostgresAppDatabase({ adminUrl: ADMIN, secret: 'node-secret', coopname: 'voskhod', query: denied });
    await expect(db.ensure('@voskhod/greetings')).rejects.toThrow(/permission denied/);
  });
});
