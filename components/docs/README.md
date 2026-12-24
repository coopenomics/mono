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

### Манифест и храповик

`components/docs/app-schemas/manifest.json` перечисляет приложения каталога,
их снимки схем, документацию и минимальные baseline-числа операций/покрытия.
`python3 components/docs/check_schema_ratchet.py` проверяет, что снимки и
документация не уменьшились; `--check-testnet` дополнительно сверяет префиксы
живой схемы testnet с манифестом и ловит забытое приложение; `--raise-baseline`
поднимает пороги до текущих значений. Тесты: `python3 -m unittest discover -s components/docs/tests -p 'test_*.py'`.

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
