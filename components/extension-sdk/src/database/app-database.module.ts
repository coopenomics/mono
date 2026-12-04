import { Global, Inject, Module, type DynamicModule, type OnModuleDestroy, type Provider } from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { loadExtensionConfig } from '../config/extension-config';
import { LIVE_FEED_PORT, type IAppLiveFeed } from '../ports/extension-ports.module';
import { KYSELY } from './kysely';
import { LiveChangesPlugin, liveChangeSink, type LiveTables } from './live-changes.plugin';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Пул соединений с базой приложения — для кода, которому нужен готовый SQL мимо Kysely. */
export const APP_PG_POOL = Symbol.for('ExtensionSdk.AppPgPool');

/** Что приложение объявляет о своей базе. */
export interface AppDatabaseOptions {
  /**
   * Таблицы ленты изменений: запись в них шлёт сигнал живого обновления
   * порту ядра `liveFeed` (порт заявлен в манифесте). Список — либо поиск по
   * имени, если приложение объявляет таблицы при подъёме модулей. Без таблиц
   * модуль работает без плагина и без порта.
   */
  liveTables?: LiveTables;
  /** Имя в журнале для сбоев сигнала. */
  name?: string;
  /** Размер пула; предел роли приложения на Postgres узла — 20 соединений. */
  poolSize?: number;
}

const DEFAULT_POOL_SIZE = 5;

/** Пул к базе приложения. Обрыв простаивающего соединения пул восстанавливает сам. */
export function createAppPool(databaseUrl: string, max = DEFAULT_POOL_SIZE): Pool {
  const pool = new Pool({ connectionString: databaseUrl, max });
  // Без слушателя обрыв простаивающего соединения Node превращает в падение процесса.
  pool.on('error', () => undefined);
  return pool;
}

/** Первичные ключи таблиц текущей схемы: по ним плагин ленты собирает ключ строки. */
export async function loadPrimaryKeys(pool: Pool): Promise<Map<string, string[]>> {
  const result = await pool.query<{ table_name: string; column_name: string }>(
    `SELECT kcu.table_name, kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = current_schema()
      ORDER BY kcu.table_name, kcu.ordinal_position`,
  );
  const keys = new Map<string, string[]>();
  for (const row of result.rows) keys.set(row.table_name, [...(keys.get(row.table_name) ?? []), row.column_name]);
  return keys;
}

function hasLiveTables(tables: LiveTables | undefined): tables is LiveTables {
  return typeof tables === 'function' || (Array.isArray(tables) && tables.length > 0);
}

/**
 * Соединение с собственной базой приложения (`DATABASE_URL` от оркестратора)
 * под токеном `KYSELY` и пул под `APP_PG_POOL`. Схему создали миграции при
 * старте (`runAppMigrations` в main.ts) — поэтому первичные ключи таблиц
 * ленты читаются из схемы при подъёме. Сигналы ленты по записи внутри
 * `inTransaction` публикуются после фиксации. Подключается один раз в
 * корневом модуле.
 */
@Global()
@Module({})
export class AppDatabaseModule implements OnModuleDestroy {
  constructor(@Inject(KYSELY) private readonly db: Kysely<any>) {}

  static forRoot(options: AppDatabaseOptions = {}): DynamicModule {
    const tables = options.liveTables;
    const pool: Provider = {
      provide: APP_PG_POOL,
      useFactory: () => {
        const databaseUrl = loadExtensionConfig().databaseUrl;
        if (!databaseUrl) throw new Error('DATABASE_URL не задан: манифест запрашивает базу, узел её не выдал');
        return createAppPool(databaseUrl, options.poolSize);
      },
    };
    const kysely: Provider = hasLiveTables(tables)
      ? {
          provide: KYSELY,
          inject: [APP_PG_POOL, LIVE_FEED_PORT],
          useFactory: async (pg: Pool, live: IAppLiveFeed) => {
            const keys = await loadPrimaryKeys(pg);
            const plugin = new LiveChangesPlugin(tables, liveChangeSink(tables, () => live, options.name), (table) => keys.get(table) ?? ['id']);
            return new Kysely<any>({ dialect: new PostgresDialect({ pool: pg }), plugins: [plugin] });
          },
        }
      : { provide: KYSELY, inject: [APP_PG_POOL], useFactory: (pg: Pool) => new Kysely<any>({ dialect: new PostgresDialect({ pool: pg }) }) };
    return { module: AppDatabaseModule, global: true, providers: [pool, kysely], exports: [KYSELY, APP_PG_POOL] };
  }

  /** Kysely закрывает и пул: диалект владеет им. */
  async onModuleDestroy(): Promise<void> {
    await this.db.destroy();
  }
}
