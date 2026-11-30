/**
 * Роль Redis приложения каталога для шины событий узла (487-42).
 *
 * Шина — потоки Redis узла `bus:<кооператив>:<тема>`, издаёт их ядро.
 * Приложение читает потоки своей ролью: только чтение (`XREAD`, `XRANGE`,
 * `XLEN`) и только ключи заявленных тем. Ключи ядра — сессии, очереди,
 * поток parser2 — роли недоступны, писать в шину она не может.
 *
 * Пароль роли не хранится: он выводится из секрета узла и имени роли
 * (HMAC-SHA256), как пароль базы приложения.
 *
 * Роли Redis живут в его памяти: после перезапуска Redis их нет. Поэтому
 * оркестратор повторяет `ensure` по расписанию для установленных приложений
 * (см. AppEventsRefresher); приложение до этого получает отказ входа и
 * повторяет подключение.
 */
import { createHmac } from 'node:crypto';
import Redis from 'ioredis';
import { appDatabaseName } from './app-database.impl';
import type { AppEventsPort } from './ports';

/** Темы шины, открытые приложениям, — зеркало каталога ядра (`events.*`). */
export const BUS_TOPICS: ReadonlySet<string> = new Set(['chain', 'core']);

/** Команды роли приложения: чтение потоков и служебные команды клиента. */
const ROLE_COMMANDS = ['+xread', '+xrange', '+xrevrange', '+xlen', '+ping'];

/** Пароль роли Redis пакета: одинаков при каждом вызове с тем же секретом узла. */
export function appEventsPassword(secret: string, role: string): string {
  return createHmac('sha256', secret).update(`apps-redis:${role}`).digest('hex');
}

/** Выполнение команды Redis от имени администратора узла. */
export type RedisAdminCall = (command: string, ...args: string[]) => Promise<unknown>;

export interface RedisAppEventsOptions {
  /** Адрес Redis узла с правом вести роли (`APPS_REDIS_ADMIN_URL`). */
  adminUrl: string;
  /** Адрес Redis, который видит контейнер приложения, `host:port` (`APPS_REDIS_HOST`). */
  appHost?: string;
  /** Секрет узла (`SERVER_SECRET`): из него выводятся пароли ролей. */
  secret: string;
  /** Кооператив узла: входит в имя роли и в имена потоков. */
  coopname: string;
  /** Подмена соединения в тестах. */
  call?: RedisAdminCall;
}

export class RedisAppEvents implements AppEventsPort {
  private client: Redis | null = null;

  constructor(private readonly opts: RedisAppEventsOptions) {}

  async ensure(packageId: string, topics: string[]): Promise<Record<string, string>> {
    const unknown = topics.filter((topic) => !BUS_TOPICS.has(topic));
    if (unknown.length > 0) throw new Error(`тем шины событий нет: ${unknown.join(', ')}`);
    const role = appDatabaseName(packageId, this.opts.coopname);
    const password = appEventsPassword(this.opts.secret, role);
    const prefix = `bus:${this.opts.coopname}:`;
    // `reset` стирает прежние права роли: снятая из манифеста тема закрывается.
    // `%R~` — ключ только на чтение (Redis 7+).
    await this.call(
      'ACL',
      'SETUSER',
      role,
      'reset',
      'on',
      `>${password}`,
      ...topics.map((topic) => `%R~${prefix}${topic}`),
      ...ROLE_COMMANDS,
    );
    return {
      EVENTS_REDIS_URL: this.appUrl(role, password),
      EVENTS_STREAM_PREFIX: prefix,
      EVENTS_TOPICS: topics.join(','),
    };
  }

  async revoke(packageId: string): Promise<void> {
    await this.call('ACL', 'DELUSER', appDatabaseName(packageId, this.opts.coopname));
  }

  /** Адрес Redis для контейнера: роль пакета, хост — как его видит приложение. */
  private appUrl(role: string, password: string): string {
    const url = new URL(this.opts.adminUrl);
    url.username = role;
    url.password = password;
    if (this.opts.appHost) url.host = this.opts.appHost;
    return url.toString();
  }

  private call(command: string, ...args: string[]): Promise<unknown> {
    if (this.opts.call) return this.opts.call(command, ...args);
    if (!this.client) {
      this.client = new Redis(this.opts.adminUrl, { lazyConnect: false, maxRetriesPerRequest: 2 });
      // Обрыв соединения клиент восстанавливает сам; без слушателя Node уронил бы процесс.
      // eslint-disable-next-line no-console
      this.client.on('error', (error) => console.warn(`[orchestrator] redis шины приложений: ${error.message}`));
    }
    return this.client.call(command, ...args);
  }
}
