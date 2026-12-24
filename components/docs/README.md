# @coopenomics/docs

Исходники документации платформы и приложений для объединённого сайта `docs.blago.coop`.

Отдельного сайта внутри `mono` нет. Сайт `docs.blago.coop` собирает репозиторий `C9S/coopenomics` скриптом `newsite/build.sh`, объединяя:
- тексты страниц из `docs/new/`;
- скриншоты и изображения из `docs/assets/`;
- макросы SDK и GraphQL из `main.py`;
- навигацию слоёв «Платформа» и «Приложения» из `nav/platform.yml` и `nav/apps.yml`.

## Структура

```text
components/docs/
├── nav/
│   ├── platform.yml           # Меню слоя «Платформа» (/platform/...)
│   └── apps.yml               # Меню слоя «Приложения» (/apps/...)
├── docs/
│   ├── new/                   # Страницы платформы и приложений
│   ├── assets/                # Скриншоты и изображения
│   ├── css/extra.css          # Дополнительные стили
│   ├── js/metrika.js          # Счётчик
│   └── graphql/               # Схема GraphQL
├── main.py                    # Макросы mkdocs-macros-plugin
└── sync-docs.sh               # Копирование справочников SDK и GraphQL
```

## Добавление новой страницы

1. Положите markdown-файл в `docs/new/<раздел>/` и скриншоты в `docs/assets/new/<раздел>/`.
2. Добавьте пункт меню в `nav/platform.yml` (для ядра) или `nav/apps.yml` (для приложения).
3. При пуше в `dev`, `testnet` или `main` воркфлоу `.github/workflows/docs-dispatch.yaml` запускает пересборку `docs.blago.coop`.

## Локальный предпросмотр

Запустите сборку `newsite` из клона `C9S/coopenomics`, указав путь к текущему `mono`:

```bash
MONO_DIR=/путь/к/mono bash /путь/к/coopenomics-docs/newsite/build.sh
python3 -m http.server 8000 --directory /путь/к/coopenomics-docs/site-preview
```

## GraphQL-справочник (SpectaQL)

`components/controller/docs/index.html` — снимок справочника в репозитории; в CI его
пересобирают из объединённой схемы ядра и приложений перед сборкой сайта. Локально без запуска backend:

```bash
pnpm --filter @coopenomics/controller run generate-schema
node components/docs/build_combined_schema.mjs
pnpm --filter @coopenomics/controller run docs
```

Первая команда строит `components/controller/schema.gql` из code-first описания,
вторая сводит его со снимками схем приложений из `app-schemas/manifest.json` в
`schema.combined.gql` и заодно пишет фолбек-интроспекцию для песочницы
(`components/docs/docs/graphql/introspection.json`), третья собирает
`components/controller/docs` по `spectaql-config.yml` с
`introspection.schemaFile: ./schema.combined.gql` и `servers.url` для адреса API.

### Песочница GraphiQL

`/graphql/sandbox/` — статическая страница GraphiQL (исходники и бандл лежат в
`components/docs/docs/graphql/sandbox/`). Конечные точки: testnet и свой сервер.
Схема всегда берётся интроспекцией выбранного endpoint; если интроспекция
недоступна, используется `/graphql/introspection.json` — снимок объединённой
схемы последней сборки. Для запросов с `docs.blago.coop`/`coopenomics.github.io`
на шлюзе оркестратора включён CORS (`GRAPHQL_CORS_ORIGINS`, `components/orchestrator/src/main.ts`).

### Манифест и храповик приложений

`components/docs/app-schemas/manifest.json` — единый реестр приложений каталога
в документации. На каждое приложение в нём записаны:

- `id`, `package`, префикс полей `prefix`;
- `schema` — снимок клиентской схемы (`<app>.graphql`), `sdk` — карта
  экспортов локального SDK (`<app>.sdk.json`);
- `docs` — папка/страницы документации и флаг `documented`;
- `min_queries`, `min_mutations`, `min_documented` — baseline-пороги;
- у ядра — `core.min_queries` / `core.min_mutations`.

Сейчас в манифесте 9 приложений: 7 документированных (`marketplace`,
`blagorost`, `edubridge`, `ku`, `robot`, `chatcoop`, `cardcoop`), `greetings`
(схема снята, документация приложения ещё не написана — предупреждение, не
ошибка) и `dadata` (работает через операции ядра).

**Храповик** — это `components/docs/check_schema_ratchet.py`: пороги могут
только расти. Скрипт падает, если:

- у приложения из манифеста нет снимка схемы/SDK-карты/страницы документации;
- число Query/Mutation приложения или ядра упало ниже baseline;
- у приложения появилось корневое поле без его префикса;
- покрытие документации (`app_operation`) упало ниже `min_documented`;
- `app_operation` ссылается на приложение, которого нет в манифесте;
- `--check-testnet` нашёл на testnet корневые поля, которых нет ни в ядре, ни
  в снимках приложений (забыли новое приложение или не обновили снимок).

`--raise-baseline` поднимает пороги до текущих значений (только вверх);
`--check-testnet` по умолчанию ходит на
`https://testnet.coopenomics.world/backend/v1/graphql`.

**Где подключено:**

- базовый `pnpm check` в mono (`scripts/check.sh`, ярус A «границы») и
  отдельный `pnpm check:docs-ratchet` — при добавлении приложения в mono
  нельзя забыть манифест и документацию;
- `.github/workflows/check.yaml` — тот же `pnpm check` на релизных ветках;
- `publish-blago-docs.yaml` (C9S/coopenomics) — шаг `Check schema ratchet`
  вместе с unit-тестами, `--check-testnet` и проверкой голден-кадров
  документации (`docs-harness/bin/golden.mjs --check`).

**Голден-кадры.** Эталонные скриншоты документации лежат в
`components/docs/docs/assets/**/*.png`, их SHA-256 — в
`components/docs-harness/golden-assets.json`. `pnpm check:golden` (входит в
`pnpm check`) падает, если кадр изменили или добавили без обновления голдена.
Одобренное обновление кадров делает `components/docs-harness/lib/install.mjs`
(или `node components/docs-harness/bin/golden.mjs --update` после вычитки).
Автоматический ночной визуальный контроль и еженедельная синхронизация
запускаются из Kandev; агент сам смотрит изменённые кадры и выносит владельцу
только серые случаи/подозрения на регрессию.

**Добавить новое приложение каталога:**

1. скопировать `frontend/schema.graphql` приложения в
   `components/docs/app-schemas/<id>.graphql` и при необходимости карту SDK в
   `<id>.sdk.json`;
2. добавить запись в `manifest.json` с префиксом, путями `docs`, минимальными
   `min_queries`/`min_mutations`/`min_documented`;
3. добавить страницы в `components/docs/docs/new/<id>/` и подключить их в
   `nav/apps.yml`, `newsite/build.sh`, карточку приложения;
4. проставить на страницах `{{ app_operation("<id>", "<операция>") }}`;
5. выполнить `python3 components/docs/check_schema_ratchet.py --check-testnet`,
   затем `--raise-baseline`, и `python3 -m unittest discover -s components/docs/tests -p 'test_*.py'`.

Тесты храповика и песочницы: `components/docs/tests/test_schema_ratchet.py`
(уменьшение операций/покрытия, пропавшая схема, чужой префикс, неизвестное
приложение, подъём baseline, сборка combined-схемы, ассеты GraphiQL).

**CORS и релиз.** GraphiQL с домена документации ходит на `/backend/v1/graphql`
напрямую из браузера. В `components/orchestrator/src/main.ts` включён CORS
только для `docs.blago.coop`, `docs-preview.blago.coop`, `coopenomics.github.io`
и localhost; чужой origin получает отказ, credentials не включены (токен
передаётся заголовком `Authorization`). Свой домен документации/стенда
задаётся переменной `GRAPHQL_CORS_ORIGINS` в окружении оркестратора (можно
добавить в плейбук/`docker-compose` узла, если нужен нестандартный домен).
Изменение безопасно для прода: это не открытый `*`, а фиксированный список
доменов документации; до выкатки на узле live-интроспекция с сайта недоступна,
и песочница показывает фолбек-схему.

**Подготовка релиза.** Изменения оркестратора (`graphql-cors.ts`), объединённой
схемы, манифеста и песочницы лежат в ветке `docs/sdk-operations-accordion`
(PR #389); после merge в `dev` релиз идёт обычным `pnpm run cut` →
`pnpm run testnet` → `pnpm run production`. После выкатки проверить
`Access-Control-Allow-Origin` на `POST https://testnet.coopenomics.world/backend/v1/graphql`
с `Origin: https://coopenomics.github.io`.

## Операции приложений

Страницы приложений (`marketplace`, `blagorost`, `edubridge`, `ku`, `robot`,
`chatcoop`) связывают экраны с операциями своих GraphQL-схем макросом
`{{ app_operation("<приложение>", "<операция>", "<подпись>") }}`. Снимки схем
лежат в `components/docs/app-schemas/<приложение>.graphql` (для `blagorost` —
`capital.graphql`, для `robot` — `autoboard.graphql`), а карта экспортов SDK
приложений (путь `Mutations.*`/`Queries.*`, модуль, наличие `IInput`) — в
`components/docs/app-schemas/<приложение>.sdk.json`. Макрос показывает вызов
через SDK с переменными, входные типы, результат-селектор и GraphQL-сигнатуру.
При обновлении схемы или SDK приложения замените оба снимка по его
`frontend/schema.graphql` и `frontend/src/sdk`. Проверка ссылок и таблица
покрытия: `python3 components/docs/check_docs_refs.py --write-coverage docs/plans/99D-1-api-coverage.md`.
