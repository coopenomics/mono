---
tags:
  - Пайщик
  - Член совета
  - Председатель
---

# Комнаты секретаря

Комнаты секретаря — комнаты для звонков, в которых секретарь подключается сразу и ведёт транскрипцию.

![Комнаты секретаря](/assets/new/chatcoop/secretary-rooms/01-page.png)

Строка комнаты показывает название, тип и секретаря. Комнаты совета и пайщиков заводит кооператив, они показаны для справки. Кнопка «Создать комнату» заводит комнату секретаря, кнопка «Удалить» в строке убирает её. Запись звонка из такой комнаты попадает в [транскрипции](transcriptions.md).

## Разработчикам

Комнаты секретаря: создание, удаление и реестр комнат кооператива.

{{ app_operation("chatcoop", "chatcoopListSecretaryRooms", "Все комнаты реестра ChatCoop") }}

{{ app_operation("chatcoop", "chatcoopCreateSecretaryRoom", "Создать комнату с секретарём") }}

{{ app_operation("chatcoop", "chatcoopRemoveSecretaryRoom", "Удалить комнату секретаря") }}

{{ app_operation("chatcoop", "chatcoopListProjectCommunicationRooms", "Комнаты проектов Capital") }}

{{ app_operation("chatcoop", "chatcoopListNonProjectCommunicationRooms", "Комнаты вне проектов") }}
