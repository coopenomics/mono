## Разработчикам

Стол связи — приложение каталога `@voskhod/chatcoop`. GraphQL-операции имеют префикс `chatcoop*` (15 запросов и 12 мутаций) и доступны через общий GraphQL-шлюз узла.

**Аккаунт и приглашения**

{{ app_operation("chatcoop", "chatcoopGetAccountStatus") }}

{{ app_operation("chatcoop", "chatcoopMyRights") }}

{{ app_operation("chatcoop", "chatcoopCheckUsernameAvailability") }}

{{ app_operation("chatcoop", "chatcoopCreateAccount") }}

{{ app_operation("chatcoop", "chatcoopLinkExistingAccount") }}

{{ app_operation("chatcoop", "chatcoopListMyInvites") }}

{{ app_operation("chatcoop", "chatcoopListAllInvites") }}

{{ app_operation("chatcoop", "chatcoopCreateInvite") }}

{{ app_operation("chatcoop", "chatcoopRevokeInvite") }}

{{ app_operation("chatcoop", "chatcoopRestoreInvite") }}

**Календарь событий**

{{ app_operation("chatcoop", "chatcoopListCalendarRooms") }}

{{ app_operation("chatcoop", "chatcoopListCalendarEvents") }}

{{ app_operation("chatcoop", "chatcoopCreateCalendarEvent") }}

{{ app_operation("chatcoop", "chatcoopUpdateCalendarEvent") }}

{{ app_operation("chatcoop", "chatcoopDeleteCalendarEvent") }}

{{ app_operation("chatcoop", "chatcoopCreateCalendarIcsSubscription") }}

**Комнаты и переписка**

{{ app_operation("chatcoop", "chatcoopListProjectCommunicationRooms") }}

{{ app_operation("chatcoop", "chatcoopListNonProjectCommunicationRooms") }}

{{ app_operation("chatcoop", "chatcoopListSecretaryRooms") }}

{{ app_operation("chatcoop", "chatcoopCreateSecretaryRoom") }}

{{ app_operation("chatcoop", "chatcoopRemoveSecretaryRoom") }}

{{ app_operation("chatcoop", "chatcoopListUtcDatesWithNewRoomMessages") }}

{{ app_operation("chatcoop", "chatcoopGetRoomMessagesForUtcDate") }}

{{ app_operation("chatcoop", "chatcoopGetMaxOriginServerTsForRoom") }}

**Транскрипции звонков**

{{ app_operation("chatcoop", "chatcoopGetTranscriptions") }}

{{ app_operation("chatcoop", "chatcoopGetTranscription") }}

{{ app_operation("chatcoop", "chatcoopUpdateTranscriptionMemo") }}

Полный перечень — в `schema.graphql` приложения `@voskhod/chatcoop`.
