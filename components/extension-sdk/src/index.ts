/**
 * @coopenomics/extension-sdk
 *
 * SDK для разработки backend-расширений Apollo Federation v2 subgraph'ов
 * экосистемы цифрового кооператива.
 *
 * Контракт:
 *   - расширение = Nest-приложение, использующее `ExtensionFederationModule`
 *     и `ExtensionAuthModule` в корневом AppModule.
 *   - schema собирается через autoSchemaFile { federation: 2 }.
 *   - cross-extension references на core entity (Cooperator, Cooperative,
 *     Account) — через `SharedCooperator/SharedCooperative/SharedAccount`
 *     stub'ы (`@key + @external`).
 *   - пайщика по токену опознаёт ядро (`ExtensionAccessGuard`, порт
 *     `accessToken`); секрет ядра приложению не передаётся. Gateway
 *     forward'ит Authorization-header в subgraph.
 *   - порты ядра (`@coopenomics/innercoop`) приложение получает по сети через
 *     `ExtensionPortsModule`; набор портов заявлен в манифесте пакета.
 *   - healthcheck `GET /_health` обязателен — orchestrator опрашивает.
 *
 * См. подробнее: docs/epics/E10-federation-runtime.md в репо apps-catalog
 * и Architecture v3 в blago.
 */

export {
  ExtensionFederationModule,
  type ExtensionFederationOptions,
  FEDERATION_REMOTE_PORT_METHODS,
  FEDERATION_REMOTE_PORT_TOKENS,
  IntercoopPortsModule,
  federationClearingPort,
  federationRoutePort,
  federationSyncPort,
  type FederationRemotePortName,
  type IntercoopPortsModuleOptions,
  ALL_INTERCOOP_HOOK_METHODS,
  INTERCOOP_HOOKS_METADATA_KEY,
  INTERCOOP_HOOKS_PORT_NAME,
  IntercoopHooks,
  IntercoopHooksModule,
  getIntercoopHooksMetadata,
  intercoopHooksProvision,
  type IntercoopHooksDecoratorOptions,
  type IntercoopHooksModuleOptions,
} from './federation';

export {
  ExtensionAuthModule,
  type ExtensionAuthOptions,
} from './auth/extension-auth.module';
export { ExtensionJwtStrategy, type ExtensionJwtPayload } from './auth/extension-jwt.strategy';
export { ExtensionJwtAuthGuard } from './auth/extension-jwt.guard';

export { SharedCooperator } from './entities/shared-cooperator.entity';
export { SharedCooperative } from './entities/shared-cooperative.entity';
export { SharedAccount } from './entities/shared-account.entity';

export { HealthController } from './health/health.controller';

export {
  loadExtensionConfig,
  ExtensionConfigError,
  type ExtensionConfig,
} from './config/extension-config';
export { ExtensionAccessGuard, type ExtensionIdentity } from './auth/extension-access.guard';
export { CorePortsClient, CorePortError, type CorePortsClientOptions } from './ports/core-ports.client';
export {
  ExtensionPortsModule,
  BRANCH_CARD_REMOTE_PORT,
  LIVE_FEED_PORT,
  POWERS_OF_ATTORNEY_REMOTE_PORT,
  REMOTE_PORT_DATES,
  REMOTE_PORT_METHODS,
  REMOTE_PORT_TOKENS,
  remotePort,
  reviveDates,
  type AppLiveChange,
  type ExtensionPortsOptions,
  type IAppBranchCardRemote,
  type IAppLiveFeed,
  type IAppPowersOfAttorneyRemote,
  type RemotePortName,
} from './ports/extension-ports.module';

export {
  runAppMigrations,
  applyAppMigrations,
  readAppMigrations,
  migrationChecksum,
  AppMigrationError,
  type AppMigrationsOptions,
  type AppMigrationFile,
  type MigrationConnection,
} from './database/app-migrations';

export {
  runLegacyImport,
  applyLegacyImport,
  LegacyImportError,
  type LegacyImportOptions,
  type LegacyTableMapping,
  type LegacyTableInfo,
  type LegacyDataDescription,
  type LegacyImportedTable,
  type LegacyPortCall,
} from './database/legacy-import';

export {
  integrationSettings,
  type IntegrationService,
} from './ports/integration-settings';

export {
  BusReader,
  MemoryCursorStore,
  BUS_GAP_EVENT,
  parseBusEntry,
  type BusEvent,
  type BusGap,
  type BusCursorStore,
  type BusRedis,
  type BusReaderOptions,
  type StreamEntry,
} from './events/bus-reader';
export {
  ExtensionEventsModule,
  ExtensionEventsService,
  PostgresCursorStore,
  CORE_FORK_EVENT,
  deliveryOf,
  type CoreForkEvent,
  type ExtensionEventsOptions,
} from './events/extension-events.module';

// Порты приложений и секретные настройки (01.12.2026).
export { AppPortsClient, AppPortError, appPort, type AppPortsClientOptions } from './ports/app-ports.client';
export {
  AppPortsProviderModule,
  AppPortsProviderController,
  AppPortRefusal,
  type AppPortProvision,
  type AppPortsProviderOptions,
} from './ports/app-ports.provider';
export { AppSecrets, AppSecretsError, appInboundToken, appOutboundToken, appSecretsKey } from './secrets';

// Общий слой приложения каталога (04.12.2026, 487-50): отказ с кодом, журнал,
// права операций. Приложение объявляет только имя, таблицу прав и словарь.
export { AppError, DomainError, type AppErrorParams } from './app/app-error';
export { APP_LOGGER, AppLogger, appLoggerProvider, type AppLogMeta } from './app/app-logger';
export {
  APP_RIGHTS,
  SELF,
  CurrentUser,
  RequireRight,
  RightsGuard,
  hasRight,
  memberRolesOf,
  type AppRightsConfig,
  type IMonoAccount,
  type MemberRole,
  type OwnerSource,
  type RightRequirement,
  type RightsTable,
} from './app/app-rights';
export { AppPlatformModule, type AppPlatformOptions } from './app/app-platform.module';
export { AppRefusalFilter, appValidationPipe, refusalOf } from './app/app-refusals';
export { registerAppMessages, t, te, type AppMessages } from './app/app-messages';
