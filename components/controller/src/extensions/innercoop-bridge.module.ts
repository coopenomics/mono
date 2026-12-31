import { Global, Module, Scope } from '@nestjs/common';
import {
  CANDIDATE_PORT,
  CHAIN_PORT,
  CHAIN_RESOURCES_PORT,
  PROVIDER_TARIFF_PORT,
  PROVIDER_APPS_PORT,
  CHAIRMAN_APPROVALS_PORT,
  POWERS_OF_ATTORNEY_PORT,
  APP_POWERS_OF_ATTORNEY_PORT,
  APP_BRANCH_CARD_PORT,
  CHAIN_DELTA_WAIT_PORT,
  CHAIN_CHANGES_PORT,
  ACCOUNT_PORT,
  AGREEMENT_CATALOG_PORT,
  BRANCH_PORT,
  ACCESS_TOKEN_PORT,
  COOPERATIVE_VARS_PORT,
  COUNCIL_PORT,
  DECISION_TRACKING_PORT,
  DESKTOP_GRANTS_REGISTRY_PORT,
  DESKTOP_GRANTS_FILTER_REGISTRY_PORT,
  REGISTRATION_OFFER_FILTER_REGISTRY_PORT,
  ROLE_ASSIGNMENTS_PORT,
  ACCOUNTING_REGISTRY_PORT,
  GLOBAL_SEARCH_REGISTRY_PORT,
  ORGANIZATION_LOOKUP_REGISTRY_PORT,
  ADDRESS_LOOKUP_REGISTRY_PORT,
  DOCUMENT_PORT,
  EXPENSE_CHASSIS_PORT,
  SOVIET_ROBOT_PORT,
  EXTENSION_CONFIG_PORT,
  FREE_DECISION_PORT,
  LEDGER2_HISTORY_PORT,
  LOGGER_PORT,
  MATRIX_ROOM_MESSAGING_PORT,
  MEET_PORT,
  MESSAGE_CHANNEL_PORT,
  MUTATION_LOG_PORT,
  ONBOARDING_STEP_REGISTRY_PORT,
  DOCUMENT_DECLARATION_PORT,
  DOCUMENT_APPROVAL_PORT,
  NOTIFICATION_PORT,
  PAYMENT_PORT,
  INDIVIDUAL_PORT,
  INTEGRATION_SETTINGS_PORT,
  EXTENSION_DATABASE_PORT,
  ORGANIZATION_PORT,
  PAYMENT_DESK_PORT,
  WALLET_WITHDRAW_PORT,
  PAYMENT_METHOD_PORT,
  PAYMENT_NOTICE_LOG_PORT,
  PAYMENT_POLLING_STATE_PORT,
  PAYMENT_PROVIDER_REGISTRY_PORT,
  PROGRAM_AGREEMENT_PORT,
  PROGRAM_WALLET_PORT,
  PROJECT_CAPITAL_CLEARANCE_PORT,
  REALTIME_CHANNEL_PORT,
  MEMBER_EXIT_REGISTRY_PORT,
  REGISTRATION_REGISTRY_PORT,
  REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT,
  SECRET_CIPHER_PORT,
  USER_DATA_PORT,
  USER_AVATAR_PORT,
  COOPERATIVE_LOGO_PORT,
  DECISION_DECLINE_REASON_PORT,
  USER_CERTIFICATE_PORT,
  VERIFICATION_PORT,
  USER_DIRECTORY_PORT,
  USER_WALLET_PORT,
  VAULT_PORT,
  COOP_CREDENTIAL_PORT,
  PROJECT_COMMUNICATION_ARTIFACTS_PORT,
} from '@coopenomics/innercoop';
import {
  FEDERATION_CLEARING_PORT,
  FEDERATION_ROUTE_PORT,
  FEDERATION_SYNC_PORT,
  INTERCOOP_HOOKS_DISPATCHER,
  IntercoopError,
  IntercoopErrorCode,
  type IFederationClearingPort,
  type IFederationRoutePort,
} from '@coopenomics/intercoop';
import { RedisModule } from '~/infrastructure/redis/redis.module';
import { RedisService } from '~/infrastructure/redis/redis.service';
import { SystemDomainModule } from '~/domain/system/system-domain.module';
import { CooperativeVarsInnercoopAdapter } from '~/infrastructure/innercoop/cooperative-vars-innercoop.adapter';
import { AccessTokenInnercoopAdapter } from '~/infrastructure/innercoop/access-token-innercoop.adapter';
import { DocumentInnercoopAdapter } from '~/infrastructure/innercoop/document-innercoop.adapter';
import { AccountInnercoopAdapter } from '~/infrastructure/innercoop/account-innercoop.adapter';
import { AccountInfrastructureModule } from '~/infrastructure/account/account-infrastructure.module';
import { AccountModule } from '~/application/account/account.module';
import { UserAvatarService } from '~/application/account/services/user-avatar.service';
import { CooperativeLogoService } from '~/application/account/services/cooperative-logo.service';
import { DecisionDeclineReasonKyselyRepository } from '~/infrastructure/database/kysely/repositories/decision-decline-reason.kysely-repository';
import { NotificationCenterModule } from '~/application/notification-center/notification-center.module';
import { MeetInfrastructureModule } from '~/infrastructure/meet/meet-infrastructure.module';
import { MeetDataAdapter } from '~/infrastructure/meet/meet-data.adapter';
import { DecisionTrackingInfrastructureModule } from '~/infrastructure/decision-tracking/decision-tracking-infrastructure.module';
import { DecisionTrackingAdapter } from '~/infrastructure/decision-tracking/adapters/decision-tracking.adapter';
import { FreeDecisionInfrastructureModule } from '~/infrastructure/free-decision/free-decision-infrastructure.module';
import { FreeDecisionAdapter } from '~/infrastructure/free-decision/free-decision.adapter';
import { NotificationInnercoopAdapter } from '~/infrastructure/innercoop/notification-innercoop.adapter';
import { PaymentInnercoopAdapter } from '~/infrastructure/innercoop/payment-innercoop.adapter';
import { PaymentProviderRegistryInnercoopAdapter } from '~/infrastructure/innercoop/payment-provider-registry-innercoop.adapter';
import { PaymentPollingStateInnercoopAdapter } from '~/infrastructure/innercoop/payment-polling-state-innercoop.adapter';
import { PaymentNoticeLogInnercoopAdapter } from '~/infrastructure/innercoop/payment-notice-log-innercoop.adapter';
import { PaymentMethodInnercoopAdapter } from '~/infrastructure/innercoop/payment-method-innercoop.adapter';
import { UserDataInnercoopAdapter } from '~/infrastructure/innercoop/user-data-innercoop.adapter';
import { PaymentDeskInnercoopAdapter } from '~/infrastructure/innercoop/payment-desk-innercoop.adapter';
import { WalletWithdrawInnercoopAdapter } from '~/infrastructure/innercoop/wallet-withdraw-innercoop.adapter';
import {
  ProgramWalletInnercoopAdapter,
  UserWalletInnercoopAdapter,
} from '~/infrastructure/innercoop/wallet-innercoop.adapter';
import { WalletModule } from '~/application/wallet/wallet.module';
import { VaultInnercoopAdapter } from '~/infrastructure/innercoop/vault-innercoop.adapter';
import { VaultDomainModule } from '~/domain/vault/vault-domain.module';
import { OnboardingStepsRegistryService } from '~/domain/onboarding/services/onboarding-steps-registry.service';
import { DocumentDeclarationsRegistryService } from '~/domain/document-approval/services/document-declarations-registry.service';
import { DocumentApprovalOnboardingAdapter } from '~/domain/document-approval/services/document-approval-onboarding.adapter';
import { BranchInnercoopAdapter } from '~/infrastructure/innercoop/branch-innercoop.adapter';
import { ChainInnercoopAdapter } from '~/infrastructure/innercoop/chain-innercoop.adapter';
import { SecretCipherInnercoopAdapter } from '~/infrastructure/innercoop/secret-cipher-innercoop.adapter';
import { IntegrationSettingsInnercoopAdapter } from '~/infrastructure/innercoop/integration-settings-innercoop.adapter';
import { ExtensionDatabaseInnercoopAdapter } from '~/infrastructure/innercoop/extension-database-innercoop.adapter';
import { RealtimeChannelInnercoopAdapter } from '~/infrastructure/innercoop/realtime-channel-innercoop.adapter';
import { CouncilInnercoopAdapter } from '~/infrastructure/innercoop/council-innercoop.adapter';
import { UserDirectoryInnercoopAdapter } from '~/infrastructure/innercoop/user-directory-innercoop.adapter';
import { AuthentikAdminAdapter } from '~/infrastructure/auth-v2/authentik-admin.adapter';
import { ProgramAgreementInnercoopAdapter } from '~/infrastructure/innercoop/program-agreement-innercoop.adapter';
import { MutationLogInnercoopAdapter } from '~/infrastructure/innercoop/mutation-log-innercoop.adapter';
import { CandidateInnercoopAdapter } from '~/infrastructure/innercoop/candidate-innercoop.adapter';
import { UserCertificateInnercoopAdapter } from '~/infrastructure/innercoop/user-certificate-innercoop.adapter';
import { VerificationInnercoopAdapter } from '~/infrastructure/innercoop/verification-innercoop.adapter';
import { AuthV2Module } from '~/application/auth-v2/auth-v2.module';
import { AgreementCatalogInnercoopAdapter } from '~/infrastructure/innercoop/agreement-catalog-innercoop.adapter';
import { ExtensionConfigInnercoopAdapter } from '~/infrastructure/innercoop/extension-config-innercoop.adapter';
import { ChainResourcesInnercoopAdapter } from '~/infrastructure/innercoop/chain-resources-innercoop.adapter';
import { ProviderTariffInnercoopAdapter } from '~/infrastructure/innercoop/provider-tariff-innercoop.adapter';
import { ProviderAppsInnercoopAdapter } from '~/infrastructure/innercoop/provider-apps-innercoop.adapter';
import { ProviderModule } from '~/application/provider/provider.module';
import { UserModule } from '~/application/user/user.module';
import { RegistrationModule } from '~/application/registration/registration.module';
import { ExtensionGrantsRegistry } from '~/application/desktop/extension-grants.registry';
import { ExtensionGrantsFilterRegistry } from '~/application/desktop/extension-grants-filter.registry';
import { ExtensionOfferFilterRegistry } from '~/domain/registration/services/extension-offer-filter.registry';
import { GlobalSearchRegistry } from '~/application/search/global-search.registry';
import { OrganizationLookupRegistry } from '~/application/organization-lookup/organization-lookup.registry';
import { AddressLookupRegistry } from '~/application/address-lookup/address-lookup.registry';
import { RoleAssignmentsRegistry } from '~/application/access-roles/role-assignments.registry';
import { PubSubModule } from '~/infrastructure/pubsub/pubsub.module';
import { AgreementRegistryService } from '~/domain/registration/services/agreement-registry.service';
import { MemberExitRegistryService } from '~/domain/account/services/member-exit-registry.service';
import { RegistrationDocumentParametersRegistry } from '~/domain/registration/services/registration-document-parameters.registry';
import {
  OrganizationInnercoopAdapter,
  IndividualInnercoopAdapter,
} from '~/infrastructure/innercoop/party-card-innercoop.adapter';
import { CoopCredentialInnercoopAdapter } from '~/infrastructure/innercoop/coop-credential-innercoop.adapter';
import { GatewayInfrastructureModule } from '~/infrastructure/gateway/gateway-infrastructure.module';
import { GatewayModule } from '~/application/gateway/gateway.module';
import { NotificationModule } from '~/application/notification/notification.module';
import { DocumentDomainModule } from '~/domain/document/document.module';
import { DocumentModule } from '~/application/document/document.module';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { AppsCatalogProxyModule } from './apps-catalog-proxy/apps-catalog-proxy.module';
import { AppsCatalogHttpService } from './apps-catalog-proxy/infrastructure/apps-catalog-http.service';
import { AppRegistriesService } from './apps-catalog-proxy/application/services/app-registries.service';
import { IntercoopAppHooksDispatcher } from './apps-catalog-proxy/application/services/intercoop-hooks.dispatcher';
import {
  INTERCOOP_APPS_CATALOG_PORT,
  type IIntercoopAppsCatalogPort,
} from '~/application/intercoop/ports/intercoop-apps-catalog.port';
import { IntercoopModule } from '~/application/intercoop/intercoop.module';
import { FederationSyncPortAdapter } from '~/application/intercoop/adapters/federation-sync.adapter';
import {
  AppPortMatrixRoomMessaging,
  AppPortProjectCommunicationArtifacts,
} from './apps-catalog-proxy/application/services/app-port-chatcoop';
import { AppPortSovietRobot } from './apps-catalog-proxy/application/services/app-port-soviet-robot';
import { ChairmanExtensionModule } from './chairman/chairman-extension.module';
import { PowerOfAttorneyModule } from '~/application/power-of-attorney/power-of-attorney.module';
import { PowersOfAttorneyService } from '~/application/power-of-attorney/services/powers-of-attorney.service';
import { BranchModule } from '~/application/branch/branch.module';
import { AppBranchCardPortService } from '~/application/branch/services/app-branch-card-port.service';
import { ChairmanInnercoopApprovalsAdapter } from './chairman/infrastructure/innercoop/chairman-innercoop-approvals.adapter';
import { ChainDeltaWaiterService } from '~/infrastructure/blockchain/chain-delta-waiter.service';
import { ChainChangesService } from '~/infrastructure/blockchain/chain-changes.service';
import { ExpensesExtensionModule } from './expenses/expenses-extension.module';
import { Ledger2Module } from '~/application/ledger2/ledger2.module';
import { AppPortCapitalProjectClearance } from './apps-catalog-proxy/application/services/app-port-capital-project-clearance';
import { ExpensesInnercoopExpenseChassisAdapter } from './expenses/infrastructure/innercoop/expenses-innercoop-expense-chassis.adapter';
import { Ledger2InnercoopHistoryAdapter } from '~/application/ledger2/infrastructure/innercoop/ledger2-innercoop-history.adapter';
import { AccountingRegistryInnercoopAdapter } from '~/application/ledger2/infrastructure/innercoop/accounting-registry.adapter';
import { ProcessRegistryDomainModule } from '~/domain/process-registry/process-registry-domain.module';

/**
 * Глобальная привязка портов @coopenomics/innercoop к их реализациям-расширениям.
 * Consumer-extension'ы (capital, marketplace, EMP) инжектят токен без знания
 * о конкретной реализации.
 *
 * Единственный легитимный способ обратиться из расширения к чужому
 * сервису/ядру — через порт отсюда. Прямой импорт сервиса другого
 * расширения (или ядрового модуля вроде `Ledger2Service`) в consumer-коде —
 * архитектурное нарушение; если контракта ещё нет — сперва добавить порт
 * в `@coopenomics/innercoop`, потом реализацию/биндинг здесь.
 */
/** Заглушка метода исходящего порта Федерации до подключения движка ядра (Эпики 4–6). */
function unavailableFederationMethod(operation: string): () => Promise<never> {
  return async () => {
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
      `Federation engine is not connected (${operation})`,
      { retryable: false, params: { operation } },
    );
  };
}

@Global()
@Module({
  imports: [
    // Каталог провайдера подключения — для порта тарифа (D расширению powerup).
    ProviderModule,
    AppsCatalogProxyModule,
    // Одобрения председателя другим столам — через порт одобрений.
    ChairmanExtensionModule,
    // Реестр доверенностей кооператива — учёт ядра; доверенности выдают приложения.
    PowerOfAttorneyModule,
    // Карточка кооперативного участка для приложения «Кооперативный участок».
    BranchModule,
    ExpensesExtensionModule,
    Ledger2Module,
    ProcessRegistryDomainModule,
    RedisModule,
    SystemDomainModule,
    DocumentDomainModule,
    DocumentModule,
    AccountInfrastructureModule,
    // Фотография пайщика: расширения берут её через порт, своей копии не держат.
    AccountModule,
    NotificationCenterModule,
    NotificationModule,
    MeetInfrastructureModule,
    DecisionTrackingInfrastructureModule,
    FreeDecisionInfrastructureModule,
    GatewayInfrastructureModule,
    // Кассирский стол расширений опирается на сценарии платежей.
    GatewayModule,
    WalletModule,
    VaultDomainModule,
    // Шина подписок объявлена глобальной, но глобальность не загружает модуль:
    // раньше его тянул к себе marketplace, теперь — composition root.
    PubSubModule,
    // Отсюда берётся доступ к заявкам на вступление для порта кандидатов.
    RegistrationModule,
    // Отсюда берётся сборка сертификата подписанта для порта.
    UserModule,
    // Отсюда берутся уровни верификации и правила их применения для порта.
    AuthV2Module,
    // Движок федерации (Эпик 4 / 99D-6): даёт реальный адаптер FEDERATION_SYNC_PORT без forwardRef.
    IntercoopModule,
  ],
  providers: [
    CooperativeVarsInnercoopAdapter,
    AccessTokenInnercoopAdapter,
    DocumentInnercoopAdapter,
    AccountInnercoopAdapter,
    NotificationInnercoopAdapter,
    PaymentInnercoopAdapter,
    PaymentProviderRegistryInnercoopAdapter,
    PaymentPollingStateInnercoopAdapter,
    PaymentNoticeLogInnercoopAdapter,
    PaymentMethodInnercoopAdapter,
    UserDataInnercoopAdapter,
    PaymentDeskInnercoopAdapter,
    WalletWithdrawInnercoopAdapter,
    ProgramWalletInnercoopAdapter,
    UserWalletInnercoopAdapter,
    VaultInnercoopAdapter,
    BranchInnercoopAdapter,
    ChainInnercoopAdapter,
    SecretCipherInnercoopAdapter,
    IntegrationSettingsInnercoopAdapter,
    ExtensionDatabaseInnercoopAdapter,
    RealtimeChannelInnercoopAdapter,
    CouncilInnercoopAdapter,
    UserDirectoryInnercoopAdapter,
    // Справочник ищет пайщика по uuid учётки CoopID через admin-API authentik.
    AuthentikAdminAdapter,
    ProgramAgreementInnercoopAdapter,
    MutationLogInnercoopAdapter,
    CandidateInnercoopAdapter,
    UserCertificateInnercoopAdapter,
    VerificationInnercoopAdapter,
    AgreementCatalogInnercoopAdapter,
    ExtensionConfigInnercoopAdapter,
    ChainResourcesInnercoopAdapter,
    ProviderTariffInnercoopAdapter,
    ProviderAppsInnercoopAdapter,
    OrganizationInnercoopAdapter,
    CoopCredentialInnercoopAdapter,
    IndividualInnercoopAdapter,
    // «Стол связи» — приложение каталога @voskhod/chatcoop (487-42): ядро
    // зовёт его порты приложения через посредника узла. Приложения нет —
    // чтения возвращают пустое, отправка в комнату отказывает.
    {
      provide: PROJECT_COMMUNICATION_ARTIFACTS_PORT,
      inject: [AppsCatalogHttpService],
      useFactory: (catalog: AppsCatalogHttpService) => new AppPortProjectCommunicationArtifacts(catalog),
    },
    {
      provide: MATRIX_ROOM_MESSAGING_PORT,
      inject: [AppsCatalogHttpService],
      useFactory: (catalog: AppsCatalogHttpService) => new AppPortMatrixRoomMessaging(catalog),
    },
    {
      // Ответ мутации после факта из цепи (ADR-009): ожидание живёт в ядре,
      // будит его единый потребитель событий индексатора.
      provide: CHAIN_DELTA_WAIT_PORT,
      useExisting: ChainDeltaWaiterService,
    },
    {
      // Лента изменений цепи для столов: расширения объявляют свои таблицы.
      provide: CHAIN_CHANGES_PORT,
      useExisting: ChainChangesService,
    },
    {
      // Стол, чей процесс завёл одобрение (договор преподавателя и т. п.),
      // показывает его у себя; одобрение одно — подпись закрывает его везде.
      provide: CHAIRMAN_APPROVALS_PORT,
      useExisting: ChairmanInnercoopApprovalsAdapter,
    },
    {
      // Доверенности кооператива: истёкшая доверенность закрывает пайщику
      // работу по ней (Стол заказов — работу с пунктом выдачи). Реестр ведёт ядро.
      provide: POWERS_OF_ATTORNEY_PORT,
      useExisting: PowersOfAttorneyService,
    },
    {
      // Реестр доверенностей для приложений каталога: запись и чтение своих доверенностей.
      provide: APP_POWERS_OF_ATTORNEY_PORT,
      useExisting: PowersOfAttorneyService,
    },
    {
      // Карточки участков для приложения «Кооперативный участок»: создание по
      // решению собрания и открытый список участков.
      provide: APP_BRANCH_CARD_PORT,
      useExisting: AppBranchCardPortService,
    },
    {
      provide: PROJECT_CAPITAL_CLEARANCE_PORT,
      inject: [AppsCatalogHttpService],
      useFactory: (catalog: AppsCatalogHttpService) => new AppPortCapitalProjectClearance(catalog),
    },
    {
      provide: EXPENSE_CHASSIS_PORT,
      useExisting: ExpensesInnercoopExpenseChassisAdapter,
    },
    {
      // Робот решений совета — приложение каталога (487-49): Стол заказов
      // зовёт его через посредника портов и ждёт ответ у стойки; без
      // приложения порт отвечает «вручную», и сага ждёт решение людей.
      provide: SOVIET_ROBOT_PORT,
      inject: [AppsCatalogHttpService],
      useFactory: (catalog: AppsCatalogHttpService) => new AppPortSovietRobot(catalog),
    },
    {
      provide: LEDGER2_HISTORY_PORT,
      useExisting: Ledger2InnercoopHistoryAdapter,
    },
    {
      // Единственный порт здесь, привязанный `useClass`, а не `useExisting`.
      // `setContext` мутирует логгер, поэтому `WinstonLoggerService` объявлен
      // транзиентным — каждый потребитель обязан получить свой инстанс.
      // Алиас через `useExisting` разрешался бы по самому алиасу, а не по
      // потребителю, и все 106 инжекторов делили бы один контекст: строки
      // приписывались бы чужим классам, причём молча. `useClass` с явным
      // Scope.TRANSIENT воспроизводит исходную семантику точно.
      provide: LOGGER_PORT,
      useClass: WinstonLoggerService,
      scope: Scope.TRANSIENT,
    },
    {
      // Тот же singleton `RedisService`, что раздаёт `RedisModule` ядру, —
      // но розданный глобально. Раньше yookassa и sberpoll импортировали
      // `RedisModule` к себе в модуль, то есть расширение знало инфраструктуру
      // ядра по пути. Теперь знает только токен.
      provide: MESSAGE_CHANNEL_PORT,
      useExisting: RedisService,
    },
    {
      provide: COOPERATIVE_VARS_PORT,
      useExisting: CooperativeVarsInnercoopAdapter,
    },
    {
      // Опознание пайщика для приложений каталога в своих контейнерах (487-17).
      provide: ACCESS_TOKEN_PORT,
      useExisting: AccessTokenInnercoopAdapter,
    },
    {
      provide: DOCUMENT_PORT,
      useExisting: DocumentInnercoopAdapter,
    },
    {
      provide: ACCOUNT_PORT,
      useExisting: AccountInnercoopAdapter,
    },
    {
      provide: NOTIFICATION_PORT,
      useExisting: NotificationInnercoopAdapter,
    },
    {
      provide: MEET_PORT,
      useExisting: MeetDataAdapter,
    },
    {
      provide: DECISION_TRACKING_PORT,
      useExisting: DecisionTrackingAdapter,
    },
    {
      provide: FREE_DECISION_PORT,
      useExisting: FreeDecisionAdapter,
    },
    {
      provide: PAYMENT_PORT,
      useExisting: PaymentInnercoopAdapter,
    },
    {
      provide: PAYMENT_PROVIDER_REGISTRY_PORT,
      useExisting: PaymentProviderRegistryInnercoopAdapter,
    },
    {
      provide: PAYMENT_POLLING_STATE_PORT,
      useExisting: PaymentPollingStateInnercoopAdapter,
    },
    {
      provide: PAYMENT_NOTICE_LOG_PORT,
      useExisting: PaymentNoticeLogInnercoopAdapter,
    },
    {
      provide: PAYMENT_METHOD_PORT,
      useExisting: PaymentMethodInnercoopAdapter,
    },
    {
      provide: USER_DATA_PORT,
      useExisting: UserDataInnercoopAdapter,
    },
    {
      provide: PAYMENT_DESK_PORT,
      useExisting: PaymentDeskInnercoopAdapter,
    },
    {
      provide: WALLET_WITHDRAW_PORT,
      useExisting: WalletWithdrawInnercoopAdapter,
    },
    {
      provide: PROGRAM_WALLET_PORT,
      useExisting: ProgramWalletInnercoopAdapter,
    },
    {
      provide: USER_WALLET_PORT,
      useExisting: UserWalletInnercoopAdapter,
    },
    {
      provide: VAULT_PORT,
      useExisting: VaultInnercoopAdapter,
    },
    {
      provide: COOP_CREDENTIAL_PORT,
      useExisting: CoopCredentialInnercoopAdapter,
    },
    {
      provide: BRANCH_PORT,
      useExisting: BranchInnercoopAdapter,
    },
    {
      provide: CHAIN_PORT,
      useExisting: ChainInnercoopAdapter,
    },
    {
      provide: SECRET_CIPHER_PORT,
      useExisting: SecretCipherInnercoopAdapter,
    },
    {
      provide: INTEGRATION_SETTINGS_PORT,
      useExisting: IntegrationSettingsInnercoopAdapter,
    },
    {
      provide: EXTENSION_DATABASE_PORT,
      useExisting: ExtensionDatabaseInnercoopAdapter,
    },
    {
      provide: REALTIME_CHANNEL_PORT,
      useExisting: RealtimeChannelInnercoopAdapter,
    },
    {
      provide: COUNCIL_PORT,
      useExisting: CouncilInnercoopAdapter,
    },
    {
      provide: USER_DIRECTORY_PORT,
      useExisting: UserDirectoryInnercoopAdapter,
    },
    {
      provide: PROGRAM_AGREEMENT_PORT,
      useExisting: ProgramAgreementInnercoopAdapter,
    },
    {
      provide: MUTATION_LOG_PORT,
      useExisting: MutationLogInnercoopAdapter,
    },
    {
      provide: CANDIDATE_PORT,
      useExisting: CandidateInnercoopAdapter,
    },
    {
      provide: USER_AVATAR_PORT,
      useExisting: UserAvatarService,
    },
    {
      provide: COOPERATIVE_LOGO_PORT,
      useExisting: CooperativeLogoService,
    },
    // Пояснение председателя к отклонению решения совета — хранилище ядра (KyselyModule, глобальный)
    {
      provide: DECISION_DECLINE_REASON_PORT,
      useExisting: DecisionDeclineReasonKyselyRepository,
    },
    {
      provide: USER_CERTIFICATE_PORT,
      useExisting: UserCertificateInnercoopAdapter,
    },
    {
      provide: VERIFICATION_PORT,
      useExisting: VerificationInnercoopAdapter,
    },
    {
      provide: AGREEMENT_CATALOG_PORT,
      useExisting: AgreementCatalogInnercoopAdapter,
    },
    {
      provide: EXTENSION_CONFIG_PORT,
      useExisting: ExtensionConfigInnercoopAdapter,
    },
    {
      provide: CHAIN_RESOURCES_PORT,
      useExisting: ChainResourcesInnercoopAdapter,
    },
    {
      // Тариф кооператива у провайдера: суточный расход D для аренды ресурсов.
      provide: PROVIDER_TARIFF_PORT,
      useExisting: ProviderTariffInnercoopAdapter,
    },
    {
      // Подписка на приложение каталога у провайдера (узел оператора).
      provide: PROVIDER_APPS_PORT,
      useExisting: ProviderAppsInnercoopAdapter,
    },
    {
      // Реестр ядра совпадает с портом по форме: расширение только кладёт себя.
      provide: DESKTOP_GRANTS_REGISTRY_PORT,
      useExisting: ExtensionGrantsRegistry,
    },
    AccountingRegistryInnercoopAdapter,
    {
      // Реестры бухгалтерии и процессов для приложений, которые показывают
      // их на своём столе по своей таблице прав.
      provide: ACCOUNTING_REGISTRY_PORT,
      useExisting: AccountingRegistryInnercoopAdapter,
    },
    {
      // Назначаемые роли: приложение объявляет свои и спрашивает назначенные
      // пайщику. `RoleAssignmentsRegistryModule` глобальный.
      provide: ROLE_ASSIGNMENTS_PORT,
      useExisting: RoleAssignmentsRegistry,
    },
    {
      // Сужающие политики чужих столов: расширение кладёт фильтр, ядро пересекает.
      provide: DESKTOP_GRANTS_FILTER_REGISTRY_PORT,
      useExisting: ExtensionGrantsFilterRegistry,
    },
    {
      // Сужающие политики витрины вступления — та же дисциплина.
      provide: REGISTRATION_OFFER_FILTER_REGISTRY_PORT,
      useExisting: ExtensionOfferFilterRegistry,
    },
    {
      // Реестр единого поиска — так же: расширение кладёт своего поставщика,
      // опрашивает ядро. `GlobalSearchRegistryModule` глобальный.
      provide: GLOBAL_SEARCH_REGISTRY_PORT,
      useExisting: GlobalSearchRegistry,
    },
    {
      // Коннекторы реестра организаций по странам — тот же приём: расширение
      // кладёт себя, анкета вступления спрашивает. Модуль реестра глобальный.
      provide: ORGANIZATION_LOOKUP_REGISTRY_PORT,
      useExisting: OrganizationLookupRegistry,
    },
    {
      // Поставщик адресов (C28-106) — приложение каталога кладёт себя в реестр,
      // анкета вступления спрашивает подсказки, регистрация проверяет адрес.
      provide: ADDRESS_LOOKUP_REGISTRY_PORT,
      useExisting: AddressLookupRegistry,
    },
    {
      // Реестр оферт ядра совпадает с портом по форме, промежуточный адаптер
      // ничего бы не добавил; `RegistrationDomainModule` глобальный.
      provide: REGISTRATION_REGISTRY_PORT,
      useExisting: AgreementRegistryService,
    },
    {
      // Расширение говорит, почему пайщику рано выходить; деньги и соглашения
      // при выходе ведёт цепь.
      provide: MEMBER_EXIT_REGISTRY_PORT,
      useExisting: MemberExitRegistryService,
    },
    {
      // Реестр параметров оферт — там же и по той же причине: расширение
      // кладёт свой хук само, ядро вызывает его в потоке вступления.
      provide: REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT,
      useExisting: RegistrationDocumentParametersRegistry,
    },
    {
      // Без промежуточного адаптера: реестр шагов ядра и порт совпадают по
      // форме, а `OnboardingDomainModule` глобальный — сервис виден отсюда.
      provide: ONBOARDING_STEP_REGISTRY_PORT,
      useExisting: OnboardingStepsRegistryService,
    },
    {
      // Реестр шаблонов кооператива: расширения объявляют документы сюда,
      // `DocumentApprovalDomainModule` глобальный — сервис виден отсюда.
      provide: DOCUMENT_DECLARATION_PORT,
      useExisting: DocumentDeclarationsRegistryService,
    },
    {
      // Шаги подключения расширений поверх фабрики утверждений.
      provide: DOCUMENT_APPROVAL_PORT,
      useExisting: DocumentApprovalOnboardingAdapter,
    },
    {
      provide: ORGANIZATION_PORT,
      useExisting: OrganizationInnercoopAdapter,
    },
    {
      provide: INDIVIDUAL_PORT,
      useExisting: IndividualInnercoopAdapter,
    },
    {
      // Диспетчер входящих хуков `intercoop-hooks` контейнерных приложений (99D-4).
      provide: INTERCOOP_HOOKS_DISPATCHER,
      useExisting: IntercoopAppHooksDispatcher,
    },
    {
      // Перечень установленных федеративных приложений для WellKnown и аттестации Уровня 2 (99D-5).
      provide: INTERCOOP_APPS_CATALOG_PORT,
      inject: [AppRegistriesService],
      useFactory: (registries: AppRegistriesService): IIntercoopAppsCatalogPort => ({
        listFederationApps: () =>
          registries.listFederationApps().map((entry) => ({
            app: entry.federation.app,
            dto_versions: [...entry.federation.dtoVersions],
          })),
        getFederationApp: (app: string) => {
          const found = registries.getFederationApp(app);
          if (!found) return null;
          return {
            app: found.federation.app,
            dto_versions: [...found.federation.dtoVersions],
          };
        },
      }),
    },
    {
      // Исходящий порт репликации и списка соседей Федерации v4.0 (Эпик 4 / 99D-6).
      provide: FEDERATION_SYNC_PORT,
      useExisting: FederationSyncPortAdapter,
    },
    {
      provide: FEDERATION_ROUTE_PORT,
      useValue: {
        reserve: unavailableFederationMethod('federation.route.reserve'),
        commit: unavailableFederationMethod('federation.route.commit'),
        release: unavailableFederationMethod('federation.route.release'),
        sendCommand: unavailableFederationMethod('federation.route.sendCommand'),
      } satisfies IFederationRoutePort,
    },
    {
      provide: FEDERATION_CLEARING_PORT,
      useValue: {
        recordObligation: unavailableFederationMethod('federation.clearing.recordObligation'),
        getEdgeBalance: unavailableFederationMethod('federation.clearing.getEdgeBalance'),
        getConversionRate: unavailableFederationMethod('federation.clearing.getConversionRate'),
      } satisfies IFederationClearingPort,
    },
  ],
  exports: [
    INTERCOOP_APPS_CATALOG_PORT,
    INTERCOOP_HOOKS_DISPATCHER,
    FEDERATION_SYNC_PORT,
    FEDERATION_ROUTE_PORT,
    FEDERATION_CLEARING_PORT,
    PROJECT_COMMUNICATION_ARTIFACTS_PORT,
    SOVIET_ROBOT_PORT,
    MATRIX_ROOM_MESSAGING_PORT,
    CHAIRMAN_APPROVALS_PORT,
    POWERS_OF_ATTORNEY_PORT,
    APP_POWERS_OF_ATTORNEY_PORT,
    APP_BRANCH_CARD_PORT,
    CHAIN_DELTA_WAIT_PORT,
    CHAIN_CHANGES_PORT,
    PROJECT_CAPITAL_CLEARANCE_PORT,
    EXPENSE_CHASSIS_PORT,
      LEDGER2_HISTORY_PORT,
    LOGGER_PORT,
    MESSAGE_CHANNEL_PORT,
    COOPERATIVE_VARS_PORT,
    ACCESS_TOKEN_PORT,
    DOCUMENT_PORT,
    ACCOUNT_PORT,
    NOTIFICATION_PORT,
    MEET_PORT,
    DECISION_TRACKING_PORT,
    FREE_DECISION_PORT,
    PAYMENT_PORT,
    PAYMENT_PROVIDER_REGISTRY_PORT,
    PAYMENT_POLLING_STATE_PORT,
    PAYMENT_NOTICE_LOG_PORT,
    PAYMENT_METHOD_PORT,
    USER_DATA_PORT,
    PAYMENT_DESK_PORT,
    WALLET_WITHDRAW_PORT,
    PROGRAM_WALLET_PORT,
    USER_WALLET_PORT,
    VAULT_PORT,
    COOP_CREDENTIAL_PORT,
    BRANCH_PORT,
    CHAIN_PORT,
    SECRET_CIPHER_PORT,
    INTEGRATION_SETTINGS_PORT,
    EXTENSION_DATABASE_PORT,
    REALTIME_CHANNEL_PORT,
    COUNCIL_PORT,
    USER_DIRECTORY_PORT,
    PROGRAM_AGREEMENT_PORT,
    MUTATION_LOG_PORT,
    CANDIDATE_PORT,
    USER_AVATAR_PORT,
    COOPERATIVE_LOGO_PORT,
    DECISION_DECLINE_REASON_PORT,
    USER_CERTIFICATE_PORT,
    VERIFICATION_PORT,
    AGREEMENT_CATALOG_PORT,
    EXTENSION_CONFIG_PORT,
    CHAIN_RESOURCES_PORT,
    PROVIDER_TARIFF_PORT,
    PROVIDER_APPS_PORT,
    DESKTOP_GRANTS_REGISTRY_PORT,
    DESKTOP_GRANTS_FILTER_REGISTRY_PORT,
    REGISTRATION_OFFER_FILTER_REGISTRY_PORT,
    MEMBER_EXIT_REGISTRY_PORT,
    ROLE_ASSIGNMENTS_PORT,
    ACCOUNTING_REGISTRY_PORT,
    GLOBAL_SEARCH_REGISTRY_PORT,
    ORGANIZATION_LOOKUP_REGISTRY_PORT,
    ADDRESS_LOOKUP_REGISTRY_PORT,
    REGISTRATION_REGISTRY_PORT,
    REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT,
    ONBOARDING_STEP_REGISTRY_PORT,
    DOCUMENT_DECLARATION_PORT,
    DOCUMENT_APPROVAL_PORT,
    ORGANIZATION_PORT,
    INDIVIDUAL_PORT,
  ],
})
export class InnercoopBridgeModule {}
