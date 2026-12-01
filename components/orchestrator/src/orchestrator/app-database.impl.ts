/**
 * Собственная база приложения каталога на PostgreSQL узла (487-42).
 *
 * Модель: одна база и одна роль на пакет, имя у них общее —
 * `ext_<кооператив>_<издатель>_<пакет>`. Роль владеет своей базой и ничем
 * больше: без суперпользователя, без права создавать базы и роли, вход в
 * базу закрыт для всех прочих ролей (`REVOKE ... FROM PUBLIC`). Схему внутри
 * базы приложение создаёт само, своими миграциями при старте контейнера.
 *
 * Расширения PostgreSQL оркестратор не включает. С версии 13 владелец базы сам
 * включает «доверенные» расширения (`uuid-ossp`, `pgcrypto`, `pg_trgm`,
 * `citext` и др.) командой `CREATE EXTENSION` в своей миграции, а прочие
 * PostgreSQL отклоняет без суперпользователя. Перечень безопасных расширений
 * держит сама СУБД, своего списка здесь нет.
 *
 * Базы приложений живут в PostgreSQL узла рядом с базами ядра (решение
 * владельца 30.11.2026: один экземпляр СУБД, без отдельного контейнера). По
 * умолчанию PostgreSQL разрешает вход в любую базу всем ролям (PUBLIC), и
 * роль приложения входила в базу ядра: данные закрыты правами таблиц, но
 * каталог объектов и функции видны. Поэтому при выдаче базы оркестратор
 * закрывает вход PUBLIC во все базы, кроме баз приложений и шаблонов. Роли
 * узла, которые входили в базу через PUBLIC, перед этим получают право входа
 * явно и работают как прежде. Роль, заведённая на узле позже, право входа
 * в базу ядра получает явно (`GRANT CONNECT`).
 *
 * Пароль роли не хранится: он выводится из секрета узла и имени базы
 * (HMAC-SHA256). Поэтому повторная установка и перезапуск оркестратора
 * получают тот же пароль без таблицы паролей. Смена секрета узла
 * меняет пароль при следующем пересоздании контейнера — пароль выставляется
 * заново при каждой выдаче адреса.
 */
import { createHash, createHmac } from 'node:crypto';
import { Client } from 'pg';
import type { AppDatabasePort } from './ports';

/** Предел длины имени в PostgreSQL (NAMEDATALEN − 1). */
const PG_NAME_LIMIT = 63;

/** Предел одновременных соединений роли: приложение не выберет все соединения узла. */
const CONNECTION_LIMIT = 20;

/**
 * Имя базы и роли пакета на узле: `@voskhod/greetings` у кооператива
 * `partner1` → `ext_partner1_voskhod_greetings`. Издатель входит в имя: два
 * издателя вправе выпустить пакеты с одинаковым именем. Длинное имя
 * сокращается с хвостом из хэша полного имени, чтобы сокращения не совпали.
 */
export function appDatabaseName(packageId: string, coopname: string): string {
  const pkg = packageId.replace(/^@/, '').replace('/', '_');
  const full = ['ext', coopname, pkg].filter((part) => part.length > 0).join('_');
  const safe = full.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  if (safe.length <= PG_NAME_LIMIT) return safe;
  const tail = createHash('sha256').update(safe).digest('hex').slice(0, 8);
  return `${safe.slice(0, PG_NAME_LIMIT - tail.length - 1)}_${tail}`;
}

/** Пароль роли пакета: одинаков при каждом вызове с тем же секретом узла. */
export function appDatabasePassword(secret: string, name: string): string {
  return createHmac('sha256', secret).update(`apps-db:${name}`).digest('hex');
}

/** Выполнение запроса от имени администратора PostgreSQL узла. */
export type AdminQuery = (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;

export interface PostgresAppDatabaseOptions {
  /**
   * Адрес PostgreSQL с правами создавать роли и базы
   * (`APPS_DB_ADMIN_URL`; по умолчанию — `DATABASE_URL` оркестратора).
   */
  adminUrl: string;
  /**
   * Адрес PostgreSQL, который видит контейнер приложения, `host:port`
   * (`APPS_DB_HOST`). Не задан — тот же, что у администратора: на узле с
   * закрытой сетью приложений это разные адреса.
   */
  appHost?: string;
  /** Секрет узла (`SERVER_SECRET`): из него выводятся пароли ролей. */
  secret: string;
  /** Кооператив узла: входит в имя базы. */
  coopname: string;
  /** Подмена соединения в тестах. */
  query?: AdminQuery;
}

/** Код PostgreSQL: объект уже есть (роль или база создана параллельным вызовом). */
/** Имя объекта PostgreSQL в кавычках: имена баз и ролей узла задаёт не оркестратор. */
function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

const DUPLICATE_CODES = new Set(['42710', '42P04']);

function isDuplicate(error: unknown): boolean {
  return typeof (error as { code?: unknown })?.code === 'string' && DUPLICATE_CODES.has((error as { code: string }).code);
}

export class PostgresAppDatabase implements AppDatabasePort {
  constructor(private readonly opts: PostgresAppDatabaseOptions) {}

  async ensure(packageId: string): Promise<string> {
    const name = appDatabaseName(packageId, this.opts.coopname);
    const password = appDatabasePassword(this.opts.secret, name);
    // Имя состоит из [a-z0-9_], пароль — из шестнадцатеричных цифр: в тексте
    // команды они безопасны. DDL PostgreSQL параметров не принимает.
    const ident = `"${name}"`;

    await this.withAdmin(async (query) => {
      const role = await query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name]);
      if (role.rows.length === 0) {
        await this.tolerateDuplicate(() =>
          query(
            `CREATE ROLE ${ident} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS ` +
              `CONNECTION LIMIT ${CONNECTION_LIMIT} PASSWORD '${password}'`,
          ),
        );
      }
      // Пароль выставляется и у существующей роли: секрет узла мог смениться.
      await query(`ALTER ROLE ${ident} WITH LOGIN PASSWORD '${password}'`);

      const database = await query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
      if (database.rows.length === 0) {
        await this.tolerateDuplicate(() => query(`CREATE DATABASE ${ident} OWNER ${ident}`));
      }
      // Вход в базу — только её роли. Остальные приложения узла, даже зная
      // имя базы, в неё не войдут.
      await query(`REVOKE ALL ON DATABASE ${ident} FROM PUBLIC`);
      await query(`GRANT CONNECT, CREATE, TEMPORARY ON DATABASE ${ident} TO ${ident}`);
      await this.closeCoreDatabases(query);
    });

    return this.appUrl(name, password);
  }

  /**
   * Закрыть вход PUBLIC в базы ядра узла. Повторный вызов ничего не делает:
   * базы, где PUBLIC уже не входит, отбираются запросом и не трогаются.
   */
  private async closeCoreDatabases(query: AdminQuery): Promise<void> {
    const open = await query(
      `SELECT datname FROM pg_database
        WHERE datallowconn AND NOT datistemplate AND datname NOT LIKE 'ext\\_%'
          AND has_database_privilege('public', datname, 'CONNECT')`,
    );
    if (open.rows.length === 0) return;
    // Роли узла, которые входили через PUBLIC: вход им выдаётся явно.
    // Суперпользователь и владелец базы входят без явного права, служебные роли
    // PostgreSQL (pg_*) не входят, роли приложений (ext_*) входа не получают.
    const roles = await query(
      `SELECT rolname FROM pg_roles
        WHERE rolcanlogin AND NOT rolsuper AND rolname NOT LIKE 'pg\\_%' AND rolname NOT LIKE 'ext\\_%'`,
    );
    for (const row of open.rows as Array<{ datname: string }>) {
      const db = quoteIdent(row.datname);
      for (const role of roles.rows as Array<{ rolname: string }>) {
        await query(`GRANT CONNECT, TEMPORARY ON DATABASE ${db} TO ${quoteIdent(role.rolname)}`);
      }
      await query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${db} FROM PUBLIC`);
    }
  }

  /** Адрес базы для контейнера: роль и база пакета, хост — как его видит приложение. */
  private appUrl(name: string, password: string): string {
    const url = new URL(this.opts.adminUrl);
    url.username = name;
    url.password = password;
    url.pathname = `/${name}`;
    if (this.opts.appHost) url.host = this.opts.appHost;
    return url.toString();
  }

  private async tolerateDuplicate(run: () => Promise<unknown>): Promise<void> {
    try {
      await run();
    } catch (error) {
      if (!isDuplicate(error)) throw error;
    }
  }

  private async withAdmin(work: (query: AdminQuery) => Promise<void>): Promise<void> {
    if (this.opts.query) return work(this.opts.query);
    // Выдача базы редкая (установка и смена версии): своё соединение на
    // вызов, без пула. `CREATE DATABASE` вне транзакции — Client, не Pool.query в BEGIN.
    const client = new Client({ connectionString: this.opts.adminUrl });
    await client.connect();
    try {
      await work((text, params) => client.query(text, params as unknown[] | undefined));
    } finally {
      await client.end();
    }
  }
}
