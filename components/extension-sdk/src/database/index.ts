/**
 * Слой базы приложения на Kysely: соединение, шлюз таблицы, условия отбора,
 * транзакции, готовые фрагменты SQL (487-42).
 *
 * Один экземпляр на всю экосистему: им пользуются расширения ядра (через
 * `@coopenomics/extension-kit`, который реэкспортирует этот подпуть) и
 * приложения каталога в своих контейнерах. До 30.11.2026 слой жил в
 * extension-kit и в контейнер приложения не попадал.
 */
export * from './kysely';
export * from './table-store';
export * from './transaction';
export * from './sql-builder';
export * from './relations';
export { LiveChangesPlugin, changeOf, liveChangeSink, liveTableLookup, type LiveTable, type LiveTables, type LiveChangeSink } from './live-changes.plugin';
export { AppDatabaseModule, APP_PG_POOL, createAppPool, loadPrimaryKeys, type AppDatabaseOptions } from './app-database.module';
