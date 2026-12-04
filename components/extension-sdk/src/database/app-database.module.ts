import { Global, Inject, Module, type DynamicModule, type OnModuleDestroy, type Provider } from '@nestjs/common';
import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { loadExtensionConfig } from '../config/extension-config';
import { LIVE_FEED_PORT, type IAppLiveFeed } from '../ports/extension-ports.module';
import { KYSELY } from './kysely';
import { LiveChangesPlugin, type LiveTable } from './live-changes.plugin';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Что приложение объявляет о своей базе. */
export interface AppDatabaseOptions {
  /**
   * Таблицы ленты изменений: запись в них шлёт сигнал живого обновления
   * порту ядра `liveFeed` (порт заявлен в манифесте). Без таблиц модуль
   * работает без плагина и без порта.
   */
  liveTables?: LiveTable[];
  /** Имя в журнале для сбоев сигнала. */
  name?: string;
}

/** Предел роли приложения на Postgres узла — 20 соединений; пулу хватает пяти. */
const POOL_SIZE = 5;

/**
 * Соединение с собственной базой приложения (`DATABASE_URL` от оркестратора)
 * под токеном `KYSELY`. Схему создали миграции при старте
 * (`runAppMigrations` в main.ts). Подключается один раз в корневом модуле.
 */
@Global()
@Module({})
export class AppDatabaseModule implements OnModuleDestroy {
  constructor(@Inject(KYSELY) private readonly db: Kysely<any>) {}

  static forRoot(options: AppDatabaseOptions = {}): DynamicModule {
    const tables = options.liveTables ?? [];
    const connect = (live: IAppLiveFeed | null): Kysely<any> => {
      const databaseUrl = loadExtensionConfig().databaseUrl;
      if (!databaseUrl) throw new Error('DATABASE_URL не задан: манифест запрашивает базу, узел её не выдал');
      return new Kysely<any>({
        dialect: new PostgresDialect({ pool: new Pool({ connectionString: databaseUrl, max: POOL_SIZE }) }),
        plugins: tables.length > 0 ? [new LiveChangesPlugin(tables, () => live, options.name)] : [],
      });
    };
    const provider: Provider =
      tables.length > 0
        ? { provide: KYSELY, inject: [LIVE_FEED_PORT], useFactory: (live: IAppLiveFeed) => connect(live) }
        : { provide: KYSELY, useFactory: () => connect(null) };
    return { module: AppDatabaseModule, global: true, providers: [provider], exports: [KYSELY] };
  }

  async onModuleDestroy(): Promise<void> {
    await this.db.destroy();
  }
}
