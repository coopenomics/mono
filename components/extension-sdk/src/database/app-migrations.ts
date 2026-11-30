/**
 * Миграции собственной базы приложения каталога (487-42).
 *
 * Базу и роль приложения заводит оркестратор узла и передаёт адрес в
 * `DATABASE_URL`. Схему внутри базы приложение создаёт само: файлы
 * `migrations/*.sql` лежат в его образе, а этот исполнитель при старте
 * контейнера применяет недостающие.
 *
 * Правила:
 * - порядок — по имени файла, поэтому имя начинается с номера или метки
 *   времени (`0001-tables.sql`, `1795546118217-greetings.sql`);
 * - каждый файл применяется в своей транзакции вместе с записью в журнале
 *   `app_schema_migrations`: файл либо применён целиком, либо не применён;
 * - применённый файл не меняется. Журнал хранит контрольную сумму, и
 *   изменённый файл останавливает запуск: иначе узлы разошлись бы схемами
 *   молча. Исправление — новым файлом;
 * - два контейнера одного приложения не применяют миграции одновременно:
 *   исполнитель берёт блокировку PostgreSQL на время применения.
 *
 * Расширения PostgreSQL файл миграции включает сам:
 * `CREATE EXTENSION IF NOT EXISTS "uuid-ossp";` — владельцу базы доступны
 * доверенные расширения, прочие PostgreSQL отклонит.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from 'pg';

/** Ключ блокировки применения миграций — одинаков у всех контейнеров приложения. */
const MIGRATION_LOCK_KEY = 487_042;

export interface AppMigrationsOptions {
  /** Адрес базы приложения (`DATABASE_URL`). */
  databaseUrl: string;
  /** Папка с файлами `*.sql`; по умолчанию `migrations` от рабочей папки процесса. */
  dir?: string;
  /** Вывод сообщений о применении; по умолчанию `console.log`. */
  log?: (message: string) => void;
}

/** Миграция, готовая к применению: имя файла, текст и контрольная сумма. */
export interface AppMigrationFile {
  name: string;
  sql: string;
  checksum: string;
}

/** Применённая миграция изменена или не применилась — запуск останавливается. */
export class AppMigrationError extends Error {
  constructor(message: string) {
    super(`[extension-sdk] ${message}`);
    this.name = 'AppMigrationError';
  }
}

export function migrationChecksum(sql: string): string {
  return createHash('sha256').update(sql).digest('hex');
}

/** Файлы миграций папки по порядку имён. Папки нет — миграций нет. */
export async function readAppMigrations(dir: string): Promise<AppMigrationFile[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (e) {
    // enum-literal: код ошибки файловой системы Node
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  const files = names.filter((name) => name.endsWith('.sql')).sort((a, b) => a.localeCompare(b, 'en'));
  return Promise.all(
    files.map(async (name) => {
      const sql = await readFile(join(dir, name), 'utf8');
      return { name, sql, checksum: migrationChecksum(sql) };
    }),
  );
}

/** Соединение с базой в объёме, нужном исполнителю. */
export interface MigrationConnection {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

/**
 * Применить недостающие миграции через открытое соединение. Возвращает имена
 * файлов, применённых этим вызовом.
 */
export async function applyAppMigrations(
  db: MigrationConnection,
  files: readonly AppMigrationFile[],
  log: (message: string) => void = console.log,
): Promise<string[]> {
  await db.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS "app_schema_migrations" (
      "name" character varying(255) NOT NULL PRIMARY KEY,
      "checksum" character(64) NOT NULL,
      "applied_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
    )`);
    const journal = await db.query('SELECT "name", "checksum" FROM "app_schema_migrations"');
    const applied = new Map<string, string>(journal.rows.map((row) => [String(row.name), String(row.checksum).trim()]));

    for (const file of files) {
      const checksum = applied.get(file.name);
      if (checksum !== undefined && checksum !== file.checksum) {
        throw new AppMigrationError(
          `миграция ${file.name} изменена после применения: исправление вносится новым файлом миграции`,
        );
      }
    }

    const done: string[] = [];
    for (const file of files) {
      if (applied.has(file.name)) continue;
      await db.query('BEGIN');
      try {
        await db.query(file.sql);
        await db.query('INSERT INTO "app_schema_migrations" ("name", "checksum") VALUES ($1, $2)', [file.name, file.checksum]);
        await db.query('COMMIT');
      } catch (e) {
        await db.query('ROLLBACK');
        throw new AppMigrationError(`миграция ${file.name} не применена: ${e instanceof Error ? e.message : String(e)}`);
      }
      log(`[extension-sdk] миграция применена: ${file.name}`);
      done.push(file.name);
    }
    return done;
  } finally {
    await db.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
  }
}

/**
 * Применить миграции приложения при старте — до подъёма Nest:
 *
 * ```ts
 * const cfg = loadExtensionConfig();
 * if (cfg.databaseUrl) await runAppMigrations({ databaseUrl: cfg.databaseUrl });
 * const app = await NestFactory.create(AppModule);
 * ```
 *
 * Отказ миграции бросает исключение: контейнер падает, оркестратор не видит
 * здорового приложения и оставляет прежнюю версию.
 */
export async function runAppMigrations(options: AppMigrationsOptions): Promise<string[]> {
  const log = options.log ?? console.log;
  const files = await readAppMigrations(options.dir ?? join(process.cwd(), 'migrations'));
  if (files.length === 0) return [];
  const client = new Client({ connectionString: options.databaseUrl });
  await client.connect();
  try {
    return await applyAppMigrations(client, files, log);
  } finally {
    await client.end();
  }
}
