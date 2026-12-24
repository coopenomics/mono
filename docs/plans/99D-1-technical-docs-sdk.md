# 99D-1 — Техническая документация по SDK и GraphQL

Задачник по задаче Blago [99D-1] / компонент `#81` «Версия 4 - [Федерация]».
Файл синхронизируется с телом задачи Blago; отметки о ходе работ ведём здесь же.

Цель: дополнить визуальную документацию технической частью — для каждого действия на экране показать запросы, мутации и классы SDK, сгруппированные в свёрнутые аккордеоны `sdk_operation` / `sdk_class`, и поддерживать справочники GraphQL/SDK в актуальном состоянии.

Правила работы:
- локально стенды, backend, браузер и сборка сайта не поднимаются;
- проверка и публикация документации — через GitHub Actions `preview.yml` (предпросмотр на `https://coopenomics.github.io/`) и `publish-blago-docs.yaml` (боевой сайт);
- локально допустима сборка SDK (`typedoc`), если нужна проверка макросов;
- запросы и мутации в текст страниц добавляются вручную через `sdk_operation`, поля и типы подтягиваются из TypeDoc и SpectaQL автоматически;
- каждый этап фиксируем отметкой и кратким итогом в этом файле, затем синхронизируем с Blago;
- операции, относящиеся к приложению, не попадают в документацию ядра: например, подсказки реквизитов по ИНН и адреса (`lookupOrganization`, `lookupEntrepreneur`, `getOrganizationLookupCountries`, `getAddressLookupCountries`, `suggestAddress`) — функциональность приложения `dadata`; она описывается в отдельной документации приложения, а в ядре реквизиты вводятся вручную.

## 0. Механизм обновления справочника GraphQL (SpectaQL)

Первоочередной этап: справочник `/graphql/index.html` должен собираться из локальной схемы ветки, а не из устаревшего снимка или живого testnet.

- [x] `components/controller/spectaql-config.yml`: `introspection.schemaFile: ./schema.gql` вместо `url: testnet` — справочник строится из SDL, которую даёт `pnpm run generate-schema`.
- [x] `preview.yml` (GitHub Pages): после шага «Generate GraphQL schema» добавлен шаг «Generate GraphQL reference (SpectaQL)» с `pnpm --filter @coopenomics/controller run docs`.
- [x] `publish-blago-docs.yaml` (C9S/coopenomics): тот же шаг добавлен перед сборкой SDK-документации и сайта; изменение отправлено в `master`.
- [x] Проверить на предпросмотре (run 51593526819), что новые операции (`isEmailRegistered`, `requestEmailVerification`, `confirmEmailVerification`, `lookupOrganization`, `lookupEntrepreneur`, `suggestAddress`, `getAddressLookupCountries`, `getOrganizationLookupCountries`, `resetRegistration`) получили якоря SpectaQL и ссылки аккордеонов ведут на них: все 12 ссылок страницы вступления имеют существующие якоря, простым кодом GraphQL-имён на странице нет.
- [x] Дополнить скилл `docs-sync` порядком пересборки SpectaQL и проверкой якорей (репозиторий и пользовательские копии обновлены).
- [ ] Решить, обновляется ли `components/controller/docs/index.html` в репозитории или остаётся только артефактом сборки (сейчас файл в репозитории старый, workflow обновляет его в рабочем каталоге перед сборкой сайта).
- [ ] Описать команду локального обновления справочника для разработчика: `pnpm --filter @coopenomics/controller run generate-schema`, затем `pnpm --filter @coopenomics/controller run docs` (без запуска backend).

### Визуальный дефект аккордеона

- [x] Убрать наложение синей иконки Material `summary::before` на бейдж «Запрос/Мутация» и зарезервировать место под стрелку `summary::after` в `extra.css`.
- [x] Выложить исправленный CSS в предпросмотр (run 51593526819): иконка `summary::before` скрыта, у заголовка зарезервированы отступы слева и под стрелку справа; осталось сверить глазами на присланном скриншоте после обновления страницы.

## 1. Инвентаризация технических разделов

Страницы с техническими макросами на старте (31 шт.):

- [x] `registration/join.md` — переведён на `sdk_operation` / `sdk_class` (вступление в пайщики).
- [x] `registration/dev.md` — переведён на `sdk_operation` / `sdk_class`.
- [x] `registration/accept.md` — переведён на `sdk_operation` / `sdk_class` (подтверждение платежа, повестка и голосование, решение совета, анкеты кандидата, добавление пайщика).
- [x] `accounts/index.md`
- [ ] `factory/index.md`
- [ ] `installation/dev/{auth,graphql,init,sdk}.md`
- [ ] `participant/{contacts,documents,meetings,payments,profile,requisites,wallet,wallet-refund,wallet-topup}.md`
- [ ] `council/{agenda,documents,meetings,participants,payments}.md` — `participants.md` и `payments.md` переведены; остались `agenda.md`, `documents.md`, `meetings.md`.
- [ ] `chairman/{approval-requests,app-store,board-members,cooperative-branches,cooperative-contacts,cooperative-key,registration-fees,start-pages}.md`

Отдельно проверить страницы без технического раздела: `signature/index.md`, `contracts/index.md`, `blockchain/*`, `cashier/*`, `expenses/*`, `buh/*`, `meet/*`, страницы приложений (`marketplace`, `edubridge`, `blagorost`, `ku`, `robot`, `chatcoop`, `cardcoop`) — какие запросы, мутации и классы SDK нужны по фактам кода.

## 2. Заполнение технической части по разделам

Порядок: сначала ядро (пайщик, совет, председатель, касса/расходы/бухгалтерия), затем приложения каталога.

- [ ] **Пайщик:** проверить каждую страницу и каждое действие (кошелёк, взносы, возврат, документы, платежи, собрания, реквизиты, настройки), добавить недостающие операции и классы SDK.
- [ ] **Совет и председатель:** повестка, реестры, решения, голосование, членство, параметры кооператива, реестры документов/платежей/расходов.
- [ ] **Касса, расходы, бухгалтерия:** платежи, авансы, отчёты, проводки, счета, фонды, отчёты ФНС.
- [ ] **Общие механизмы:** аккаунты, электронная подпись, фабрика документов, смарт-контракты, блокчейн-таблицы, установка и подключение.
- [ ] **Приложения:** Стол заказов, Благорост, Образование, Кооперативный участок, Робот совета, Стол связи, Карта кооператора.
- [ ] Для каждого раздела указать пакет SDK (`@coopenomics/sdk`; для CoopID — `@coopenomics/auth`) и команду установки через `sdk_install` / текст раздела.
- [ ] Проверить, что не осталось развёрнутых простынёй блоков `get_typedoc_input`/`get_typedoc_definition` без аккордеона.

## 3. Обратная сверка с GraphQL-схемой и SDK

- [ ] Выгрузить из `components/controller/schema.gql` списки Query и Mutation (на 24.12.2026: 276 запросов, 432 мутации).
- [ ] Сопоставить операции со страницами документации: какие операции вообще не упомянуты, какие страницы ссылаются на устаревшие имена, какие экспорты SDK не имеют операции в схеме или наоборот.
- [x] Отделить операции приложений от операций ядра: подсказки реквизитов и адреса (`Queries.Registration.LookupOrganization`, `LookupEntrepreneur`, `GetOrganizationLookupCountries`, `GetAddressLookupCountries`, `SuggestAddress`) относятся к приложению «Робот реквизитов и адресов» (`dadata`) и из документации ядра убраны.
- [ ] Перенести описание подсказок реквизитов и адреса в документацию приложения `dadata` (страница приложения и её техническая часть).
- [ ] Составить таблицу «операция → страница → статус» и закрывать её по мере перевода разделов.
- [ ] Проверить классы `Classes.*` и константы `Zeus.*` (например, `Account`, `Document`, `Canvas`, `Blockchain`, `Vote`) — где используются фронтендом и в какие разделы их добавить.
- [ ] Учесть расхождения имён SDK и GraphQL (`SetWif`/`SaveWif`, `CreateInitialPayment` в `Participants` и `Gateway`, `ConfirmApprove`/`chairmanConfirmApprove`) и передавать явный `graphql=` там, где автоматическая ссылка не совпадает.

## 4. Автоматизация обновления технической части

- [ ] Еженедельный прогон: пересобирать SDK- и GraphQL-справочники (TypeDoc и SpectaQL) и пробный предпросмотр документации по расписанию, чтобы поля и типы обновлялись без ручного запуска.
- [ ] В отчёт еженедельного прогона включать: новые/удалённые запросы и мутации в `schema.gql`, изменившиеся поля, битые ссылки/якоря GraphQL и SDK.
- [ ] Ручные запросы и мутации в страницы добавлять через `sdk_operation`; автоматизация обновляет только поля, типы и справочники, не переписывает прозу.
- [ ] После стабилизации ручного цикла оформить еженедельную задачу в Semaphore/GitHub Actions и согласовать с владельцем канал уведомлений.

## Журнал хода работ

- 2026-12-24 — создан план; настроен SpectaQL из локальной `schema.gql`, шаг генерации добавлен в `preview.yml` и `publish-blago-docs.yaml`; исправлен визуальный дефект заголовка аккордеона.
- 2026-12-24 — из страниц вступления убраны подсказки реквизитов и адреса (`dadata`): это функциональность приложения, не ядра; в ядре реквизиты вводятся вручную.
- 2026-12-24 — переведены на аккордеоны `registration/accept.md`, `accounts/index.md`, `council/participants.md`, `council/payments.md`; создание платежа и начальный платёж в реестре платежей уточнены до экспортов `Wallet` и `Participants`; предпросмотр run 51611911830 проверен: 10/4/7/4 свёрнутых блоков, битых якорей GraphQL нет.
- 2026-12-24 — SpectaQL из локальной схемы проверен в предпросмотре run 51593526819; в `spectaql-config.yml` добавлен `servers.url` (SpectaQL 3 требует его даже при `schemaFile`); `publish-blago-docs.yaml` обновлён в `C9S/coopenomics` (master), `preview.yml` — в `coopenomics/coopenomics.github.io`.
