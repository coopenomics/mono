## Разработчикам

Робот совета — приложение каталога `@voskhod/autoboard`. GraphQL-операции робота объявляет схема приложения; в `@coopenomics/sdk` отдельных модулей нет. Запросы имеют префикс `autoboard*`:

**Чтение**

{{ app_operation("robot", "autoboardCouncil") }}

{{ app_operation("robot", "autoboardRegistry") }}

{{ app_operation("robot", "autoboardJournal") }}

{{ app_operation("robot", "autoboardKeys") }}

{{ app_operation("robot", "autoboardKeyStatus") }}

**Управление**

{{ app_operation("robot", "autoboardDelegateKey") }}

{{ app_operation("robot", "autoboardRevokeKey") }}

{{ app_operation("robot", "autoboardRetryDecision") }}

Делегирование и ключи хранятся в контракте `soviet`; ручной голос члена совета подписывается классом `Classes.Vote` и остаётся приоритетным. Полная схема — `schema.graphql` приложения `@voskhod/autoboard`.
