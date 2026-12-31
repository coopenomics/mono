# Возможности платформы для приложений

<!-- Страница собрана из кода командой `node scripts/generate-capabilities.mjs`. Руками не править: описание каждой возможности — комментарий над её объявлением, ссылки на файлы стоят в разделах. Гейт `pnpm check` сверяет страницу с кодом. -->

Приложение каталога работает вне ядра кооператива: бэкенд — в своём контейнере, фронт — в изолированной рамке стола. Возможности платформы приложение получает тремя путями.

- **Порты ядра** — вызовы бэкенда приложения к ядру узла по сети: документы, реквизиты, письма, цепь. Приложение перечисляет порты в манифесте (`coopenomics.ports`), председатель кооператива разрешает их при установке.
- **Команды моста** — просьбы фронта в рамке к столу: подпись документа, переход по страницам, кнопки шапки, сохранение файла. Фронт зовёт их методами клиента `FrameBridge` из `@coopenomics/ui-kit`.
- **Порты приложения** — обратное направление: приложение объявляет порт в манифесте (`coopenomics.provides`), ядро зовёт его через посредника портов оркестратора.

Генератор собирает страницу из кода при каждом изменении: новую возможность страница показывает вместе с кодом. Описание возможности — комментарий над её объявлением в исходнике; ссылка на исходник стоит в каждом разделе.

Порядок выноса расширения из ядра в приложение описывает [APP-GUIDE.md](https://github.com/coopenomics/mono/blob/dev/components/app-kit/APP-GUIDE.md). Порты внутри процесса ядра (для расширений, которые пока работают в ядре) — [PORTS.md](https://github.com/coopenomics/mono/blob/dev/components/innercoop/PORTS.md).

## Порты ядра для бэкенда приложения

Вызов — `POST /v1/internal/ports/<порт>/<метод>` через `@coopenomics/extension-sdk`. Ядро исполняет только методы из перечня ниже и только для приложения, которому председатель разрешил порт. Источник: [remote-ports.catalog.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/remote-ports.catalog.ts), ключ `REMOTE_PORTS`.

| Порт | Методы | Назначение |
|---|---|---|
| [`document`](#port-document) | `generate`, `getByHash`, `validateSigned`, `buildAggregate`, `fetchFromPeer`, `countersignAsCoop` | Документы: сформировать по шаблону, найти, проверить подпись, собрать агрегат, запросить у партнёра и удостоверить ключом кооператива. |
| [`cooperativeVars`](#port-cooperativevars) | `get` | Реквизиты кооператива узла. |
| [`accessToken`](#port-accesstoken) | `identify` | Опознание пайщика по токену доступа — вместо секрета ядра в контейнере. |
| [`account`](#port-account) | `getDisplayName`, `getAccount`, `getAccounts` | Учётные записи пайщиков: отображаемое имя, учётная запись и перечень с личными данными (ФИО, тип, статус членства, дата рождения). |
| [`notification`](#port-notification) | `notifyUser`, `notifyEmail`, `getDeliveries` | Уведомления: письмо пайщику и состояние доставки. |
| [`userDirectory`](#port-userdirectory) | `findByRoles`, `findBySubject`, `findByUsername` | Справочник пользователей: кто председатель, кто в совете; пайщик по идентификатору учётки CoopID — «Карта кооператора» сопоставляет уведомление сети с пайщиком (487-41). |
| [`liveFeed`](#port-livefeed) | `publish` | Сигнал живого обновления экранов приложения (487-39, слово владельца 30.11.2026): «таблица изменилась», без данных строки. |
| [`events.chain`](#port-events-chain) | — (право читать поток) | Тема шины событий узла `chain` — действия и изменения таблиц цепи кооператива (487-42). |
| [`events.core`](#port-events-core) | — (право читать поток) | Тема шины событий узла `core` — события ядра кооператива (487-42). |
| [`chain`](#port-chain) | `transact`, `getSingleRow`, `queryRows`, `getAllRows` | `getAllRows` — малые таблицы настроек (участки, периоды, экономика); растущие таблицы читаются по индексу — `queryRows` (03.12.2026, 487-46). |
| [`integration.matrix`](#port-integration-matrix) | `get` | Ключи и адреса внешней службы контура (02.12.2026, 487-42). |
| [`integration.livekit`](#port-integration-livekit) | `get` | Адрес и ключи LiveKit — токены звонков и агент-секретарь; правила — как у `integration.matrix`. |
| [`integration.openai`](#port-integration-openai) | `get` | Ключ, адрес и модель Whisper сервиса OpenAI — расшифровка звонков; правила — как у `integration.matrix`. |
| [`integration.cardcoop_client`](#port-integration-cardcoop-client) | `get` | Реквизиты клиента card.coop в CoopID кооператива — «Карта кооператора» (487-41). |
| [`integration.geocoder`](#port-integration-geocoder) | `get` | Ключ и адрес геокодера — координаты пунктов выдачи «Стола заказов» (487-46). |
| [`integration.github`](#port-integration-github) | `get` | Токен GitHub — синхронизация коммитов и репозиториев «Благороста» (487-45). |
| [`maps.yandex`](#port-maps-yandex) | — (право рамки) | Яндекс Карты в рамке приложения (04.12.2026, 487-46): ядро открывает странице рамки домены JS API Яндекс Карт, стол передаёт ей ключ карт кооператива командой `init`. |
| [`documents.sign`](#port-documents-sign) | — (право рамки) | Подпись своих документов без окна стола (04.12.2026, 487-46). |
| [`device.camera`](#port-device-camera) | — (право рамки) | Камера для сканирования кодов (04.12.2026, 487-46). |
| [`capitalProjectRooms`](#port-capitalprojectrooms) | `listUsernamesWithConfirmedProjectClearance`, `canReadProjectCommunication`, `roomAssigned`, `memberLinked` | Комнаты проектов Благороста для «Стола связи» в приложении (02.12.2026, 487-42): допуск к проекту, право читать переписку проекта, адрес комнаты проекта и привязка пайщика к Matrix — Благоросту. |
| [`node`](#port-node) | `urls`, `settings` | Публичные адреса узла: стол пайщика и API (02.12.2026, 487-42). |
| [`powersOfAttorney`](#port-powersofattorney) | `nextNumber`, `register`, `resolve`, `list` | Реестр доверенностей кооператива (03.12.2026, 487-43). |
| [`branchCard`](#port-branchcard) | `create`, `list` | Карточка кооперативного участка (03.12.2026, 487-43): ядро сверяет участок и председателя с цепью и собирает карточку из реквизитов кооператива. |
| [`extensionConfig`](#port-extensionconfig) | `isEnabled` | Установлено ли расширение кооператива: «Робот совета» показывает решения только установленных расширений. |
| [`coopCredential`](#port-coopcredential) | `getChainId`, `getTrustChain`, `getPermissionKey`, `signDocument`, `publishNetworkWebhookKey` | Ключ заверения кооператива (03.12.2026, 487-41): сеть, цепочка признания, ключ разрешения из цепи, подпись документа сети карт и публикация ключа уведомлений сети. |
| [`identity`](#port-identity) | `get` | Анкета пайщика целиком: паспорт, адрес, реквизиты (487-41). |
| [`agreementCatalog`](#port-agreementcatalog) | `getAgreementById` | Справочник соглашений кооператива. |
| [`branch`](#port-branch) | `getBranch`, `getBranches` | Кооперативные участки из цепи. |
| [`cooperativeLogo`](#port-cooperativelogo) | `getLogoUrl`, `remove`, `upload` | Логотип кооператива для витрины и документов. |
| [`council`](#port-council) | `ensureProgram`, `getCoagreement`, `getDecisions`, `getPrograms` | Программы ЦПП кооператива, соглашения о них и решения совета. |
| [`documentApproval`](#port-documentapproval) | `isStepApproved`, `proposeOnboardingStep` | Утверждена ли советом редакция документа шага онбординга и предложение шага. |
| [`documentData`](#port-documentdata) | `saveData` | Данные документа для генератора по номеру шаблона (порт документов, метод `saveData`). |
| [`expenseChassis`](#port-expensechassis) | `attachPlanToProposal`, `listPlans`, `listProposalsByOwner`, `readProposalByHash`, `snapshotRequisites`, `validateRequisites` | Шасси расходов: планы участков, сметы программ, реквизиты, привязка к предложению совета. |
| [`ledger2History`](#port-ledger2history) | `getAccounts`, `getHistory`, `getWallets` | История ledger2: счета, кошельки, операции. |
| [`organization`](#port-organization) | `findByUsername` | Реквизиты организации-пайщика. |
| [`paymentDesk`](#port-paymentdesk) | `confirmers`, `createSystemOutgoingPayment`, `declinePayoutRequest`, `dropPayoutRequest`, `getPayments`, `getPayoutRequest`, `registerPayoutRequest`, `releasePayoutRequest`, `setPaymentStatus` | Касса кооператива: платежи и заявки на выплату. |
| [`paymentMethod`](#port-paymentmethod) | `get`, `list` | Способы оплаты пайщика. |
| [`coopAuthorities`](#port-coopauthorities) | `listLapsedAuthorities` | Полномочия кооператива с истёкшим сроком (порт доверенностей ядра). |
| [`programAgreement`](#port-programagreement) | `findProgramSignature`, `signProgramAgreement` | Подпись соглашения о программе ЦПП. |
| [`sovietRobot`](#port-sovietrobot) | `isEnabled`, `requestDecision` | «Робот совета»: решения совета по запросу; без приложения робота — ручной путь. |
| [`userAvatar`](#port-useravatar) | `getAvatarUrl`, `getAvatarUrls` | Аватар пайщика. |
| [`userCertificate`](#port-usercertificate) | `getCertificateByUsername` | Сертификат пайщика: ФИО и реквизиты для документов. |
| [`userData`](#port-userdata) | `get`, `save` | Данные пайщика по ключу (настройки поставщика, адреса). |
| [`userWallet`](#port-userwallet) | `findByUsername`, `findByWallet`, `findByWalletAndUsername` | Кошельки программ пайщика. |
| [`verification`](#port-verification) | `checkRequired` | Обязательная верификация личности перед действием. |
| [`fileStorage`](#port-filestorage) | `put`, `getReadUrl`, `delete`, `head` | Фотографии предложений и гарантийных возвратов. |
| [`extensionRow`](#port-extensionrow) | `findByName`, `patchConfig`, `ensure`, `migrate` | Настройки и отметки подключения советом — своя строка реестра расширений узла. |
| [`roleAssignments`](#port-roleassignments) | `rolesOf`, `holdersOf` | Назначаемые роли приложения: роли пайщика и список держателей роли. |
| [`walletWithdraw`](#port-walletwithdraw) | `createWithdraw` | Возврат паевого взноса из кошелька программы (заявка и платёж в ядре). |
| [`payment`](#port-payment) | `findByHash`, `findPayoutRequestByHash` | Состояние платежа и заявки на выплату шлюза по хэшу. |
| [`chairmanApprovals`](#port-chairmanapprovals) | `list` | Одобрения председателя по документам программы. |
| [`decisionDeclineReason`](#port-decisiondeclinereason) | `getDeclineReason` | Пояснение председателя к отклонению решения совета. |
| [`candidate`](#port-candidate) | `getCandidates`, `findByUsername` | Кандидаты во вступлении: список и поиск по имени аккаунта. |
| [`programWallet`](#port-programwallet) | `getProgramWallet` | Программный кошелёк ЦПП пайщика по ключу программы. |
| [`mutationLog`](#port-mutationlog) | `findAll`, `findById`, `create` | Журнал мутаций кооператива: чтение списка и записи по id. |
| [`chainDeltaWait`](#port-chaindeltawait) | `afterTransact` | Ожидание обработки дельты цепи парсером после транзакции. |
| [`freeDecision`](#port-freedecision) | `createProjectOfFreeDecision`, `generateProjectOfFreeDecisionDocument`, `publishProjectOfFreeDecision` | Свободные решения совета: создание проекта, генерация документа и публикация. |
| [`decisionTracking`](#port-decisiontracking) | `registerTrackingRule` | Регистрация правила отслеживания решения совета для онбординга. |
| [`matrixRoomMessaging`](#port-matrixroommessaging) | `sendTextMessage`, `sendTextMessageAndPin`, `replaceTextMessage`, `unpinAndRedactAnnouncement` | Отправка, замена и снятие объявлений в комнатах проектов Matrix («Стол связи»). |
| [`projectCommunicationArtifacts`](#port-projectcommunicationartifacts) | `listCommunicationRoomsForProject`, `listNonProjectCommunicationRooms`, `listUtcDatesWithNewMessages`, `getMessagesForRoomAndUtcDate`, `getMaxOriginServerTsForRoom`, `listCompletedTranscriptionsEndedAfter`, `getMaxCompletedEndedAtForRooms`, `renderCompletedCallTranscriptionMarkdown` | Чтение комнат, переписки и расшифровок звонков проектов («Стол связи»). |
| [`legacyData.capital`](#port-legacydata-capital) | `describe`, `page` | Перенос данных снятого расширения «Благорост» (487-45): 34 таблицы `capital_*` и конфиг строки `capital` с перешифровкой токена GitHub. |
| [`aiAssistant`](#port-aiassistant) | `invokeMention` | Вызов @ai по @упоминанию из комментариев изолированных приложений (только read-only). |
| [`federation.sync`](#port-federation-sync) | `publishChange`, `listPeers` | Репликация каталогов и список соседей Федерации v4.0 (`FEDERATION_SYNC_PORT`, 99D-4): публикация обезличенных изменений в `intercoop_changelog` и чтение активных рёбер без доступа к ключам узла. |
| [`federation.route`](#port-federation-route) | `reserve`, `commit`, `release`, `sendCommand` | Маршрутизация и двухфазный каскадный резерв Федерации v4.0 (`FEDERATION_ROUTE_PORT`, 99D-4): `reserve → HoldTicket → commit / release` и адресные команды по графу без прямого выхода контейнера к чужим узлам. |
| [`federation.clearing`](#port-federation-clearing) | `recordObligation`, `getEdgeBalance`, `getConversionRate` | Он-чейн учёт обязательств и курсы конвертации Федерации v4.0 (`FEDERATION_CLEARING_PORT`, 99D-4): запись обязательств по ребру, чтение остатков и котировок валют. |
| `memberTransact` | — (право команды моста [`transact`](#bridge-transact)) | Право, которым председатель разрешает приложению запрашивать подпись пайщика. |

### `document` { #port-document }

Методы: `generate`, `getByHash`, `validateSigned`, `buildAggregate`, `fetchFromPeer`, `countersignAsCoop`.

Документы: сформировать по шаблону, найти, проверить подпись, собрать агрегат, запросить у партнёра и удостоверить ключом кооператива.

### `cooperativeVars` { #port-cooperativevars }

Методы: `get`.

Реквизиты кооператива узла.

### `accessToken` { #port-accesstoken }

Методы: `identify`.

Опознание пайщика по токену доступа — вместо секрета ядра в контейнере.

### `account` { #port-account }

Методы: `getDisplayName`, `getAccount`, `getAccounts`.

Учётные записи пайщиков: отображаемое имя, учётная запись и перечень с личными данными (ФИО, тип, статус членства, дата рождения). Перечень открыт 30.11.2026 словом владельца для выноса «Рассылок» (487-42); председатель видит право в согласии при установке.

### `notification` { #port-notification }

Методы: `notifyUser`, `notifyEmail`, `getDeliveries`.

Уведомления: письмо пайщику и состояние доставки. Сценарий письма — только из `REMOTE_NOTIFICATION_WORKFLOWS`: служебные сценарии ядра (вход, подписи, решения совета) приложению недоступны.

### `userDirectory` { #port-userdirectory }

Методы: `findByRoles`, `findBySubject`, `findByUsername`.

Справочник пользователей: кто председатель, кто в совете; пайщик по идентификатору учётки CoopID — «Карта кооператора» сопоставляет уведомление сети с пайщиком (487-41).

### `liveFeed` { #port-livefeed }

Методы: `publish`.

Сигнал живого обновления экранов приложения (487-39, слово владельца 30.11.2026): «таблица изменилась», без данных строки. Стол передаёт его рамке приложения, рамка перечитывает экран.

### `events.chain` { #port-events-chain }

Методы: нет — порт даёт право читать поток событий.

Тема шины событий узла `chain` — действия и изменения таблиц цепи кооператива (487-42). У темы нет методов по сети: это право читать поток Redis `bus:<кооператив>:chain`. Оно стоит в заявке рядом с портами и проходит то же согласие председателя; роль Redis с этим правом заводит оркестратор.

### `events.core` { #port-events-core }

Методы: нет — порт даёт право читать поток событий.

Тема шины событий узла `core` — события ядра кооператива (487-42). Право читать поток Redis `bus:<кооператив>:core`, без методов по сети; согласие и роль Redis — как у `events.chain`.

### `chain` { #port-chain }

Методы: `transact`, `getSingleRow`, `queryRows`, `getAllRows`.

`getAllRows` — малые таблицы настроек (участки, периоды, экономика); растущие таблицы читаются по индексу — `queryRows` (03.12.2026, 487-46).

### `integration.matrix` { #port-integration-matrix }

Методы: `get`.

Ключи и адреса внешней службы контура (02.12.2026, 487-42). Порт на службу свой: в согласии председатель видит каждую службу отдельно. Ядро дополнительно сверяет пакет со списком разрешённых служб (`integration-settings-innercoop.adapter.ts`).

### `integration.livekit` { #port-integration-livekit }

Методы: `get`.

Адрес и ключи LiveKit — токены звонков и агент-секретарь; правила — как у `integration.matrix`.

### `integration.openai` { #port-integration-openai }

Методы: `get`.

Ключ, адрес и модель Whisper сервиса OpenAI — расшифровка звонков; правила — как у `integration.matrix`.

### `integration.cardcoop_client` { #port-integration-cardcoop-client }

Методы: `get`.

Реквизиты клиента card.coop в CoopID кооператива — «Карта кооператора» (487-41).

### `integration.geocoder` { #port-integration-geocoder }

Методы: `get`.

Ключ и адрес геокодера — координаты пунктов выдачи «Стола заказов» (487-46).

### `integration.github` { #port-integration-github }

Методы: `get`.

Токен GitHub — синхронизация коммитов и репозиториев «Благороста» (487-45).

### `maps.yandex` { #port-maps-yandex }

Методы: нет — порт даёт право окну приложения, бэкенд его не вызывает.

Яндекс Карты в рамке приложения (04.12.2026, 487-46): ядро открывает странице рамки домены JS API Яндекс Карт, стол передаёт ей ключ карт кооператива командой `init`. Методов у порта нет — право касается рамки, а не бэкенда (`app-frame-capabilities.service.ts`).

### `documents.sign` { #port-documents-sign }

Методы: нет — порт даёт право окну приложения, бэкенд его не вызывает.

Подпись своих документов без окна стола (04.12.2026, 487-46). Право рамки: стол подписывает ключом пайщика сразу, если документ сформировало ядро и его шаблон пакет объявил своим; документы ядра и других приложений — в окне всегда (`app-silent-sign.service.ts`). Методов у порта нет.

### `device.camera` { #port-device-camera }

Методы: нет — порт даёт право окну приложения, бэкенд его не вызывает.

Камера для сканирования кодов (04.12.2026, 487-46). Право рамки: изолированной рамке браузер камеру не даёт, поэтому по команде моста `scan` камеру открывает стол в своём окне и возвращает рамке только распознанный код. Методов у порта нет.

### `capitalProjectRooms` { #port-capitalprojectrooms }

Методы: `listUsernamesWithConfirmedProjectClearance`, `canReadProjectCommunication`, `roomAssigned`, `memberLinked`.

Комнаты проектов Благороста для «Стола связи» в приложении (02.12.2026, 487-42): допуск к проекту, право читать переписку проекта, адрес комнаты проекта и привязка пайщика к Matrix — Благоросту.

### `node` { #port-node }

Методы: `urls`, `settings`.

Публичные адреса узла: стол пайщика и API (02.12.2026, 487-42). Из них приложение собирает ссылки в письмах и ленте календаря. Адреса несекретны.

### `powersOfAttorney` { #port-powersofattorney }

Методы: `nextNumber`, `register`, `resolve`, `list`.

Реестр доверенностей кооператива (03.12.2026, 487-43). Реестр и сквозной номер ведёт ядро; приложение сообщает о доверенностях своего типа и читает только их. Типы пакета — `POWER_OF_ATTORNEY_TYPES` ядра.

### `branchCard` { #port-branchcard }

Методы: `create`, `list`.

Карточка кооперативного участка (03.12.2026, 487-43): ядро сверяет участок и председателя с цепью и собирает карточку из реквизитов кооператива. Открыт только «Кооперативному участку».

### `extensionConfig` { #port-extensionconfig }

Методы: `isEnabled`.

Установлено ли расширение кооператива: «Робот совета» показывает решения только установленных расширений. Конфиг расширения не отдаётся — в нём бывают ключи.

### `coopCredential` { #port-coopcredential }

Методы: `getChainId`, `getTrustChain`, `getPermissionKey`, `signDocument`, `publishNetworkWebhookKey`.

Ключ заверения кооператива (03.12.2026, 487-41): сеть, цепочка признания, ключ разрешения из цепи, подпись документа сети карт и публикация ключа уведомлений сети. Подписывает ядро, ключ приложению не передаётся; круг пакетов ограничивает `coop-credential.remote.ts`.

### `identity` { #port-identity }

Методы: `get`.

Анкета пайщика целиком: паспорт, адрес, реквизиты (487-41). Председатель видит право в согласии отдельно от `account`; круг пакетов ограничивает `member-identity.remote.ts`.

### `agreementCatalog` { #port-agreementcatalog }

Методы: `getAgreementById`.

Справочник соглашений кооператива.

### `branch` { #port-branch }

Методы: `getBranch`, `getBranches`.

Кооперативные участки из цепи.

### `cooperativeLogo` { #port-cooperativelogo }

Методы: `getLogoUrl`, `remove`, `upload`.

Логотип кооператива для витрины и документов.

### `council` { #port-council }

Методы: `ensureProgram`, `getCoagreement`, `getDecisions`, `getPrograms`.

Программы ЦПП кооператива, соглашения о них и решения совета.

### `documentApproval` { #port-documentapproval }

Методы: `isStepApproved`, `proposeOnboardingStep`.

Утверждена ли советом редакция документа шага онбординга и предложение шага.

### `documentData` { #port-documentdata }

Методы: `saveData`.

Данные документа для генератора по номеру шаблона (порт документов, метод `saveData`).

### `expenseChassis` { #port-expensechassis }

Методы: `attachPlanToProposal`, `listPlans`, `listProposalsByOwner`, `readProposalByHash`, `snapshotRequisites`, `validateRequisites`.

Шасси расходов: планы участков, сметы программ, реквизиты, привязка к предложению совета.

### `ledger2History` { #port-ledger2history }

Методы: `getAccounts`, `getHistory`, `getWallets`.

История ledger2: счета, кошельки, операции.

### `organization` { #port-organization }

Методы: `findByUsername`.

Реквизиты организации-пайщика.

### `paymentDesk` { #port-paymentdesk }

Методы: `confirmers`, `createSystemOutgoingPayment`, `declinePayoutRequest`, `dropPayoutRequest`, `getPayments`, `getPayoutRequest`, `registerPayoutRequest`, `releasePayoutRequest`, `setPaymentStatus`.

Касса кооператива: платежи и заявки на выплату.

### `paymentMethod` { #port-paymentmethod }

Методы: `get`, `list`.

Способы оплаты пайщика.

### `coopAuthorities` { #port-coopauthorities }

Методы: `listLapsedAuthorities`.

Полномочия кооператива с истёкшим сроком (порт доверенностей ядра).

### `programAgreement` { #port-programagreement }

Методы: `findProgramSignature`, `signProgramAgreement`.

Подпись соглашения о программе ЦПП.

### `sovietRobot` { #port-sovietrobot }

Методы: `isEnabled`, `requestDecision`.

«Робот совета»: решения совета по запросу; без приложения робота — ручной путь.

### `userAvatar` { #port-useravatar }

Методы: `getAvatarUrl`, `getAvatarUrls`.

Аватар пайщика.

### `userCertificate` { #port-usercertificate }

Методы: `getCertificateByUsername`.

Сертификат пайщика: ФИО и реквизиты для документов.

### `userData` { #port-userdata }

Методы: `get`, `save`.

Данные пайщика по ключу (настройки поставщика, адреса).

### `userWallet` { #port-userwallet }

Методы: `findByUsername`, `findByWallet`, `findByWalletAndUsername`.

Кошельки программ пайщика.

### `verification` { #port-verification }

Методы: `checkRequired`.

Обязательная верификация личности перед действием.

### `fileStorage` { #port-filestorage }

Методы: `put`, `getReadUrl`, `delete`, `head`.

Фотографии предложений и гарантийных возвратов. Первый аргумент — правила хранилища; ядро принимает только свои (`MARKETPLACE_BUCKETS`), тело файла приходит строкой base64.

### `extensionRow` { #port-extensionrow }

Методы: `findByName`, `patchConfig`, `ensure`, `migrate`.

Настройки и отметки подключения советом — своя строка реестра расширений узла.

### `roleAssignments` { #port-roleassignments }

Методы: `rolesOf`, `holdersOf`.

Назначаемые роли приложения: роли пайщика и список держателей роли.

### `walletWithdraw` { #port-walletwithdraw }

Методы: `createWithdraw`.

Возврат паевого взноса из кошелька программы (заявка и платёж в ядре).

### `payment` { #port-payment }

Методы: `findByHash`, `findPayoutRequestByHash`.

Состояние платежа и заявки на выплату шлюза по хэшу.

### `chairmanApprovals` { #port-chairmanapprovals }

Методы: `list`.

Одобрения председателя по документам программы.

### `decisionDeclineReason` { #port-decisiondeclinereason }

Методы: `getDeclineReason`.

Пояснение председателя к отклонению решения совета.

### `candidate` { #port-candidate }

Методы: `getCandidates`, `findByUsername`.

Кандидаты во вступлении: список и поиск по имени аккаунта.

### `programWallet` { #port-programwallet }

Методы: `getProgramWallet`.

Программный кошелёк ЦПП пайщика по ключу программы.

### `mutationLog` { #port-mutationlog }

Методы: `findAll`, `findById`, `create`.

Журнал мутаций кооператива: чтение списка и записи по id.

### `chainDeltaWait` { #port-chaindeltawait }

Методы: `afterTransact`.

Ожидание обработки дельты цепи парсером после транзакции.

### `freeDecision` { #port-freedecision }

Методы: `createProjectOfFreeDecision`, `generateProjectOfFreeDecisionDocument`, `publishProjectOfFreeDecision`.

Свободные решения совета: создание проекта, генерация документа и публикация.

### `decisionTracking` { #port-decisiontracking }

Методы: `registerTrackingRule`.

Регистрация правила отслеживания решения совета для онбординга.

### `matrixRoomMessaging` { #port-matrixroommessaging }

Методы: `sendTextMessage`, `sendTextMessageAndPin`, `replaceTextMessage`, `unpinAndRedactAnnouncement`.

Отправка, замена и снятие объявлений в комнатах проектов Matrix («Стол связи»).

### `projectCommunicationArtifacts` { #port-projectcommunicationartifacts }

Методы: `listCommunicationRoomsForProject`, `listNonProjectCommunicationRooms`, `listUtcDatesWithNewMessages`, `getMessagesForRoomAndUtcDate`, `getMaxOriginServerTsForRoom`, `listCompletedTranscriptionsEndedAfter`, `getMaxCompletedEndedAtForRooms`, `renderCompletedCallTranscriptionMarkdown`.

Чтение комнат, переписки и расшифровок звонков проектов («Стол связи»).

### `legacyData.capital` { #port-legacydata-capital }

Методы: `describe`, `page`.

Перенос данных снятого расширения «Благорост» (487-45): 34 таблицы `capital_*` и конфиг строки `capital` с перешифровкой токена GitHub. Только для пакета-наследника `@voskhod/capital`.

### `aiAssistant` { #port-aiassistant }

Методы: `invokeMention`.

Вызов @ai по @упоминанию из комментариев изолированных приложений (только read-only).

### `federation.sync` { #port-federation-sync }

Методы: `publishChange`, `listPeers`.

Репликация каталогов и список соседей Федерации v4.0 (`FEDERATION_SYNC_PORT`, 99D-4): публикация обезличенных изменений в `intercoop_changelog` и чтение активных рёбер без доступа к ключам узла.

### `federation.route` { #port-federation-route }

Методы: `reserve`, `commit`, `release`, `sendCommand`.

Маршрутизация и двухфазный каскадный резерв Федерации v4.0 (`FEDERATION_ROUTE_PORT`, 99D-4): `reserve → HoldTicket → commit / release` и адресные команды по графу без прямого выхода контейнера к чужим узлам.

### `federation.clearing` { #port-federation-clearing }

Методы: `recordObligation`, `getEdgeBalance`, `getConversionRate`.

Он-чейн учёт обязательств и курсы конвертации Федерации v4.0 (`FEDERATION_CLEARING_PORT`, 99D-4): запись обязательств по ребру, чтение остатков и котировок валют.

## Письма приложений

Письмо пайщику приложение отправляет портом `notification` по сценарию из этого перечня. Служебные сценарии ядра (вход, подписи, решения совета) приложению закрыты. Источник: [remote-ports.catalog.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/remote-ports.catalog.ts), ключи `REMOTE_NOTIFICATION_WORKFLOWS` и `PACKAGE_NOTIFICATION_WORKFLOWS`.

| Сценарий | Название | Кому открыт |
|---|---|---|
| `pozdravlenie-s-dnem-rozhdeniya` | Поздравление с днём рождения | любому приложению с портом `notification` |
| `informatsionnaya-rassylka` | Информационная рассылка кооператива | любому приложению с портом `notification` |
| `uvedomlenie-o-novom-sobytii-kalendarya-kooperativa` | Уведомление о новом событии календаря кооператива | `@voskhod/chatcoop` |
| `uvedomlenie-ob-izmenenii-sobytiya-kalendarya-kooperativa` | Уведомление об изменении события календаря кооператива | `@voskhod/chatcoop` |
| `priglashenie-v-kooperativnyy-messendzher` | Приглашение в кооперативный мессенджер | `@voskhod/chatcoop` |
| `golosovanie-sobraniya-uchastka-nachalos` | Голосование собрания участка началось | `@voskhod/ku` |
| `napominanie-o-sobranii-uchastka` | Напоминание о собрании участка | `@voskhod/ku` |
| `novaya-zayavka-doverennogo-litsa-uchastka` | Новая заявка доверенного лица участка | `@voskhod/ku` |
| `zayavka-doverennogo-litsa-rassmotrena` | Заявка доверенного лица рассмотрена | `@voskhod/ku` |
| `reshenie-soveta-po-materialnoy-pomoschi` | Решение совета по материальной помощи | `@voskhod/marketplace` |
| `materialnaya-pomosch-vyplachena` | Материальная помощь выплачена | `@voskhod/marketplace` |
| `postavschik-otmenil-priyomku-na-pvz` | Поставщик отменил приёмку на ПВЗ | `@voskhod/marketplace` |
| `akt-priyomki-ekspeditorom-ozhidaet-podpisi-postavschika` | Акт приёмки экспедитором ожидает подписи поставщика | `@voskhod/marketplace` |
| `novaya-zadacha-kassiru-vyplata-postavschiku` | Задача кассы — выплата поставщику | `@voskhod/marketplace` |
| `vlozhenie-imushchestvom-reshenie` | Решение совета по паевому взносу имуществом в участок | `@voskhod/marketplace` |
| `vlozhenie-imushchestvom-podano` | Заявление о паевом взносе имуществом в участок | `@voskhod/marketplace` |
| `vlozhenie-vozmeshcheno` | Возмещение паевого взноса инициатора участка | `@voskhod/marketplace` |
| `vydacha-zhdyot-zakryvayuschey-podpisi` | Выдача ждёт закрывающей подписи | `@voskhod/marketplace` |
| `sovet-reshil-po-vydache-imuschestva` | Совет решил по выдаче имущества | `@voskhod/marketplace` |
| `noviy-zakaz-postavschiku` | Новый заказ поставщику | `@voskhod/marketplace` |
| `novaya-zayavka-postavschika-na-dopusk` | Новая заявка поставщика на допуск | `@voskhod/marketplace` |
| `predlozhenie-proshlo-moderatsiyu` | Предложение прошло модерацию | `@voskhod/marketplace` |
| `novoe-predlozhenie-na-moderatsii` | Новое предложение на модерации | `@voskhod/marketplace` |
| `predlozhenie-otkloneno-moderatsiey` | Предложение отклонено модерацией | `@voskhod/marketplace` |
| `zakaz-otklonyon-postavschikom` | Заказ отклонён поставщиком | `@voskhod/marketplace` |
| `zakaz-gotov-k-polucheniyu` | Имущество готово к получению | `@voskhod/marketplace` |
| `otkaz-ot-polucheniya-zakaza` | Отказ от получения заказа | `@voskhod/marketplace` |
| `reshenie-po-zayavleniyu-na-garantiyniy-vozvrat` | Решение по заявлению на гарантийный возврат | `@voskhod/marketplace` |
| `garantiyniy-vozvrat-zavershyon` | Гарантийный возврат завершён | `@voskhod/marketplace` |
| `novoe-zayavlenie-na-garantiyniy-vozvrat` | Новое заявление на гарантийный возврат | `@voskhod/marketplace` |
| `sovet-reshil-po-garantiynomu-vozvratu` | Совет решил по гарантийному возврату | `@voskhod/marketplace` |
| `priglashenie-ostavit-otzyv` | Приглашение оставить отзыв | `@voskhod/marketplace` |
| `obespechitelnaya-chast-spisana` | Списание обеспечительной части паевого взноса | `@voskhod/marketplace` |
| `zayavka-postavschika-na-dopusk-odobrena` | Заявка поставщика на допуск одобрена | `@voskhod/marketplace` |
| `garantiynaya-pretenziya-postavschiku` | Гарантийная претензия поставщику | `@voskhod/marketplace` |
| `vyplata-postavschiku-podtverzhdena-kassirom` | Выплата поставщику подтверждена кассиром | `@voskhod/marketplace` |
| `kassir-otkazal-v-vyplate-postavschiku` | Кассир отказал в выплате поставщику | `@voskhod/marketplace` |
| `srok-dostupa-k-kursu-zakanchivaetsya` | Срок доступа к курсу заканчивается | `@voskhod/edubridge` |
| `dostup-k-kursu-otkryt` | Доступ к курсу открыт | `@voskhod/edubridge` |
| `vydacha-dostupa-trebuet-vmeshatelstva` | Выдача доступа требует вмешательства | `@voskhod/edubridge` |
| `sovet-prinyal-zayavlenie-o-vznose-rid` | Совет принял заявление о взносе результатом работы | `@voskhod/edubridge` |
| `predsedatel-odobril-vznos-imushchestvom` | Председатель одобрил заявление о взносе имуществом | `@voskhod/capital` |
| `vznos-imushchestvom-prinyat` | Взнос имуществом принят | `@voskhod/capital` |
| `priglashenie-v-proekt-blagorosta` | Приглашение в проект «Благороста» | `@voskhod/capital` |
| `priglashenie-v-proekt-otkloneno` | Приглашение в проект отклонено | `@voskhod/capital` |
| `rol-v-proekte-blagorosta-naznachena` | Назначена роль в проекте «Благороста» | `@voskhod/capital` |

## Наследники снятых расширений

Расширение, вынесенное из ядра, стало приложением каталога. По этому перечню ядро отдаёт приложению-наследнику права стола расширения и принимает его объявления в реестрах ядра. Перенос данных из базы ядра (порты `legacyData.*`) отработал на всех узлах и снят 06.12.2026. Источник: [heir-extensions.catalog.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/heir-extensions.catalog.ts).

| Расширение | Наследник | Что это |
|---|---|---|
| `chatcoop` | `@voskhod/chatcoop` | «Стол связи». |
| `robot` | `@voskhod/autoboard` | «Робот совета». |
| `trustee` | `@voskhod/ku` | «Кооперативный участок». |
| `cardcoop` | `@voskhod/cardcoop` | «Карта кооператора». |
| `market` | `@voskhod/marketplace` | «Стол заказов». |
| `edubridge` | `@voskhod/edubridge` | «Стол образования». |
| `capital` | `@voskhod/capital` | «Благорост». |

## Порты приложений для ядра

Приложение объявляет порт в манифесте (`coopenomics.provides`) с методами из контракта, ядро зовёт его через посредника портов оркестратора. Нет приложения — ядро работает без порта по правилу, описанному у порта. Контракт и имя порта лежат в `@coopenomics/innercoop` и `@coopenomics/intercoop`.

| Порт | Методы | Кто в ядре пользуется | Назначение |
|---|---|---|---|
| [`address-lookup`](#provides-address-lookup) | `countries`, `suggestAddress`, `verifyAddress` | [apps-extension.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/apps-extension.ts) | Порт приложений «адреса»: имя стоит в манифесте поставщика (`coopenomics.provides`). |
| [`app-settings`](#provides-app-settings) | `form`, `save` | [catalog-app-settings.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/catalog-app-settings.service.ts) | Настройки приложения: форма по JSON-схеме и сохранение значений (01.12.2026, 487-48). |
| [`edubridge-capital-narrowing`](#provides-edubridge-capital-narrowing) | `extensionName`, `filterGrants` | [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts), [app-package-grants.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-package-grants.service.ts) | Порт приложения «Стол образования» для сужения прав столов «Благороста» (487-44). |
| [`edubridge-desktop-grants`](#provides-edubridge-desktop-grants) | `extensionName`, `resolveGrants` | [ai-assistant-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/ai-assistant/application/access/ai-assistant-rights.ts), [apps-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/access/apps-rights.ts), [developer-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/access/developer-rights.ts), [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts), [chairman-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/chairman/application/access/chairman-rights.ts), [expenses-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/expenses/application/access/expenses-rights.ts), [federation-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/federation/application/access/federation-rights.ts), [powerup-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/powerup/powerup-rights.ts), [reports-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/reports/application/access/reports-rights.ts), [sberpoll-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/sberpoll/application/access/sberpoll-rights.ts) | Имя порта приложения «Стол образования» с правами страниц его столов (487-44). |
| [`edubridge-exit-blockers`](#provides-edubridge-exit-blockers) | `registerExitBlockers`, `unregisterExitBlockersByExtension` | [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts) | Порт приложения «Стол образования», через который ядро спрашивает препятствия выхода преподавателя и возврат по подпискам ученика (487-44). |
| [`edubridge-global-search`](#provides-edubridge-global-search) | `extensionName`, `key`, `title`, `icon`, `order`, `search` | [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts) | Порт приложения «Стол образования» для единого поиска по ученикам и преподавателям (487-44). |
| [`edubridge-offer`](#provides-edubridge-offer) | `generateBlagorostOfferParameters`, `generateGeneratorOfferParameters`, `generateGenerationContractParameters`, `generateStorageAgreementParameters`, `generateBlagorostAgreementParametersIfNotExist` | [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts) | Порт приложения «Стол образования», через который ядро готовит параметры оферт ученика и преподавателя при вступлении (487-44). |
| [`edubridge-process-content`](#provides-edubridge-process-content) | `content` | — | Имя порта содержания процессов «Стола образования» (487-44). |
| [`intercoop-hooks`](#provides-intercoop-hooks) | `onSync`, `onRoute`, `onClearingEvent` | [clearing-reconciliation.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/application/intercoop/services/clearing-reconciliation.service.ts), [graph-router.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/application/intercoop/services/graph-router.service.ts), [peer-consumer.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/application/intercoop/services/peer-consumer.service.ts), [two-phase-reserve.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/application/intercoop/services/two-phase-reserve.service.ts) | Имя порта приложения-поставщика в `coopenomics.provides` и посреднике оркестратора. |
| [`marketplace-desktop-grants`](#provides-marketplace-desktop-grants) | `extensionName`, `resolveGrants` | [ai-assistant-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/ai-assistant/application/access/ai-assistant-rights.ts), [apps-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/access/apps-rights.ts), [developer-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/access/developer-rights.ts), [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts), [chairman-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/chairman/application/access/chairman-rights.ts), [expenses-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/expenses/application/access/expenses-rights.ts), [federation-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/federation/application/access/federation-rights.ts), [powerup-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/powerup/powerup-rights.ts), [reports-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/reports/application/access/reports-rights.ts), [sberpoll-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/sberpoll/application/access/sberpoll-rights.ts) | Имя порта приложения «Стол заказов» с правами страниц его стола (03.12.2026, 487-46). |
| [`marketplace-offer`](#provides-marketplace-offer) | `generateBlagorostOfferParameters`, `generateGeneratorOfferParameters`, `generateGenerationContractParameters`, `generateStorageAgreementParameters`, `generateBlagorostAgreementParametersIfNotExist` | [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts) | Порт приложения «Стол заказов», через который ядро зовёт хук оферты после выноса Стола заказов из монолита (03.12.2026, 487-46). |
| [`marketplace-process-content`](#provides-marketplace-process-content) | `content` | [app-port-marketplace-process-content.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-port-marketplace-process-content.ts) | Содержание процессов «Стола заказов» в отчётах ядра после выноса в приложение каталога (05.12.2026, 487-46). |
| [`matrix-room-messaging`](#provides-matrix-room-messaging) | `sendTextMessage`, `sendTextMessageAndPin`, `replaceTextMessage`, `unpinAndRedactAnnouncement` | [capital.remote.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/capital.remote.ts) | Сообщения в комнатах Matrix от имени кооператива: отправить, закрепить, заменить текст, снять и удалить объявление. |
| [`organization-lookup`](#provides-organization-lookup) | `countries`, `findByInn`, `findEntrepreneurByInn` | [apps-extension.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/apps-extension.ts) | Порт приложений «поиск организаций» (01.12.2026): приложение каталога (для России — «Анкета по ИНН») даёт его ядру через посредника оркестратора. |
| [`project-communication-artifacts`](#provides-project-communication-artifacts) | `listCommunicationRoomsForProject`, `listNonProjectCommunicationRooms`, `listUtcDatesWithNewMessages`, `getMessagesForRoomAndUtcDate`, `getMaxOriginServerTsForRoom`, `listCompletedTranscriptionsEndedAfter`, `getMaxCompletedEndedAtForRooms`, `renderCompletedCallTranscriptionMarkdown` | [capital.remote.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/capital.remote.ts) | Переписка и расшифровки звонков комнат проекта: комнаты, сообщения по суткам, завершённые расшифровки. |
| [`soviet-robot`](#provides-soviet-robot) | `isEnabled`, `requestDecision` | [marketplace.remote.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/marketplace.remote.ts) | Имя порта приложения «Робот совета» (487-49): приложение объявляет его в `coopenomics.provides` с методами `isEnabled` и `requestDecision`, ядро зовёт его через посредника портов оркестратора. |

### `address-lookup` { #provides-address-lookup }

Контракт: `IAddressLookupAppPort` в [address-lookup.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/address-lookup.hook.ts). Методы: `countries`, `suggestAddress`, `verifyAddress`.

Порт приложений «адреса»: имя стоит в манифесте поставщика (`coopenomics.provides`).

Адаптер ядра: [app-port-address-lookup.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-port-address-lookup.ts). Пользуются в ядре: [apps-extension.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/apps-extension.ts).

### `app-settings` { #provides-app-settings }

Контракт: `IAppSettingsAppPort` в [app-settings.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/app-settings.hook.ts). Методы: `form`, `save`.

Настройки приложения: форма по JSON-схеме и сохранение значений (01.12.2026, 487-48). Председатель заполняет форму на странице приложения в каталоге сразу после установки. Значения хранит приложение, секреты — шифротекстом; ядру приложение отдаёт только признак «задано». Ядро зовёт порт адресно, у названного пакета.

Адаптер ядра: [catalog-app-settings.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/catalog-app-settings.service.ts). Пользуются в ядре: только адаптер.

### `edubridge-capital-narrowing` { #provides-edubridge-capital-narrowing }

Контракт: `IDesktopGrantsFilterHook` в [desktop-grants-filter.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/desktop-grants-filter.hook.ts). Методы: `extensionName`, `filterGrants`.

Порт приложения «Стол образования» для сужения прав столов «Благороста» (487-44).

Адаптер ядра: —. Пользуются в ядре: [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts), [app-package-grants.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-package-grants.service.ts).

### `edubridge-desktop-grants` { #provides-edubridge-desktop-grants }

Контракт: `IDesktopGrantsHook` в [desktop-grants.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/desktop-grants.hook.ts). Методы: `extensionName`, `resolveGrants`.

Имя порта приложения «Стол образования» с правами страниц его столов (487-44). Права зависят от пайщика (ученик, преподаватель, администратор, владелец), поэтому ядро спрашивает приложение обратным вызовом.

Адаптер ядра: —. Пользуются в ядре: [ai-assistant-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/ai-assistant/application/access/ai-assistant-rights.ts), [apps-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/access/apps-rights.ts), [developer-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/access/developer-rights.ts), [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts), [chairman-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/chairman/application/access/chairman-rights.ts), [expenses-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/expenses/application/access/expenses-rights.ts), [federation-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/federation/application/access/federation-rights.ts), [powerup-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/powerup/powerup-rights.ts), [reports-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/reports/application/access/reports-rights.ts), [sberpoll-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/sberpoll/application/access/sberpoll-rights.ts).

### `edubridge-exit-blockers` { #provides-edubridge-exit-blockers }

Контракт: `IMemberExitRegistryPort` в [member-exit.port.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/core-ports/member-exit.port.ts). Методы: `registerExitBlockers`, `unregisterExitBlockersByExtension`.

Порт приложения «Стол образования», через который ядро спрашивает препятствия выхода преподавателя и возврат по подпискам ученика (487-44).

Адаптер ядра: —. Пользуются в ядре: [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts).

### `edubridge-global-search` { #provides-edubridge-global-search }

Контракт: `IGlobalSearchHook` в [global-search.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/global-search.hook.ts). Методы: `extensionName`, `key`, `title`, `icon`, `order`, `search`.

Порт приложения «Стол образования» для единого поиска по ученикам и преподавателям (487-44).

Адаптер ядра: —. Пользуются в ядре: [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts).

### `edubridge-offer` { #provides-edubridge-offer }

Контракт: `IProgramDocumentParametersHook` в [registration-document-parameters.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/registration-document-parameters.hook.ts). Методы: `generateBlagorostOfferParameters`, `generateGeneratorOfferParameters`, `generateGenerationContractParameters`, `generateStorageAgreementParameters`, `generateBlagorostAgreementParametersIfNotExist`.

Порт приложения «Стол образования», через который ядро готовит параметры оферт ученика и преподавателя при вступлении (487-44).

Адаптер ядра: —. Пользуются в ядре: [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts).

### `edubridge-process-content` { #provides-edubridge-process-content }

Контракт: `IMarketplaceProcessContentAppPort` в [process-content.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/process-content.hook.ts). Методы: `content`.

Имя порта содержания процессов «Стола образования» (487-44).

Адаптер ядра: —. Пользуются в ядре: только адаптер.

### `intercoop-hooks` { #provides-intercoop-hooks }

Контракт: `IIntercoopHooksProvider` в [intercoop-hooks.contract.ts](https://github.com/coopenomics/mono/blob/dev/components/intercoop/src/hooks/intercoop-hooks.contract.ts). Методы: `onSync`, `onRoute`, `onClearingEvent`.

Имя порта приложения-поставщика в `coopenomics.provides` и посреднике оркестратора.

Адаптер ядра: [intercoop-hooks.dispatcher.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/intercoop-hooks.dispatcher.ts). Пользуются в ядре: [clearing-reconciliation.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/application/intercoop/services/clearing-reconciliation.service.ts), [graph-router.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/application/intercoop/services/graph-router.service.ts), [peer-consumer.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/application/intercoop/services/peer-consumer.service.ts), [two-phase-reserve.service.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/application/intercoop/services/two-phase-reserve.service.ts).

### `marketplace-desktop-grants` { #provides-marketplace-desktop-grants }

Контракт: `IDesktopGrantsHook` в [desktop-grants.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/desktop-grants.hook.ts). Методы: `extensionName`, `resolveGrants`.

Имя порта приложения «Стол заказов» с правами страниц его стола (03.12.2026, 487-46). Права зависят от пайщика (поставщик, председатель участка, подписал ли оферту), поэтому манифест их не перечисляет: ядро спрашивает приложение.

Адаптер ядра: [app-port-marketplace-desktop-grants.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-port-marketplace-desktop-grants.ts). Пользуются в ядре: [ai-assistant-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/ai-assistant/application/access/ai-assistant-rights.ts), [apps-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/access/apps-rights.ts), [developer-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/access/developer-rights.ts), [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts), [chairman-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/chairman/application/access/chairman-rights.ts), [expenses-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/expenses/application/access/expenses-rights.ts), [federation-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/federation/application/access/federation-rights.ts), [powerup-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/powerup/powerup-rights.ts), [reports-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/reports/application/access/reports-rights.ts), [sberpoll-rights.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/sberpoll/application/access/sberpoll-rights.ts).

### `marketplace-offer` { #provides-marketplace-offer }

Контракт: `IProgramDocumentParametersHook` в [registration-document-parameters.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/registration-document-parameters.hook.ts). Методы: `generateBlagorostOfferParameters`, `generateGeneratorOfferParameters`, `generateGenerationContractParameters`, `generateStorageAgreementParameters`, `generateBlagorostAgreementParametersIfNotExist`.

Порт приложения «Стол заказов», через который ядро зовёт хук оферты после выноса Стола заказов из монолита (03.12.2026, 487-46). Приложение объявляет его в `coopenomics.provides` с методом `generateMarketplaceOfferParameters`.

Адаптер ядра: [app-port-marketplace-offer.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-port-marketplace-offer.ts). Пользуются в ядре: [app-hooks.registrar.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-hooks.registrar.ts).

### `marketplace-process-content` { #provides-marketplace-process-content }

Контракт: `IMarketplaceProcessContentAppPort` в [process-content.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/process-content.hook.ts). Методы: `content`.

Содержание процессов «Стола заказов» в отчётах ядра после выноса в приложение каталога (05.12.2026, 487-46).

Отчёт о процессе (поставка, возврат, списание, претензия, паевой взнос в участок, материальная помощь участка) показывает предмет процесса: имущество, стороны, участок, цену. В монолите описание клал в реестр ядра сам «Стол заказов»; в контейнере приложения его реестр ядру не виден, и отчёт показывал только общую сводку. Ядро спрашивает описание у приложения обратным вызовом — тем же путём, что права стола и параметры оферты.

Приложение объявляет порт в `coopenomics.provides` с методом `content`: `content(processHash, coopname, processType)` → описание либо `null` (сущности нет — ядро показывает общую сводку).

Адаптер ядра: [app-port-marketplace-process-content.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-port-marketplace-process-content.ts). Пользуются в ядре: только адаптер.

### `matrix-room-messaging` { #provides-matrix-room-messaging }

Контракт: `IMatrixRoomMessagingPort` в [matrix-room-messaging.port.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/cross-plugin-ports/matrix-room-messaging.port.ts). Методы: `sendTextMessage`, `sendTextMessageAndPin`, `replaceTextMessage`, `unpinAndRedactAnnouncement`.

Сообщения в комнатах Matrix от имени кооператива: отправить, закрепить, заменить текст, снять и удалить объявление. Даёт приложение «Стол связи» (02.12.2026, 487-42) — порт объявлен в его `coopenomics.provides`; ядро зовёт его через посредника портов оркестратора. Без приложения запись в комнату отклоняется.

Адаптер ядра: [app-port-chatcoop.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-port-chatcoop.ts). Пользуются в ядре: [capital.remote.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/capital.remote.ts).

### `organization-lookup` { #provides-organization-lookup }

Контракт: `IOrganizationLookupAppPort` в [organization-lookup.hook.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/hooks/organization-lookup.hook.ts). Методы: `countries`, `findByInn`, `findEntrepreneurByInn`.

Порт приложений «поиск организаций» (01.12.2026): приложение каталога (для России — «Анкета по ИНН») даёт его ядру через посредника оркестратора. Имя стоит в манифесте поставщика (`coopenomics.provides`).

Адаптер ядра: [app-port-organization-lookup.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-port-organization-lookup.ts). Пользуются в ядре: [apps-extension.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/apps-extension.ts).

### `project-communication-artifacts` { #provides-project-communication-artifacts }

Контракт: `IProjectCommunicationArtifactsPort` в [project-communication-artifacts.port.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/cross-plugin-ports/project-communication-artifacts.port.ts). Методы: `listCommunicationRoomsForProject`, `listNonProjectCommunicationRooms`, `listUtcDatesWithNewMessages`, `getMessagesForRoomAndUtcDate`, `getMaxOriginServerTsForRoom`, `listCompletedTranscriptionsEndedAfter`, `getMaxCompletedEndedAtForRooms`, `renderCompletedCallTranscriptionMarkdown`.

Переписка и расшифровки звонков комнат проекта: комнаты, сообщения по суткам, завершённые расшифровки. Даёт приложение «Стол связи» (02.12.2026, 487-42) — порт объявлен в его `coopenomics.provides`; ядро зовёт его через посредника портов оркестратора. Без приложения чтения отвечают «пусто».

Адаптер ядра: [app-port-chatcoop.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-port-chatcoop.ts). Пользуются в ядре: [capital.remote.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/capital.remote.ts).

### `soviet-robot` { #provides-soviet-robot }

Контракт: `ISovietRobotPort` в [soviet-robot.port.ts](https://github.com/coopenomics/mono/blob/dev/components/innercoop/src/cross-plugin-ports/soviet-robot.port.ts). Методы: `isEnabled`, `requestDecision`.

Имя порта приложения «Робот совета» (487-49): приложение объявляет его в `coopenomics.provides` с методами `isEnabled` и `requestDecision`, ядро зовёт его через посредника портов оркестратора.

Адаптер ядра: [app-port-soviet-robot.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/app-port-soviet-robot.ts). Пользуются в ядре: [marketplace.remote.ts](https://github.com/coopenomics/mono/blob/dev/components/controller/src/extensions/apps-catalog-proxy/application/services/marketplace.remote.ts).

## Команды моста рамки

Фронт приложения работает в рамке без сети, токена и памяти стола. Со столом он говорит командами моста: `const bridge = new FrameBridge()` из `@coopenomics/ui-kit`. Стол исполняет только эти команды; параметры он проверяет сам. Источники: клиент [frameBridge.ts](https://github.com/coopenomics/mono/blob/dev/components/ui-kit/src/lib/frameBridge.ts), сторона стола [bridge.ts](https://github.com/coopenomics/mono/blob/dev/components/desktop/src/widgets/IsolatedAppFrame/model/bridge.ts).

| Команда | Назначение |
|---|---|
| [`init`](#bridge-init) | Познакомиться со столом. |
| [`graphql`](#bridge-graphql) | Запрос к бэкенду приложения. |
| [`core`](#bridge-core) | Запрос к ядру (487-46): стол выполняет его токеном пайщика, только операции из перечня `coreOperations` описателя пакета. |
| [`grants`](#bridge-grants) | Права пайщика на столы пакета заново (487-46): после подписи оферты права меняются, стол спрашивает их у ядра и обновляет своё меню. |
| [`sign`](#bridge-sign) | Подписать документ по хэшу: стол показывает текст из ядра и спрашивает пайщика. |
| [`transact`](#bridge-transact) | Операция с аккаунта пайщика (решение владельца 02.12.2026): действия цепи от имени пайщика с разрешением `active`. |
| [`requirePassport`](#bridge-requirepassport) | Паспорт пайщика перед действием, для которого он обязателен (решение владельца 03.12.2026). |
| [`managePaymentMethods`](#bridge-managepaymentmethods) | Управление платёжными реквизитами пайщика (СБП и банковские счета) в едином окне стола (решение владельца 21.12.2026). |
| [`navigate`](#bridge-navigate) | Открыть страницу приложения: стол меняет адрес, рамка получает событие `route`. |
| [`setActions`](#bridge-setactions) | Шапка страницы: кнопки действий и заголовок открытого объекта («Собрание участка „Ромашка“», до 80 знаков, одна строка). |
| [`setMenuSubItems`](#bridge-setmenusubitems) | Подпункты левого меню стола под страницей приложения (например, избранное). |
| [`watch`](#bridge-watch) | Слушать изменения таблиц приложения: стол передаёт событие `changed`. |
| [`embed`](#bridge-embed) | Показать клиент внешней службы на месте страницы приложения. |
| [`openExternal`](#bridge-openexternal) | Открыть ссылку https в новой вкладке браузера. |
| [`copy`](#bridge-copy) | Скопировать текст в буфер обмена; стол сообщает пайщику об успехе. |
| [`scan`](#bridge-scan) | Код с камеры (04.12.2026): изолированной рамке браузер камеру не даёт, поэтому стол открывает камеру в своём окне поверх рамки и возвращает распознанный код. |
| [`download`](#bridge-download) | Сохранить архив документа на компьютер пайщика (решение владельца 03.12.2026). |
| [`notify`](#bridge-notify) | Сообщить пайщику об успехе или ошибке. |
| [`close`](#bridge-close) | Закрыть окно приложения поверх стола (487-46): страница окна сообщает, что дело сделано. |
| [`backdrop`](#bridge-backdrop) | В рамке открыто окно Quasar (диалог, боковая панель) либо закрыто последнее: стол затемняет всё вокруг рамки (04.12.2026). |
| [`loading`](#bridge-loading) | В рамке грузится страница либо загрузка закончилась: стол показывает свою полосу загрузки в области приложения, под шапкой (04.12.2026). |

### `init` { #bridge-init }

```ts
bridge.init(): Promise<FrameInit>
```

Познакомиться со столом. Вызывается первым: до ответа стол рамку не знает.

### `graphql` { #bridge-graphql }

```ts
bridge.graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T>
```

Запрос к бэкенду приложения. Ошибка GraphQL — исключение с текстом и кодом отказа.

### `core` { #bridge-core }

```ts
bridge.core<T>(query: string, variables: Record<string, unknown> = {}): Promise<T>
```

Запрос к ядру (487-46): стол выполняет его токеном пайщика, только операции из перечня `coreOperations` описателя пакета. Права пайщика проверяет ядро. Ошибка GraphQL — исключение с текстом и кодом отказа.

### `grants` { #bridge-grants }

```ts
bridge.grants(): Promise<string[]>
```

Права пайщика на столы пакета заново (487-46): после подписи оферты права меняются, стол спрашивает их у ядра и обновляет своё меню.

### `sign` { #bridge-sign }

```ts
bridge.sign(hash: string, countersign?: unknown): Promise<unknown>
```

Подписать документ по хэшу: стол показывает текст из ядра и спрашивает пайщика. `countersign` — документ с подписями прежних подписантов: стол сверяет его в ядре и добавляет подпись пайщика следующей (встречная подпись, решение владельца 03.12.2026).

### `transact` { #bridge-transact }

```ts
bridge.transact(actions: Array<{ account: string; name: string; authorization: Array<{ actor: string; permission: string }>; data: Record<string, unknown> }>): Promise<{ transaction_id: string }>
```

Операция с аккаунта пайщика (решение владельца 02.12.2026): действия цепи от имени пайщика с разрешением `active`. Ядро сверяет их с перечнем разрешённых, стол показывает пайщику, с чем он соглашается, и подписывает его ключом. Ожидание без предела: пайщик читает окно. Отказ пайщика или ядра — ошибка с текстом причины.

### `requirePassport` { #bridge-requirepassport }

```ts
bridge.requirePassport(): Promise<void>
```

Паспорт пайщика перед действием, для которого он обязателен (решение владельца 03.12.2026). Паспорт есть — ответ сразу; нет — стол открывает свой диалог ввода. Отказ пайщика — ошибка. Сам паспорт рамке не передаётся.

### `managePaymentMethods` { #bridge-managepaymentmethods }

```ts
bridge.managePaymentMethods(): Promise<void>
```

Управление платёжными реквизитами пайщика (СБП и банковские счета) в едином окне стола (решение владельца 21.12.2026). Права изменения реквизитов приложению не передаются — добавление и удаление выполняет только стол ядра. Завершается при закрытии окна: приложение перечитывает список реквизитов через `getPaymentMethods`.

### `navigate` { #bridge-navigate }

```ts
bridge.navigate(page: string, params: Record<string, string> = {}, query?: Record<string, string>): Promise<FrameRoute | null>
```

Открыть страницу приложения: стол меняет адрес, рамка получает событие `route`.

### `setActions` { #bridge-setactions }

```ts
bridge.setActions(actions: FrameAction[], title?: string | null): Promise<void>
```

Шапка страницы: кнопки действий и заголовок открытого объекта («Собрание участка „Ромашка“», до 80 знаков, одна строка). Пустой список снимает кнопки; без заголовка шапка показывает название страницы из манифеста. Смена страницы снимает заголовок сама.

### `setMenuSubItems` { #bridge-setmenusubitems }

```ts
bridge.setMenuSubItems(parent: string, items: FrameMenuSubItem[]): Promise<void>
```

Подпункты левого меню стола под страницей приложения (например, избранное). Пустой список снимает подпункты.

### `watch` { #bridge-watch }

```ts
bridge.watch(tables: string[], chain?: string[]): Promise<void>
```

Слушать изменения таблиц приложения: стол передаёт событие `changed`. Пустой список снимает подписку. Видимость сигнала задаёт бэкенд при публикации: пайщик получает только положенные ему сигналы.

`chain` — таблицы цепи `контракт::таблица` из перечня `chainTables` описателя пакета (487-46); событие `changed` несёт то же имя.

### `embed` { #bridge-embed }

```ts
bridge.embed(service: string | null, hash: string | null = null): Promise<void>
```

Показать клиент внешней службы на месте страницы приложения. `hash` — маршрут внутри клиента (`/room/!id:server`); `null` вместо службы снимает клиент. Смена страницы приложения снимает клиент сама.

### `openExternal` { #bridge-openexternal }

```ts
bridge.openExternal(url: string): Promise<void>
```

Открыть ссылку https в новой вкладке браузера.

### `copy` { #bridge-copy }

```ts
bridge.copy(text: string, options: { silent?: boolean } = {}): Promise<void>
```

Скопировать текст в буфер обмена; стол сообщает пайщику об успехе. `silent` — без сообщения стола: о копировании сообщает само приложение.

### `scan` { #bridge-scan }

```ts
bridge.scan(options: { formats?: string[]; hint?: string } = {}): Promise<string | null>
```

Код с камеры (04.12.2026): изолированной рамке браузер камеру не даёт, поэтому стол открывает камеру в своём окне поверх рамки и возвращает распознанный код. Команда требует права рамки `device.camera` в манифесте. `formats` — виды кодов `BarcodeDetector` (по умолчанию QR), `hint` — подсказка в окне камеры. Ожидание без предела: пайщик наводит камеру. `null` — пайщик закрыл окно без кода; отказ стола — ошибка с причиной.

### `download` { #bridge-download }

```ts
bridge.download(document: unknown): Promise<void>
```

Сохранить архив документа на компьютер пайщика (решение владельца 03.12.2026). `document` — агрегат документа, который приложение получило от своего бэкенда: PDF строкой base64 (`rawDocument.binary`) и подписанный документ с подписями. Стол собирает тот же архив, что на своих страницах: PDF и подписи `.coopsig` в zip. Песочница рамки сама файлы не скачивает.

### `notify` { #bridge-notify }

```ts
bridge.notify(kind: 'success' | 'error', message: string): Promise<void>
```

Сообщить пайщику об успехе или ошибке. Тост показывает стол — тем же видом и в том же месте, что свои сообщения. Только текст, до 300 знаков.

### `close` { #bridge-close }

```ts
bridge.close(): Promise<void>
```

Закрыть окно приложения поверх стола (487-46): страница окна сообщает, что дело сделано. Рамке страницы и вкладки участка команда ничего не делает.

### `backdrop` { #bridge-backdrop }

```ts
bridge.backdrop(on: boolean): Promise<void>
```

В рамке открыто окно Quasar (диалог, боковая панель) либо закрыто последнее: стол затемняет всё вокруг рамки (04.12.2026). Зовёт сам клиент (`installFrameBackdrop`).

### `loading` { #bridge-loading }

```ts
bridge.loading(on: boolean): Promise<void>
```

В рамке грузится страница либо загрузка закончилась: стол показывает свою полосу загрузки в области приложения, под шапкой (04.12.2026). Зовёт сам клиент (`installFramePageLoading`).

## События стола для рамки

Стол сообщает рамке о событиях; приложение подписывается методом `bridge.on(<событие>, обработчик)` и получает функцию отписки.

| Событие | Данные | Когда |
|---|---|---|
| `route` | `(route: FrameRoute) => void` | Открыта другая страница приложения. |
| `action` | `(action: FrameActionPress) => void` | Нажата кнопка действия в шапке. |
| `changed` | `(change: { table: string }) => void` | Изменилась таблица приложения (лента изменений ядра). |
| `theme` | `(theme: FrameInit['theme']) => void` | Пайщик переключил тему стола: рамка применяет новые токены оформления. |
| `backdrop-click` | `() => void` | Пайщик нажал на затемнение стола: рамка закрывает своё верхнее окно. |
| `layout` | `(layout: FrameLayout) => void` | Место страницы на экране изменилось: рамка во весь экран переставляет страницу. |
