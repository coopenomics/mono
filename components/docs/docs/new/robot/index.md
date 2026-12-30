## Разработчикам

Робот совета — приложение каталога `@voskhod/autoboard`. GraphQL-операции робота объявляет схема приложения; в `@coopenomics/sdk` отдельных модулей нет. Запросы имеют префикс `autoboard*`:

**Чтение**

{{ app_operation("robot", "autoboardCouncil") }}

{{ app_operation("robot", "autoboardRegistry") }}

{{ app_operation("robot", "autoboardJournal") }}

{{ app_operation("robot", "autoboardKeys") }}

{{ app_operation("robot", "autoboardKeyStatus") }}

{{ app_operation("robot", "autoboardApprovalRegistry") }}

{{ app_operation("robot", "autoboardApprovalJournal") }}

**Управление**

{{ app_operation("robot", "autoboardDelegateKey") }}

{{ app_operation("robot", "autoboardRevokeKey") }}

{{ app_operation("robot", "autoboardRetryDecision") }}

{{ app_operation("robot", "autoboardRetryApproval") }}

Делегирование и ключи хранятся в контракте `soviet`; ручной голос члена совета подписывается классом `Classes.Vote` и остаётся приоритетным. Робот также ведёт реестр и журнал предварительных одобрений председателя и повторяет застрявшее одобрение операцией `autoboardRetryApproval`. Полная схема — `schema.graphql` приложения `@voskhod/autoboard`.
