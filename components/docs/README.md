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
пересобирают из локальной схемы перед сборкой сайта. Локально без запуска backend:

```bash
pnpm --filter @coopenomics/controller run generate-schema
pnpm --filter @coopenomics/controller run docs
```

Первая команда строит `components/controller/schema.gql` из code-first описания,
вторая собирает `components/controller/docs` по `spectaql-config.yml` с
`introspection.schemaFile: ./schema.gql` и `servers.url` для адреса API.
