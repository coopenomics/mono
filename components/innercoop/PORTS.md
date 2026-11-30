# Каталог портов `@coopenomics/innercoop`

Расширение разговаривает с ядром и соседями только через порты: контракт
плюс DI-токен, реализация подставляется мостом. Этот файл отвечает на
вопрос «что мне доступно» — без него разработчик расширения идёт читать
ядро, то есть ровно туда, откуда порты и уводят.

**Файл собирается из кода**: `node scripts/generate-ports-catalog.mjs`.
Править руками бессмысленно — правка потеряется при следующей сборке.

Звёздочка у потребителя означает необязательный порт: расширение переживает
его отсутствие, часть возможностей при этом выключена.

## Порты ядра

Реализует контроллер, потребляют расширения.

| Порт | Контракт | Реализует | Потребители | Назначение |
|---|---|---|---|---|
| `ACCESS_TOKEN_PORT` | `IAccessTokenPort` (1)<br><sub>core-ports/access-token.port.ts</sub> | `AccessTokenInnercoopAdapter` | apps-catalog-proxy | Опознание пайщика по токену доступа. |
| `ACCOUNT_PORT` | `IAccountPort` (4)<br><sub>core-ports/account.port.ts</sub> | `AccountInnercoopAdapter` | apps-catalog-proxy, capital, cardcoop, chairman, chatcoop, edubridge, expenses, greetings, ku, marketplace, participant, reports, soviet-robot | Учётные записи пайщиков кооператива: найти по имени, перечислить с пагинацией, получить человеческое имя для показа. |
| `ACCOUNTING_REGISTRY_PORT` | `IAccountingRegistryPort` (6)<br><sub>core-ports/accounting-registry.port.ts</sub> | `AccountingRegistryInnercoopAdapter` | reports | Реестры бухгалтерии и процессов для приложения, которое показывает их на своём столе. |
| `AGREEMENT_CATALOG_PORT` | `IAgreementCatalogPort` (1)<br><sub>core-ports/agreement-catalog.port.ts</sub> | `AgreementCatalogInnercoopAdapter` | marketplace | Справочник оферт кооператива — что вообще предлагается подписать. |
| `BRANCH_PORT` | `IBranchPort` (2)<br><sub>core-ports/branch.port.ts</sub> | `BranchInnercoopAdapter` | ku, marketplace | Кооперативные участки — территориальные подразделения кооператива. |
| `CANDIDATE_PORT` | `ICandidatePort` (2)<br><sub>core-ports/candidate.port.ts</sub> | `CandidateInnercoopAdapter` | capital | Заявки на вступление в кооператив. |
| `CHAIN_CHANGES_PORT` | `IChainChangesPort` (5)<br><sub>core-ports/chain-changes.port.ts</sub> | `ChainChangesService` | apps-catalog-proxy*, capital*, cardcoop*, chairman*, chatcoop*, edubridge*, expenses*, greetings*, ku*, marketplace*, reports*, soviet-robot* | Лента изменений цепи — сигнал столу «эти данные изменились, перечитай». |
| `CHAIN_DELTA_WAIT_PORT` | `IChainDeltaWaitPort` (3)<br><sub>core-ports/chain-delta-wait.port.ts</sub> | `ChainDeltaWaiterService` | capital*, chairman* | Ответ после факта из цепи. |
| `CHAIN_RESOURCES_PORT` | `IChainResourcesPort` (3)<br><sub>core-ports/chain-resources.port.ts</sub> | `ChainResourcesInnercoopAdapter` | powerup | Ресурсы аккаунта в цепи: оперативная память, полоса, процессорное время. |
| `CHAIN_PORT` | `IChainPort` (5)<br><sub>core-ports/chain.port.ts</sub> | `ChainInnercoopAdapter` | apps-catalog-proxy, capital, cardcoop, chairman, edubridge, expenses, ku, marketplace, reports, soviet-robot | Проводка действий в цепь и чтение её таблиц. |
| `COOP_CREDENTIAL_PORT` | `ICoopCredentialPort` (4)<br><sub>core-ports/coop-credential.port.ts</sub> | `CoopCredentialInnercoopAdapter` | cardcoop | Удостоверение кооператива в сети: чем он подписывает свои свидетельства и чем доказывает, что сеть его признаёт. |
| `COOPERATIVE_LOGO_PORT` | `ICooperativeLogoPort` (3)<br><sub>core-ports/cooperative-logo.port.ts</sub> | `CooperativeLogoService` | marketplace* | Логотип кооператива — одно изображение в настройках узла, хранится ядром. |
| `COOPERATIVE_VARS_PORT` | `ICooperativeVarsPort` (1)<br><sub>core-ports/cooperative-vars.port.ts</sub> | `CooperativeVarsInnercoopAdapter` | apps-catalog-proxy, chairman, chatcoop, greetings | Реквизиты кооператива, которому принадлежит контур: как он называется и как его называть в текстах. |
| `COUNCIL_PORT` | `ICouncilPort` (5)<br><sub>core-ports/council.port.ts</sub> | `CouncilInnercoopAdapter` | capital, chairman, edubridge, marketplace | Совет кооператива: решения и типовые соглашения. |
| `DECISION_DECLINE_REASON_PORT` | `IDecisionDeclineReasonPort` (1)<br><sub>core-ports/decision-decline-reason.port.ts</sub> | `DecisionDeclineReasonKyselyRepository` | edubridge* | Пояснение председателя к отклонению решения совета. |
| `DECISION_TRACKING_PORT` | `IDecisionTrackingPort` (7)<br><sub>core-ports/decision-tracking.port.ts</sub> | `DecisionTrackingAdapter` | capital, chairman | Отслеживание решений: расширение регистрирует правило «когда примут решение с этим хэшем — обновить такое-то поле параметров кооператива», и дальше ядро следит само. |
| `DOCUMENT_APPROVAL_PORT` | `IDocumentApprovalPort` (2)<br><sub>core-ports/document-approval.port.ts</sub> | `DocumentApprovalOnboardingAdapter` | capital, chairman, marketplace | Фабрика утверждений документов — для шагов подключения расширений. |
| `DOCUMENT_DECLARATION_PORT` | `IDocumentDeclarationPort` (2)<br><sub>core-ports/document-declaration.port.ts</sub> | `DocumentDeclarationsRegistryService` | capital, edubridge, marketplace | Декларация документов приложения — какие шаблоны реестра документов оно использует в кооперативе и какие из них совет обязан утверждать. |
| `DOCUMENT_PORT` | `IDocumentPort` (5)<br><sub>core-ports/document.port.ts</sub> | `DocumentInnercoopAdapter` | apps-catalog-proxy, capital, chairman, edubridge, expenses, ku, marketplace, soviet-robot | Реестр документов кооператива: сгенерировать документ по шаблону, найти его по хэшу, собрать агрегат вокруг подписанного документа, сохранить приватную часть. |
| `EXTENSION_CONFIG_PORT` | `IExtensionConfigPort` (2)<br><sub>core-ports/extension-config.port.ts</sub> | `ExtensionConfigInnercoopAdapter` | edubridge, marketplace, soviet-robot | Настройка установленного расширения. |
| `EXTENSION_DATABASE_PORT` | `IExtensionDatabasePort` (1)<br><sub>core-ports/extension-database.port.ts</sub> | `ExtensionDatabaseInnercoopAdapter` | marketplace | Отдельная база расширения. |
| `FILE_STORAGE_PORT` | `IFileStoragePort` (1)<br><sub>core-ports/file-storage.port.ts</sub> | — | edubridge, expenses, marketplace | Универсальное файловое хранилище контура кооператива. |
| `FREE_DECISION_PORT` | `IFreeDecisionPort` (3)<br><sub>core-ports/free-decision.port.ts</sub> | `FreeDecisionAdapter` | capital, chairman | Свободные решения совета: расширение заводит проект решения, получает его документ и публикует в цепь. |
| `INTEGRATION_SETTINGS_PORT` | `IIntegrationSettingsPort` (1)<br><sub>core-ports/integration-settings.port.ts</sub> | `IntegrationSettingsInnercoopAdapter` | capital, cardcoop, chatcoop, marketplace | Доступы к внешним службам: мессенджер, распознавание речи, видеосвязь, геокодер, хостинг репозиториев. |
| `LEDGER2_HISTORY_PORT` | `ILedger2HistoryPort` (3)<br><sub>core-ports/ledger2-history.port.ts</sub> | `Ledger2InnercoopHistoryAdapter` | capital, capital, edubridge, marketplace, reports | Ledger2 (ядро): read-only контракт истории операций/движений по кошельку из журнала `blockchain_actions`. |
| `LOGGER_PORT` | `ILoggerPort` (6)<br><sub>core-ports/logger.port.ts</sub> | `WinstonLoggerService` | apps-catalog-proxy, builtin, capital, cardcoop, chairman, chatcoop, dadata, edubridge, expenses, greetings, ku, marketplace, participant, powerup, qrpay, reports, sberpoll, soviet-robot, yookassa | Журналирование контура кооператива. |
| `MEET_PORT` | `IMeetPort` (4)<br><sub>core-ports/meet.port.ts</sub> | `MeetDataAdapter` | chairman, participant | Собрания пайщиков: перечислить и получить по идентификатору. |
| `MEMBER_EXIT_REGISTRY_PORT` | `IMemberExitRegistryPort` (2)<br><sub>core-ports/member-exit.port.ts</sub> | `MemberExitRegistryService` | edubridge | Выход пайщика из кооператива глазами расширения. |
| `MESSAGE_CHANNEL_PORT` | `IMessageChannelPort` (2)<br><sub>core-ports/message-channel.port.ts</sub> | `RedisService` | sberpoll, yookassa | Именованный канал сообщений контура кооператива: публикация и подписка. |
| `MUTATION_LOG_PORT` | `IMutationLogPort` (2)<br><sub>core-ports/mutation-log.port.ts</sub> | `MutationLogInnercoopAdapter` | capital | Журнал изменений: кто, что и когда менял через интерфейс кооператива. |
| `NOTIFICATION_PORT` | `INotificationPort` (3)<br><sub>core-ports/notification.port.ts</sub> | `NotificationInnercoopAdapter` | apps-catalog-proxy, capital, chairman, chatcoop, edubridge, expenses, greetings, ku, marketplace, participant, soviet-robot* | Центр уведомлений: расширение говорит, ЧТО и КОМУ отправить, не зная про каналы, шаблоны и провайдеров. |
| `ONBOARDING_STEP_REGISTRY_PORT` | `IOnboardingStepRegistryPort` (2)<br><sub>core-ports/onboarding.port.ts</sub> | `OnboardingStepsRegistryService` | capital, chairman, edubridge, marketplace | Подключение расширения к кооперативу — шаги, которые совет проходит один раз, прежде чем расширением можно пользоваться. |
| `ORGANIZATION_PORT` | `IOrganizationPort` (2)<br><sub>core-ports/party-card.port.ts</sub> | `OrganizationInnercoopAdapter` | cardcoop, expenses, ku, marketplace, qrpay, reports, sberpoll | Карточки сторон — реквизиты организации и данные физического лица. |
| `INDIVIDUAL_PORT` | `IOrganizationPort` (2)<br><sub>core-ports/party-card.port.ts</sub> | `IndividualInnercoopAdapter` | cardcoop, ku, reports | Карточки сторон — реквизиты организации и данные физического лица. |
| `PAYMENT_DESK_PORT` | `IPaymentDeskPort` (9)<br><sub>core-ports/payment-desk.port.ts</sub> | `PaymentDeskInnercoopAdapter` | marketplace, reports | Кассирский стол — операции над платежом, а не записи о нём. |
| `PAYMENT_METHOD_PORT` | `IPaymentMethodPort` (4)<br><sub>core-ports/payment-method.port.ts</sub> | `PaymentMethodInnercoopAdapter` | expenses, ku, marketplace, qrpay, sberpoll | Платёжные методы пайщика — куда кооперативу отправлять деньги. |
| `PAYMENT_PROVIDER_REGISTRY_PORT` | `IPaymentProviderRegistryPort` (2)<br><sub>core-ports/payment-provider.port.ts</sub> | `PaymentProviderRegistryInnercoopAdapter` | qrpay, yookassa | Реестр способов оплаты. |
| `PAYMENT_POLLING_STATE_PORT` | `IPaymentProviderRegistryPort` (2)<br><sub>core-ports/payment-provider.port.ts</sub> | `PaymentPollingStateInnercoopAdapter` | sberpoll | Реестр способов оплаты. |
| `PAYMENT_NOTICE_LOG_PORT` | `IPaymentProviderRegistryPort` (2)<br><sub>core-ports/payment-provider.port.ts</sub> | `PaymentNoticeLogInnercoopAdapter` | yookassa | Реестр способов оплаты. |
| `PAYMENT_PORT` | `IPaymentPort` (5)<br><sub>core-ports/payment.port.ts</sub> | `PaymentInnercoopAdapter` | edubridge, expenses, qrpay, sberpoll, yookassa | Платежи кооператива: найти по хэшу, завести новый, обновить состояние. |
| `PROGRAM_AGREEMENT_PORT` | `IProgramAgreementPort` (2)<br><sub>core-ports/program-agreement.port.ts</sub> | `ProgramAgreementInnercoopAdapter` | edubridge, marketplace | Подписание пайщиком соглашения об участии в целевой программе. |
| `PROVIDER_APPS_PORT` | `IProviderAppsPort` (6)<br><sub>core-ports/provider-apps.port.ts</sub> | `ProviderAppsInnercoopAdapter` | apps-catalog-proxy* | Подписки кооператива на приложения каталога у провайдера подключения (Архитектура v5 каталога, 487-34). |
| `PROVIDER_TARIFF_PORT` | `IProviderTariffPort` (1)<br><sub>core-ports/provider-tariff.port.ts</sub> | `ProviderTariffInnercoopAdapter` | powerup* | Тариф кооператива у провайдера подключения: объём документооборота и суточный расход D (@ant 17.10.2026, «Оплата документооборота: бак AXON, объём тарифа и кванты»). |
| `REALTIME_CHANNEL_PORT` | `IRealtimeChannelPort` (2)<br><sub>core-ports/realtime.port.ts</sub> | `RealtimeChannelInnercoopAdapter` | — | Шина событий реального времени — то, из чего кормятся подписки клиента. |
| `REGISTRATION_REGISTRY_PORT` | `IRegistrationRegistryPort` (6)<br><sub>core-ports/registration.port.ts</sub> | `AgreementRegistryService` | capital, edubridge*, marketplace* | Оферты и программы участия, которые расширение предлагает вступающему пайщику. |
| `ROLE_ASSIGNMENTS_PORT` | `IRoleAssignmentsPort` (4)<br><sub>core-ports/role-assignments.port.ts</sub> | `RoleAssignmentsRegistry` | capital, edubridge, expenses, reports | Назначаемые роли приложений. |
| `SECRET_CIPHER_PORT` | `ISecretCipherPort` (2)<br><sub>core-ports/secret-cipher.port.ts</sub> | `SecretCipherInnercoopAdapter` | capital, chatcoop, edubridge, soviet-robot | Шифрование секретов расширения. |
| `USER_AVATAR_PORT` | `IUserAvatarPort` (2)<br><sub>core-ports/user-avatar.port.ts</sub> | `UserAvatarService` | edubridge, marketplace* | Фотография пайщика — одна на аккаунт, хранится ядром. |
| `USER_CERTIFICATE_PORT` | `IUserCertificatePort` (1)<br><sub>core-ports/user-certificate.port.ts</sub> | `UserCertificateInnercoopAdapter` | edubridge, marketplace | Сертификат пайщика — как его подписывать в документах и показывать в интерфейсе. |
| `USER_DATA_PORT` | `IUserDataPort` (5)<br><sub>core-ports/user-data.port.ts</sub> | `UserDataInnercoopAdapter` | capital, edubridge, marketplace | Пользовательские данные пайщика — записи «ключ→значение» в разрезе кооператива. |
| `USER_DIRECTORY_PORT` | `IUserDirectoryPort` (3)<br><sub>core-ports/user-directory.port.ts</sub> | `UserDirectoryInnercoopAdapter` | apps-catalog-proxy, capital, cardcoop, chatcoop, edubridge, greetings, marketplace | Справочник пользователей кооператива — учётные имена и роли. |
| `VAULT_PORT` | `IVaultPort` (1)<br><sub>core-ports/vault.port.ts</sub> | `VaultInnercoopAdapter` | apps-catalog-proxy, capital, cardcoop, chairman, edubridge, expenses, ku, marketplace, reports, soviet-robot | Ключи подписи, хранимые кооперативом. |
| `VERIFICATION_PORT` | `IVerificationPort` (2)<br><sub>core-ports/verification.port.ts</sub> | `VerificationInnercoopAdapter` | marketplace | Верификация личности пайщика — уровни подтверждения, которыми ядро отвечает на вопрос расширения «можно ли этому пайщику доверить действие». |
| `WALLET_WITHDRAW_PORT` | `IWalletWithdrawPort` (1)<br><sub>core-ports/wallet-withdraw.port.ts</sub> | `WalletWithdrawInnercoopAdapter` | edubridge | Заявка на возврат паевого взноса деньгами — та же, что пайщик подаёт из «Цифрового Кошелька»: подписанное заявление (док. |
| `PROGRAM_WALLET_PORT` | `IProgramWalletPort` (2)<br><sub>core-ports/wallet.port.ts</sub> | `ProgramWalletInnercoopAdapter` | capital, reports | Кошельки пайщика. |
| `USER_WALLET_PORT` | `IProgramWalletPort` (2)<br><sub>core-ports/wallet.port.ts</sub> | `UserWalletInnercoopAdapter` | capital, edubridge, marketplace | Кошельки пайщика. |

## Межрасширенческие порты

Реализует одно расширение, потребляют другие.

| Порт | Контракт | Реализует | Потребители | Назначение |
|---|---|---|---|---|
| `CHAIRMAN_APPROVALS_PORT` | `IChairmanApprovalsPort` (1)<br><sub>cross-plugin-ports/chairman-approvals.port.ts</sub> | `ChairmanInnercoopApprovalsAdapter` | edubridge* | Одобрения председателя — документы, которые ждут его второй подписи (договор УХД преподавателя, приложение к нему, коммит РИД и т. |
| `CHATCOOP_CALENDAR_PORT` | `IChatCoopCalendarPort` (1)<br><sub>cross-plugin-ports/chatcoop-calendar.port.ts</sub> | `ChatcoopInnercoopChatCoopCalendarAdapter` | — | Read-модель события календаря ChatCoop для межмодульного контракта (Capital и др.). |
| `COOP_CALENDAR_EVENT_NOTIFICATION_PORT` | `ICoopCalendarEventNotificationPort` (2)<br><sub>cross-plugin-ports/coop-calendar-event-notification.port.ts</sub> | — | chatcoop | Оповещения пайщиков о событиях кооперативного календаря (Novu / стол связи). |
| `EXPENSE_CHASSIS_PORT` | `IExpenseChassisPort` (12)<br><sub>cross-plugin-ports/expense-chassis.port.ts</sub> | `ExpensesInnercoopExpenseChassisAdapter` | capital, edubridge, marketplace | Шасси расходов (контракт `expense`): read-side для приложений-потребителей (capital, marketplace, EMP). |
| `MATRIX_ROOM_MESSAGING_PORT` | `IMatrixRoomMessagingPort` (4)<br><sub>cross-plugin-ports/matrix-room-messaging.port.ts</sub> | `ChatcoopInnercoopMatrixRoomMessagingAdapter` | capital* | Отправка сообщений в Matrix (Client-Server API) от имени сервисной учётки. |
| `POWERS_OF_ATTORNEY_PORT` | `IPowersOfAttorneyPort` (1)<br><sub>cross-plugin-ports/powers-of-attorney.port.ts</sub> | `KuPowersOfAttorneyService` | marketplace* | Доверенности кооператива — системный учёт (решение владельца 18.11.2026). |
| `PROJECT_CAPITAL_CLEARANCE_PORT` | `IProjectCapitalClearancePort` (2)<br><sub>cross-plugin-ports/project-capital-clearance.port.ts</sub> | `CapitalInnercoopProjectCapitalClearanceAdapter` | chatcoop* | Допуск к проекту Capital (подтверждённый appendix / makeClearance). |
| `PROJECT_COMMUNICATION_ARTIFACTS_PORT` | `IProjectCommunicationArtifactsPort` (8)<br><sub>cross-plugin-ports/project-communication-artifacts.port.ts</sub> | `ChatcoopInnercoopProjectCommunicationArtifactsAdapter` | capital*, chatcoop* | Сообщения Matrix в истории (текст и расшифрованное аудио). |
| `SOVIET_ROBOT_PORT` | `ISovietRobotPort` (2)<br><sub>cross-plugin-ports/soviet-robot.port.ts</sub> | `SovietRobotInnercoopAdapter` | marketplace* | Робот решений совета (расширение `soviet-robot`): прямой рычаг для расширений, которые ставят повестку и ждут решение здесь и сейчас. |

## Хуки

Реализует расширение, вызывает ядро: обратное направление.

| Порт | Контракт | Реализует | Потребители | Назначение |
|---|---|---|---|---|
| `DESKTOP_GRANTS_FILTER_REGISTRY_PORT` | `IDesktopGrantsFilterRegistryPort` (2)<br><sub>hooks/desktop-grants-filter.hook.ts</sub> | `ExtensionGrantsFilterRegistry` | edubridge | Сужение прав пайщика на столах ЧУЖОГО расширения. |
| `DESKTOP_GRANTS_REGISTRY_PORT` | `IDesktopGrantsRegistryPort` (1)<br><sub>hooks/desktop-grants.hook.ts</sub> | `ExtensionGrantsRegistry` | apps-catalog-proxy, capital, chairman, chatcoop, edubridge, expenses, greetings, ku, marketplace, powerup, reports, soviet-robot | Права пайщика на рабочем столе расширения. |
| `GLOBAL_SEARCH_REGISTRY_PORT` | `IGlobalSearchRegistryPort` (1)<br><sub>hooks/global-search.hook.ts</sub> | `GlobalSearchRegistry` | edubridge | Поставщик единого поиска. |
| `ORGANIZATION_LOOKUP_REGISTRY_PORT` | `IOrganizationLookupRegistryPort` (1)<br><sub>hooks/organization-lookup.hook.ts</sub> | `OrganizationLookupRegistry` | dadata | Поставщик сведений об организации из государственного реестра страны. |
| `REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT` | `IRegistrationDocumentParametersRegistryPort` (3)<br><sub>hooks/registration-document-parameters.hook.ts</sub> | `RegistrationDocumentParametersRegistry` | capital, edubridge, marketplace | Параметры оферты, которые расширение выдаёт вступающему пайщику. |
| `REGISTRATION_OFFER_FILTER_REGISTRY_PORT` | `IRegistrationOfferFilterRegistryPort` (2)<br><sub>hooks/registration-offer-filter.hook.ts</sub> | `ExtensionOfferFilterRegistry` | edubridge | Сужение витрины вступления: какие программы и оферты ЧУЖИХ расширений предлагать вступающему пайщику. |

Всего портов: 71.
