// app.module.ts
// Первым — предусловие: расширения читают настройки контура уже при построении
// своих схем конфига, то есть раньше, чем выполнится любой код приложения.
import './config/platform-bootstrap';
// Словари ядра регистрируются до загрузки модулей: отказы и надписи
// переводятся уже при построении графа.
import './i18n';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { LocaleMiddleware } from './i18n/locale.middleware';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { GqlThrottlerGuard } from './infrastructure/graphql/gql-throttler.guard';
import { PrometheusModule } from '@willsoto/nestjs-prometheus';
import { PlatformMetricsModule } from '~/application/metrics/platform-metrics.module';

// Infrastructure modules
import { DatabaseModule } from './infrastructure/database/database.module';
import { GraphqlModule } from './infrastructure/graphql/graphql.module';
import config from '~/config/config';
import { BlockchainModule } from './infrastructure/blockchain/blockchain.module';
import { ForkRegistryModule } from './shared/sync/fork';
import { GeneratorInfrastructureModule } from './infrastructure/generator/generator.module';
import { RedisModule } from './infrastructure/redis/redis.module';
import { EventsInfrastructureModule } from './infrastructure/events/events.module';
import { FreeDecisionInfrastructureModule } from './infrastructure/free-decision/free-decision-infrastructure.module';
import { DecisionTrackingInfrastructureModule } from './infrastructure/decision-tracking/decision-tracking-infrastructure.module';
import { FileStorageInfrastructureModule } from './infrastructure/file-storage';

// Domain modules
import { AccountDomainModule } from './domain/account/account-domain.module';
import { AccountInfrastructureModule } from './infrastructure/account/account-infrastructure.module';
import { PaymentMethodInfrastructureModule } from './infrastructure/payment-method/payment-method-infrastructure.module';
import { ExtensionDomainModule } from './domain/extension/extension-domain.module';
import { SystemDomainModule } from './domain/system/system-domain.module';
import { BranchDomainModule } from './domain/branch/branch-domain.module';
import { DocumentDomainModule } from './domain/document/document.module';
import { FreeDecisionDomainModule } from './domain/free-decision/free-decision.module';
import { AgreementDomainModule } from './domain/agreement/agreement-domain.module';
import { ParticipantDomainModule } from './domain/participant/participant-domain.module';
import { AuthDomainModule } from './domain/auth/auth.module';
import { AuthV2Module } from './application/auth-v2/auth-v2.module';
import { AgendaDomainModule } from './domain/agenda/agenda-domain.module';
import { DesktopDomainModule } from './domain/desktop/desktop-domain.module';
import { MeetDomainModule } from './domain/meet/meet-domain.module';
import { VaultDomainModule } from './domain/vault/vault-domain.module';
import { LedgerDomainModule } from './domain/ledger/ledger-domain.module';
import { ProcessRegistryDomainModule } from './domain/process-registry/process-registry-domain.module';
import { ParserDomainModule } from './domain/parser/parser-domain.module';
import { SettingsInfrastructureModule } from './infrastructure/settings/settings-infrastructure.module';
import { RegistrationDomainModule } from './domain/registration/registration-domain.module';
import { OnboardingDomainModule } from './domain/onboarding/onboarding-domain.module';
import { DocumentApprovalDomainModule } from './domain/document-approval/document-approval-domain.module';
import { TokenDomainModule } from './domain/token/token-domain.module';
import { MutationLogDomainModule } from './domain/mutation-log/mutation-log-domain.module';

// Application modules
import { AccountModule } from './application/account/account.module';
import { AuthModule } from './application/auth/auth.module';
import { BranchModule } from './application/branch/branch.module';
import { LoggerModule } from './application/logger/logger-app.module';
import { PaymentMethodModule } from './application/payment-method/payment-method.module';
import { SystemModule } from './application/system/system.module';
import { AppStoreModule } from './application/appstore/appstore-app.module';
import { QueueModule } from './application/queue/queue-app.module';
import { DocumentModule } from './application/document/document.module';
import { RedisAppModule } from './application/redis/redis-app.module';
import { DecisionModule } from './application/free-decision/decision.module';
import { DecisionAuthorizeModule } from './application/decision/decision.module';
import { AgreementModule } from './application/agreement/agreement.module';
import { ParticipantModule } from './application/participant/participant.module';
import { AgendaModule } from './application/agenda/agenda.module';
import { DesktopModule } from './application/desktop/desktop.module';
import { SsrContextModule } from './application/ssr-context/ssr-context.module';
import { ExtensionGrantsModule } from './application/desktop/extension-grants.registry';
import { ExtensionGrantsFilterModule } from './application/desktop/extension-grants-filter.registry';
import { RoleAssignmentsRegistryModule } from './application/access-roles/role-assignments.registry';
import { AccessRolesModule } from './application/access-roles/access-roles.module';
import { MeetModule } from './application/meet/meet.module';
import { GatewayModule } from './application/gateway/gateway.module';
import { WalletModule } from './application/wallet/wallet.module';
import { ChainChangesModule } from './application/chain-changes/chain-changes.module';
import { NotificationModule } from './application/notification/notification.module';
import { NotificationCenterModule } from './application/notification-center/notification-center.module';
import { LedgerModule } from './application/ledger/ledger.module';
import { Ledger2Module } from './application/ledger2/ledger2.module';
import { BillingModule } from './application/billing/billing.module';
import { ProcessRegistryModule } from './application/process-registry/process-registry.module';
import { BlockchainExplorerModule } from './application/blockchain-explorer/blockchain-explorer.module';
import { ProviderModule } from './application/provider/provider.module';
import { UserModule } from './application/user/user.module';
import { TokenApplicationModule } from './application/token/token-application.module';
import { SettingsApplicationModule } from './application/settings/settings.module';
import { RegistrationModule } from './application/registration/registration.module';
import { MembershipExitModule } from './application/membership-exit/membership-exit.module';
import { OnboardingApplicationModule } from './application/onboarding/onboarding-application.module';
import { DocumentApprovalApplicationModule } from './application/document-approval/document-approval-application.module';
import { SearchModule } from './application/search/search.module';
import { GlobalSearchRegistryModule } from './application/search/global-search.registry';
import { OrganizationLookupRegistryModule } from './application/organization-lookup/organization-lookup.registry';
import { OrganizationLookupModule } from './application/organization-lookup/organization-lookup.module';
import { AddressLookupRegistryModule } from './application/address-lookup/address-lookup.registry';
import { AddressLookupModule } from './application/address-lookup/address-lookup.module';
import { SignedDocumentsModule } from './application/signed-documents/signed-documents.module';
import { IntercoopModule } from './application/intercoop/intercoop.module';
import { DataExportModule } from './application/data-export/data-export.module';
import { MutationLoggingInterceptor } from './application/common/interceptors/mutation-logging.interceptor';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true, // Чтобы .env был доступен глобально
    }),
    ScheduleModule.forRoot(), // @Cron / @Interval / @Timeout (Story 4.4 retention)
    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 50,
      },
    ]),
    ScheduleModule.forRoot(), // @Interval/@Cron — нужен outbox-worker'у Центра уведомлений
    // Prometheus pull-метрики (Story 9.11, NFR28): GET /metrics в Prometheus
    // exposition format + процессные метрики Node на глобальном реестре prom-client
    // (туда же пишут доменные счётчики AuthMetricsService и PlatformMetricsService).
    //
    // ВНИМАНИЕ ПРО ДОСТУП. Здесь раньше стояло, что доступ снаружи режет edge.
    // Это было неверно: 29.08.2026 проверено снаружи — https://<домен>/backend/metrics
    // отдавал 200 на всех четырёх активных кооперативах. Само приложение путь
    // никак не закрывает и закрывать не пытается; ограничение живёт в конфигурации
    // L7-маршрутизатора (playbooks: mono/templates/nginx/l7-external.conf,
    // mono/l7-metrics-guard.yaml — allow только адресу мониторинга и mesh-сети).
    // Если добавляете сюда метрику с данными кооператива — сначала убедитесь, что
    // на контуре этот локейшн раскатан.
    PrometheusModule.register({ defaultMetrics: { enabled: true } }),
    // Прикладные метрики кооператива: пайщики, кандидаты, заходы, очередь
    // уведомлений, состояние парсера. Модуль глобальный — его зовут точка
    // проверки JWT и тик NodeSyncHealthService.
    PlatformMetricsModule,
    // Infrastructure modules
    DatabaseModule,
    GraphqlModule,
    ForkRegistryModule,
    BlockchainModule,
    GeneratorInfrastructureModule,
    RedisModule,
    EventsInfrastructureModule,
    FreeDecisionInfrastructureModule,
    DecisionTrackingInfrastructureModule,
    FileStorageInfrastructureModule.forRoot({
      endpoint: config.file_storage.endpoint,
      accessKey: config.file_storage.access_key,
      secretKey: config.file_storage.secret_key,
      bucket: config.file_storage.bucket,
      signingSecret: config.file_storage.signing_secret,
      publicBaseUrl: config.file_storage.public_base_url,
    }),
    // Domain modules
    AuthDomainModule,
    AuthV2Module,
    RegistrationDomainModule,
    OnboardingDomainModule,
    DocumentApprovalDomainModule,
    AgendaDomainModule,
    AccountDomainModule,
    AccountInfrastructureModule,
    PaymentMethodInfrastructureModule,
    AgreementDomainModule,
    DesktopDomainModule,
    ExtensionDomainModule,
    SystemDomainModule,
    BranchDomainModule,
    DocumentDomainModule,
    FreeDecisionDomainModule,
    ParticipantDomainModule,
    MeetDomainModule,
    VaultDomainModule,
    LedgerDomainModule,
    ProcessRegistryDomainModule,
    ParserDomainModule,
    SettingsInfrastructureModule,
    TokenDomainModule,
    MutationLogDomainModule,
    // Application modules
    AccountModule,
    AgreementModule,
    AgendaModule,
    DecisionAuthorizeModule,
    AppStoreModule,
    AuthModule,
    ExtensionGrantsModule,
    ExtensionGrantsFilterModule,
    RoleAssignmentsRegistryModule,
    AccessRolesModule,
    GlobalSearchRegistryModule,
    OrganizationLookupRegistryModule,
    AddressLookupRegistryModule,
    DesktopModule,
    SsrContextModule,
    BranchModule,
    LoggerModule,
    PaymentMethodModule,
    QueueModule,
    RedisAppModule,
    SystemModule,
    DocumentModule,
    DecisionModule,
    ParticipantModule,
    MeetModule,
    GatewayModule,
    WalletModule,
    ChainChangesModule,
    NotificationModule,
    NotificationCenterModule,
    LedgerModule,
    Ledger2Module,
    // Single-Hub v5: BillingModule подключается ТОЛЬКО на Восходе-хабе
    // (BILLING_HUB_MODE=true). На спицах модуль не регистрируется —
    // ни GraphQL Billing.*, ни крон-сервис, ни provider-client.
    ...(process.env.BILLING_HUB_MODE === 'true' ? [BillingModule] : []),
    ProcessRegistryModule,
    BlockchainExplorerModule,
    ProviderModule,
    UserModule,
    TokenApplicationModule,
    SettingsApplicationModule,
    RegistrationModule,
    MembershipExitModule,
    OnboardingApplicationModule,
    DocumentApprovalApplicationModule,
    SearchModule,
    OrganizationLookupModule,
    AddressLookupModule,
    SignedDocumentsModule,
    IntercoopModule,
    DataExportModule,
  ],
  providers: [
    {
      provide: 'MutationLoggingInterceptor',
      useClass: MutationLoggingInterceptor,
    },
    // Ограничитель частоты для операций с `@Throttle`. Глобально — иначе его
    // пришлось бы вписывать в два десятка резолверов и забывать в новых; сам
    // guard пропускает всё, где лимит не объявлен явно.
    {
      provide: APP_GUARD,
      useClass: GqlThrottlerGuard,
    },
  ],
  exports: [],
})
export class AppModule implements NestModule {
  // Язык запроса — на весь запрос, до резолверов и валидации.
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(LocaleMiddleware).forRoutes('*');
  }
}
