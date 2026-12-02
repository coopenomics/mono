import type { ColumnType, Generated } from 'kysely';

/** Время с умолчанием `now()` в базе: при вставке необязательно. */
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;

/**
 * Регистр subgraph'ов кооператива. Apollo Gateway читает активные записи и
 * пересобирает supergraph.
 *
 * package_id — `@scope/name` пакета каталога (для ядра — `core@coopback`);
 * url — адрес субграфа внутри docker-сети; active — участвует ли субграф в
 * supergraph (false — расширение снято).
 */
export interface SubgraphRegistryTable {
  package_id: string;
  version: string;
  url: string;
  active: Generated<boolean>;
  health_status: Generated<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

/** Учёт применённых миграций схемы оркестратора. */
export interface OrchestratorSchemaMigrationsTable {
  name: string;
  applied_at: Timestamp;
}

/**
 * Приложения, выключенные председателем (487-42, 01.12.2026): контейнер
 * остановлен, схема снята со шлюза. Наблюдатель их не переустанавливает и
 * не обновляет, пока председатель не включит приложение снова.
 */
export interface StoppedAppsTable {
  package_id: string;
  stopped_at: Timestamp;
}

/**
 * Порты приложений (01.12.2026): какие порты приложение даёт (`provides`)
 * и какими пользуется (`uses`) — из манифеста установленной версии; адрес,
 * по которому посредник вызывает приложение-поставщика.
 */
export interface AppPortsTable {
  package_id: string;
  provides: string[];
  uses: string[];
  base_url: string;
  public_paths: string[];
  updated_at: Timestamp;
}

export interface OrchestratorDB {
  subgraph_registry: SubgraphRegistryTable;
  orchestrator_schema_migrations: OrchestratorSchemaMigrationsTable;
  stopped_apps: StoppedAppsTable;
  app_ports: AppPortsTable;
}
