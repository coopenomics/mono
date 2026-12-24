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
- [x] Решено: `components/controller/docs/index.html` остаётся снимком-запасным в репозитории; workflow пересобирает его в рабочем каталоге перед сборкой сайта.
- [x] Команда локального обновления описана в `components/docs/README.md` и скилле `docs-sync`: `pnpm --filter @coopenomics/controller run generate-schema`, затем `pnpm --filter @coopenomics/controller run docs` (без запуска backend).

### Визуальный дефект аккордеона

- [x] Убрать наложение синей иконки Material `summary::before` на бейдж «Запрос/Мутация» и зарезервировать место под стрелку `summary::after` в `extra.css`.
- [x] Выложить исправленный CSS в предпросмотр (run 51593526819): иконка `summary::before` скрыта, у заголовка зарезервированы отступы слева и под стрелку справа; осталось сверить глазами на присланном скриншоте после обновления страницы.

## 1. Инвентаризация технических разделов

Страницы с техническими макросами на старте (31 шт.):

- [x] `registration/join.md` — переведён на `sdk_operation` / `sdk_class` (вступление в пайщики).
- [x] `registration/dev.md` — переведён на `sdk_operation` / `sdk_class`.
- [x] `registration/accept.md` — переведён на `sdk_operation` / `sdk_class` (подтверждение платежа, повестка и голосование, решение совета, анкеты кандидата, добавление пайщика).
- [x] `accounts/index.md`
- [x] `factory/index.md` (типы документов и пример заявления — аккордеоны; устаревшие строки реестра шаблонов убраны/помечены)
- [x] `installation/dev/{auth,init,graphql,sdk}.md` и `installation/{chairman,dev,index}.md`
- [x] `participant/{contacts,documents,meetings,payments,profile,requisites,wallet,wallet-refund,wallet-topup,settings,cardcoop,index}.md`
- [x] `council/{agenda,documents,meetings,participants,payments,cooperatives,expenses,robot}.md`
- [x] `chairman/{approval-requests,app-store,board-members,cooperative-branches,cooperative-contacts,cooperative-key,registration-fees,start-pages,access-roles,agenda-presets,cooperative-params,notifications-journal,onboarding,payment-provider}.md`

- [x] Проверены и получили технические разделы: `signature/index.md`, `contracts/index.md`, `blockchain/*`, `cashier/*`, `expenses/*`, `buh/*`, `meet/*`, `resources/*`, `navigator/index.md`, `connection/*`, `participant/settings.md`, `participant/cardcoop.md`; у приложений `marketplace`, `edubridge`, `blagorost`, `ku`, `robot`, `chatcoop` добавлены технические разделы в обзорные страницы с перечнем операций схем приложений и пакетов. Отдельная страница `dadata/index.md` перенесена в слой приложений.

## 2. Заполнение технической части по разделам

Порядок: сначала ядро (пайщик, совет, председатель, касса/расходы/бухгалтерия), затем приложения каталога.

- [x] **Пайщик:** страницы кошелька, взносов, возврата, документов, платежей, собраний, реквизитов, профиля, настроек, карты кооператора переведены на аккордеоны и сверены с кодом стола.
- [x] **Совет и председатель:** повестка, реестры, решения, голосование, членство, параметры кооператива, реестры документов/платежей/расходов, доступы, онбординг, уведомления, провайдер платежей переведены на аккордеоны.
- [x] **Касса, расходы, бухгалтерия:** платежи, авансы, отчёты, проводки, счета, фонды, отчёты ФНС получили технические разделы с операциями SDK.
- [x] **Общие механизмы:** аккаунты, электронная подпись, фабрика документов, смарт-контракты, блокчейн-таблицы, установка, подключение, ресурсы, навигатор описаны через `sdk_operation`/`sdk_class`/`sdk_type`.
- [x] **Приложения:** обзорные технические разделы добавлены в `marketplace/index.md`, `blagorost/index.md` (перечень операций схемы приложения `capital*`, так как они принадлежат приложению, а не ядру), `edubridge/index.md`, `ku/index.md`, `robot/index.md`, `chatcoop/index.md`, `participant/cardcoop.md`; перенесена страница `dadata/index.md` (порт приложения и запросы подсказок).
- [x] **Постраничное связывание экранов приложений:** все 126 страниц `marketplace` (56), `blagorost` (17), `edubridge` (31), `ku` (10), `robot` (5), `chatcoop` (7) получили раздел «Разработчикам» с операциями схем соответствующих приложений через макрос `app_operation` (снимки схем в `components/docs/app-schemas/`). Покрытие приложений: marketplace 200/223, blagorost 157/169, edubridge 102/104, ku 28/28, robot 8/8, chatcoop 27/27; 522 вызова операций приложений (1070 обращений макроса на страницах с обзорными списками). Покрытие и список непокрытых операций — в `docs/plans/99D-1-api-coverage.md`.
- [x] Для разделов указаны пакеты SDK (`@coopenomics/sdk`; для CoopID — `@coopenomics/auth`) и установка/ссылки через `sdk_install` и текст разделов.
- [x] Проверено скриптом `check_docs_refs.py`: развёрнутых `get_typedoc_input`/`get_typedoc_definition` в `docs/new` нет, остались только компактные ссылки в таблице реестра шаблонов и inline-ссылках гайда SDK.

## 3. Обратная сверка с GraphQL-схемой и SDK

- [x] Списки Query и Mutation выгружаются скриптом `check_docs_refs.py` (свежая схема CI: 150 запросов и 174 мутации; локальный снимок `schema.gql` содержит снятые расширения).
- [x] Сопоставление операций со страницами делает `check_docs_refs.py`; отчёт о покрытии: `docs/plans/99D-1-api-coverage.md`; свежий CI-отчёт: Query 93/150, Mutation 114/174.
- [x] Отделить операции приложений от операций ядра: подсказки реквизитов и адреса (`Queries.Registration.LookupOrganization`, `LookupEntrepreneur`, `GetOrganizationLookupCountries`, `GetAddressLookupCountries`, `SuggestAddress`) относятся к приложению «Робот реквизитов и адресов» (`dadata`) и из документации ядра убраны.
- [x] Создана страница приложения `dadata/index.md` с описанием и технической частью; добавлена в `nav/apps.yml`, `newsite/build.sh` и карточку приложений.
- [x] Таблица «операция → страница → статус» сформирована в `docs/plans/99D-1-api-coverage.md`; её можно перегенерировать `python3 components/docs/check_docs_refs.py --write-coverage docs/plans/99D-1-api-coverage.md`.
- [x] Классы `Classes.Account`, `Classes.Document`, `Classes.Canvas`, `Classes.Crypto`, `Classes.Vote`, `Classes.Blockchain` добавлены в разделы `join`, `accept`, `signature`, `contracts`, `blockchain`, `init`, `accounts`; типы документов — через `sdk_type`.
- [x] `sdk_operation` берёт фактическое имя поля GraphQL из экспорта `name` модуля SDK в TypeDoc (учитывает `SetWif`/`SaveWif`, `ConfirmApprove`/`chairmanConfirmApprove`, `GetMembershipExit`/`membershipExit` и др.); при необходимости остаётся явный `graphql=`.

## 4. Автоматизация обновления технической части

- [x] В `preview.yml` добавлен еженедельный запуск (понедельник 04:00 UTC) из ветки `dev`: пересобираются SDK- и GraphQL-справочники и публикуется предпросмотр на GitHub Pages.
- [x] В `preview.yml` и `publish-blago-docs.yaml` добавлен шаг `Check documentation references`: `components/docs/check_docs_refs.py` проверяет ссылки SDK/GraphQL и пишет отчёт (число страниц, ссылок, покрытие, ошибки) в Job Summary GitHub Actions.
- [x] Правило зафиксировано в `docs-sync`: запросы и мутации добавляются в прозу через `sdk_operation`/`sdk_class`, автоматика обновляет TypeDoc/SpectaQL и проверяет ссылки.
- [x] Еженедельная задача оформлена в GitHub Actions (`preview.yml`, расписание); отчёт доступен в Job Summary, отдельный канал уведомлений (Telegram/Semaphore) можно подключить по слову владельца.

## Журнал хода работ

- 2026-12-24 — создан план; настроен SpectaQL из локальной `schema.gql`, шаг генерации добавлен в `preview.yml` и `publish-blago-docs.yaml`; исправлен визуальный дефект заголовка аккордеона.
- 2026-12-24 — из страниц вступления убраны подсказки реквизитов и адреса (`dadata`): это функциональность приложения, не ядра; в ядре реквизиты вводятся вручную.
- 2026-12-24 — переведены на аккордеоны `registration/accept.md`, `accounts/index.md`, `council/participants.md`, `council/payments.md`; создание платежа и начальный платёж в реестре платежей уточнены до экспортов `Wallet` и `Participants`; предпросмотр run 51611911830 проверен: 10/4/7/4 свёрнутых блоков, битых якорей GraphQL нет.
- 2026-12-24 — предпросмотр run 51619531948 зелёный: все шаги включая Check documentation references; на контрольных 31 странице нет предупреждений макросов и битых GraphQL-якорей, `/apps/dadata/` доступна, карточка приложения на `/apps/` есть.
- 2026-12-24 — переведены все остальные страницы с техническими макросами (council, chairman, participant, factory, installation/dev), добавлены технические разделы в core-страницы без них (signature, contracts, blockchain, meet, cashier, expenses, buh, resources, navigator, connection, settings, cardcoop, onboarding и др.) и обзорные разделы приложений; создана страница `dadata`; добавлены `sdk_type`, проверка ссылок `check_docs_refs.py`, покрытие `99D-1-api-coverage.md`, еженедельный запуск предпросмотра и step-проверка в workflow.
- 2026-12-24 — SpectaQL из локальной схемы проверен в предпросмотре run 51593526819; в `spectaql-config.yml` добавлен `servers.url` (SpectaQL 3 требует его даже при `schemaFile`); `publish-blago-docs.yaml` обновлён в `C9S/coopenomics` (master), `preview.yml` — в `coopenomics/coopenomics.github.io`.
- 2026-12-24 — добавлены постраничные технические разделы «Разработчикам» на всех 126 страницах приложений (`marketplace`, `blagorost`, `edubridge`, `ku`, `robot`, `chatcoop`): каждый экран связан с операциями своей GraphQL-схемы через `app_operation`, снимки схем лежат в `components/docs/app-schemas/`; `check_docs_refs.py` проверяет ссылки на операции приложений и считает их покрытие; локально новых ошибок нет (10 прежних — устаревший снимок `schema.gql`), предпросмотр запускается следующим шагом.
- 2026-12-24 — предпросмотр run 51622516393 зелёный (Check documentation references: 0 ошибок, 0 предупреждений; 214 страниц, 515 операций приложений на тот момент). По итогам сверки предпросмотра: исправлен разбор многострочных сигнатур в `app_operation` (снято предупреждение на `marketplaceCategoryOfferCounts`) и обзорные списки операций на 6 индексных страницах приложений переведены на аккордеоны `app_operation`; все 1070 вызовов макроса отрисовываются без предупреждений, 126/126 страниц приложений содержат технические аккордеоны. Запущен повторный предпросмотр.
- 2026-12-24 — повторный предпросмотр run 51624001602 зелёный: Check documentation references — 0 ошибок, 0 предупреждений, 522 операции приложений; проверено 126/126 страниц приложений, на каждой есть свёрнутые аккордеоны `app_operation` и ни одного предупреждения макросов. Итог: marketplace 200/223, blagorost 157/169, edubridge 102/104, ku 28/28, robot 8/8, chatcoop 27/27.
- 2026-12-24 — исправлено замечание по карточкам операций приложений: `app_operation` теперь показывает не только сигнатуру и описание, но и SDK-вызов (путь `Mutations.*`/`Queries.*`, модуль, `IInput`, переменные с полями и комментариями), результат-селектор `IOutput` с вложенными полями и GraphQL-сигнатуру. Для приложений добавлены карты экспортов SDK `app-schemas/*.sdk.json`; у `robot` и `chatcoop` (операции через Zeus-клиент) вызов строится по `src/platform/client`. Проверка: 1070 вызовов макроса без предупреждений, предпросмотр run 51633791718 зелёный (0 ошибок/0 предупреждений, 522 операции приложений), на всех 126/126 страницах приложений рендерятся «Вызов через SDK», `IOutput` и GraphQL-схема.
