---
tags:
  - Пайщик
  - Член совета
  - Председатель
---

# Быстрый клиент

Быстрый клиент открывает переписку мессенджера прямо в рабочем столе.

![Быстрый клиент](/assets/new/chatcoop/chat/01-page.png)

При первом входе пайщик заводит учётную запись мессенджера: почта подставлена из профиля, пайщик задаёт имя пользователя и пароль. Кнопка «Продолжить» создаёт запись, после этого открываются комнаты кооператива и переписка. Той же учётной записью пайщик входит в мобильный клиент.

## Разработчикам

Быстрый клиент: учётная запись Matrix, права и история комнаты.

{{ app_operation("chatcoop", "chatcoopGetAccountStatus", "Статус Matrix аккаунта и iframe URL") }}

{{ app_operation("chatcoop", "chatcoopMyRights", "Права пайщика на Столе связи") }}

{{ app_operation("chatcoop", "chatcoopCheckUsernameAvailability", "Доступность Matrix username") }}

{{ app_operation("chatcoop", "chatcoopCreateAccount", "Создать Matrix аккаунт") }}

{{ app_operation("chatcoop", "chatcoopLinkExistingAccount", "Привязать существующий аккаунт") }}

{{ app_operation("chatcoop", "chatcoopListUtcDatesWithNewRoomMessages", "Даты с новыми сообщениями") }}

{{ app_operation("chatcoop", "chatcoopGetRoomMessagesForUtcDate", "История сообщений за сутки") }}

{{ app_operation("chatcoop", "chatcoopGetMaxOriginServerTsForRoom", "Последняя метка сообщений комнаты") }}
