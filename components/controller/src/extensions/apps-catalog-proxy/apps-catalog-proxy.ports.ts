import {
  ACCESS_TOKEN_PORT,
  ACCOUNT_PORT,
  APP_BRANCH_CARD_PORT,
  APP_POWERS_OF_ATTORNEY_PORT,
  CHAIN_CHANGES_PORT,
  CHAIN_PORT,
  COOP_CREDENTIAL_PORT,
  COOPERATIVE_VARS_PORT,
  DOCUMENT_PORT,
  DESKTOP_GRANTS_REGISTRY_PORT,
  EXTENSION_CONFIG_PORT,
  INDIVIDUAL_PORT,
  INTEGRATION_SETTINGS_PORT,
  LOGGER_PORT,
  NOTIFICATION_PORT,
  ORGANIZATION_LOOKUP_REGISTRY_PORT,
  ADDRESS_LOOKUP_REGISTRY_PORT,
  ORGANIZATION_PORT,
  PROJECT_CAPITAL_CLEARANCE_PORT,
  PROVIDER_APPS_PORT,
  SECRET_CIPHER_PORT,
  USER_DIRECTORY_PORT,
  VAULT_PORT,
  REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT,
  DOCUMENT_DECLARATION_PORT,
  ONBOARDING_STEP_REGISTRY_PORT,
  REGISTRATION_REGISTRY_PORT,
  AGREEMENT_CATALOG_PORT,
  BRANCH_PORT,
  COOPERATIVE_LOGO_PORT,
  COUNCIL_PORT,
  DOCUMENT_APPROVAL_PORT,
  EXPENSE_CHASSIS_PORT,
  LEDGER2_HISTORY_PORT,
  PAYMENT_DESK_PORT,
  PAYMENT_METHOD_PORT,
  POWERS_OF_ATTORNEY_PORT,
  PROGRAM_AGREEMENT_PORT,
  SOVIET_ROBOT_PORT,
  USER_AVATAR_PORT,
  USER_CERTIFICATE_PORT,
  USER_DATA_PORT,
  USER_WALLET_PORT,
  VERIFICATION_PORT,
  FILE_STORAGE_PORT,
  ROLE_ASSIGNMENTS_PORT,
  WALLET_WITHDRAW_PORT,
  PAYMENT_PORT,
  CHAIRMAN_APPROVALS_PORT,
  DECISION_DECLINE_REASON_PORT,
  MEMBER_EXIT_REGISTRY_PORT,
  GLOBAL_SEARCH_REGISTRY_PORT,
  DESKTOP_GRANTS_FILTER_REGISTRY_PORT,
  REGISTRATION_OFFER_FILTER_REGISTRY_PORT,
  CANDIDATE_PORT,
  PROGRAM_WALLET_PORT,
  MUTATION_LOG_PORT,
  FREE_DECISION_PORT,
  DECISION_TRACKING_PORT,
  CHAIN_DELTA_WAIT_PORT,
  MATRIX_ROOM_MESSAGING_PORT,
  PROJECT_COMMUNICATION_ARTIFACTS_PORT,
  MESSAGE_CHANNEL_PORT,
} from '@coopenomics/innercoop';

/**
 * Заявка папки apps-catalog-proxy: два расширения — «developer» (стол
 * разработчика) и «apps» («Приложения»). Цепь нужна столу «Приложения»:
 * оператор кооператива, его кошелёк у оператора и остаток AXON
 * читаются из цепи. Канал к провайдеру необязателен — без него витрина
 * показывает только встроенные расширения.
 *
 * Документы, реквизиты, учётные записи и опознание пайщика заявлены ради
 * приложений каталога в своих контейнерах (487-17): расширение принимает их
 * вызовы портов по сети и передаёт настоящим реализациям. Что из этого
 * доступно конкретному приложению, решает его собственная заявка.
 */
export const appsCatalogProxyPorts = {
  required: [
    DESKTOP_GRANTS_REGISTRY_PORT,
    LOGGER_PORT,
    VAULT_PORT,
    CHAIN_PORT,
    DOCUMENT_PORT,
    COOPERATIVE_VARS_PORT,
    ACCOUNT_PORT,
    ACCESS_TOKEN_PORT,
    // Уведомление председателю о запросе новых прав ядра приложения (487-37);
    // письма пайщикам по запросу приложений каталога (487-42).
    NOTIFICATION_PORT,
    // Справочник ролей для приложений каталога: кто председатель, кто в совете (487-42).
    USER_DIRECTORY_PORT,
    // Ключи внешних служб для приложений каталога из списка разрешённых служб (02.12.2026, 487-42).
    INTEGRATION_SETTINGS_PORT,
    // Перешифровка секретов снятого расширения ключом наследника (487-49).
    SECRET_CIPHER_PORT,
    // Установлено ли расширение — для приложений каталога (487-49, «Робот совета»).
    EXTENSION_CONFIG_PORT,
    // Реестр доверенностей кооператива для приложений каталога (03.12.2026, 487-43).
    APP_POWERS_OF_ATTORNEY_PORT,
    // Карточка кооперативного участка для «Кооперативного участка» (03.12.2026, 487-43).
    APP_BRANCH_CARD_PORT,
    // «Карта кооператора» (487-41): подпись документов сети ключом заверения
    // кооператива и анкета пайщика — ключ и карточки остаются в ядре.
    COOP_CREDENTIAL_PORT,
    INDIVIDUAL_PORT,
    ORGANIZATION_PORT,
    // «Стол заказов» в своём контейнере (03.12.2026, 487-46): порты, которые
    // приложение зовёт по сети, хук оферты во вступлении и объявления
    // наследника в реестрах ядра — шаги совета, документы, оферта и программа.
    REGISTRATION_DOCUMENT_PARAMETERS_REGISTRY_PORT,
    DOCUMENT_DECLARATION_PORT,
    ONBOARDING_STEP_REGISTRY_PORT,
    REGISTRATION_REGISTRY_PORT,
    AGREEMENT_CATALOG_PORT,
    BRANCH_PORT,
    COOPERATIVE_LOGO_PORT,
    COUNCIL_PORT,
    DOCUMENT_APPROVAL_PORT,
    EXPENSE_CHASSIS_PORT,
    LEDGER2_HISTORY_PORT,
    PAYMENT_DESK_PORT,
    PAYMENT_METHOD_PORT,
    POWERS_OF_ATTORNEY_PORT,
    PROGRAM_AGREEMENT_PORT,
    SOVIET_ROBOT_PORT,
    USER_AVATAR_PORT,
    USER_CERTIFICATE_PORT,
    USER_DATA_PORT,
    USER_WALLET_PORT,
    VERIFICATION_PORT,
    FILE_STORAGE_PORT,
    // «Стол образования» в своём контейнере (487-44): роли, возврат, платежи,
    // проверки выхода, единый поиск и сужающие политики для Благороста.
    ROLE_ASSIGNMENTS_PORT,
    WALLET_WITHDRAW_PORT,
    PAYMENT_PORT,
    MEMBER_EXIT_REGISTRY_PORT,
    GLOBAL_SEARCH_REGISTRY_PORT,
    DESKTOP_GRANTS_FILTER_REGISTRY_PORT,
    REGISTRATION_OFFER_FILTER_REGISTRY_PORT,
    // «Благорост» в своём контейнере (487-45): кандидаты, программные кошельки,
    // журнал мутаций, свободные решения и правила отслеживания решений.
    CANDIDATE_PORT,
    PROGRAM_WALLET_PORT,
    MUTATION_LOG_PORT,
    FREE_DECISION_PORT,
    DECISION_TRACKING_PORT,
    // Сигнал шлюзу ядра о подтверждённом Сбербанком платеже «Сберкассы» (13F-1).
    MESSAGE_CHANNEL_PORT,
  ],
  optional: [
    PROVIDER_APPS_PORT,
    // Ожидание дельты цепи парсером после транзакции («Благорост», 487-45).
    CHAIN_DELTA_WAIT_PORT,
    // Одобрения председателя и причина отклонения решения совета («Стол образования», 487-44).
    CHAIRMAN_APPROVALS_PORT,
    DECISION_DECLINE_REASON_PORT,
    // Живое обновление столов каталога по ленте ядра (487-37).
    CHAIN_CHANGES_PORT,
    // Анкета по ИНН у приложения каталога через посредника оркестратора (01.12.2026).
    ORGANIZATION_LOOKUP_REGISTRY_PORT,
    // Подсказки и проверка адреса анкеты у приложения каталога (C28-106).
    ADDRESS_LOOKUP_REGISTRY_PORT,
    // Допуск к проектам Благороста для «Стола связи» в приложении (487-42); без Благороста — никого.
    PROJECT_CAPITAL_CLEARANCE_PORT,
    // Анонсы компонентов и требований Благороста в Matrix-комнатах (487-45).
    MATRIX_ROOM_MESSAGING_PORT,
    PROJECT_COMMUNICATION_ARTIFACTS_PORT,
  ],
};
