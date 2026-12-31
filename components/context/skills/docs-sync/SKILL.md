---
name: docs-sync
description: "DocsSync — цикл актуализации документации в CI: сценарии docs-harness, прогоны ui-docs в GitHub Actions, разбор кадров и текстов, синхронизация с планом и Blago, предпросмотр на GitHub Pages и PR в Gitea. Используй, когда нужно обновить скриншоты/страницы документации, разобрать красный прогон, добавить или поправить сценарий, собрать и показать предпросмотр ветки или подготовить PR документации."
---

# DocsSync — синхронизация документации

Скилл ведёт полный цикл документации «Благономики» (`docs.blago.coop`): от прогона
визуальных сценариев в CI до сверки кадров с прозой, PR в Gitea и предпросмотра
ветки на внешнем сайте. Связан с `doc-shoot` (там базовый процесс съёмки), но
описывает актуальную схему после перевода на CI-first и iframe-столы.

## Жёсткие правила

- **Никаких локальных стендов, бэкенда, браузера и Playwright.** Все прогоны —
  только в GitHub Actions (`workflow_dispatch` workflow `ui-docs.yaml`). Локально
  можно править код/сценарии, `node --check`, читать и разбирать артефакты.
- **PR — только в Gitea** (`C9S/mono`, база `dev`), не в GitHub-зеркало. Прямые
  коммиты в `main`/`mvp` запрещены.
- **Прод-документация `docs.blago.coop` — не для веток.** Предпросмотр ветки
  публикуем только на внешний **GitHub Pages**: `https://coopenomics.github.io/`.
  На `docs-1`, `docs-preview.blago.coop` и наш international-сервер ветки не
  выкладывать.
- **Documentation-only PR can be merged by the agent.** Если PR ночного/визуального
  контроля содержит только кадры, голден-ассеты, прозу docs и сценарии
  docs-harness (без кода продукта), прогоны зелёные, предпросмотр проверен и нет
  дефекта/серого случая — слить в `dev` самому через merge API Gitea
  (`POST /repos/C9S/mono/pulls/<n>/merge`, `Do: merge`), удалить ветку и
  синхронизировать GitHub-зеркало. Слово владельца 26.12.2026: «сливай сам, если
  просто изображения, фиксы простые».
- **Проза — для пользователя, а не для разработчика.** Пользовательская часть
  пишется для председателя кооператива, кассира и пайщика: что это, зачем,
  как выглядит и что нажимать по кадрам. Никаких имён таблиц БД, путей к
  файлам, API-полей, внутренних форматов и жаргона в основном тексте.
  Технические подробности — только в разделе `## Разработчикам` внизу
  страницы: методы SDK, права, интеграционные контракты и высокоуровневые
  гарантии (без «где лежит в коде» и имён таблиц). Это правило для любой
  страницы, которую добавляет визуальный контроль документации.
- **Не маскировать дефекты продукта тестом.** Реальный баг UI фиксировать в
  отчёте PR; сценарий не подгонять под сломанное поведение.
- **Скриншоты владельцу — встроенными картинками прямо в ответе и PR, через
  публичный S3 (скилл `s3-upload`).** Не давать владельцу единственный путь в
  локальном worktree/`shots/`, артефакт CI или голые ссылки, по которым надо
  кликать: владелец просил показывать кадры прямо в чате/PR (25.12.2026). Каждый
  показываемый кадр (особенно дефект — сравнение «было → стало») выгружать в
  `c9s/voskhod/public/docs-visual/<YYYY-MM-DD>/`, проверять `curl -sI` → 200 и
  вставлять в ответ и тело PR как `![подпись](url)` (ссылку можно дублировать
  рядом); для пакета — прямые ссылки на файлы. Ссылки на S3 фиксировать в
  `docs-visual-watch.md`.
- **Не трогать чужие незакоммиченные правки** (`components/app-kit/...` и т.п.).
- После значимых этапов обновлять файл-задачник и синхронизировать его с Blago:
  `docs/plans/...md` → `blago add <id> && blago push`.

## Где что лежит

- Тексты: `components/docs/docs/new/<раздел>/*.md`.
- Кадры: `components/docs/docs/assets/new/<раздел>/<сценарий>/*.png`.
- Меню: `components/docs/nav/platform.yml` (ядро) и
  `components/docs/nav/apps.yml` (приложения).
- Сценарии/раннеры: `components/docs-harness/`:
  - `scenarios/<приложение>/.../*.mjs`;
  - `bin/run-<приложение>-all.mjs` — раннеры; `bin/run-blagorost-all.mjs` — две
    группы (`pre`, `voting`);
  - `lib/suite.mjs` — общий раннер (`--only=`, `--from=`, `prepare`);
  - `bin/diff-shots.mjs` — сравнение кадров и SHA-256 с голденом (`pnpm docs:diff`);
  - `bin/golden.mjs` — эталонные SHA-256 кадров `components/docs-harness/golden-assets.json`; `--check` входит в `pnpm check`, `--update` после одобренного обновления кадров;
  - `bin/pull-run.mjs` — забор артефакта (`pnpm docs:pull`);
  - `lib/install.mjs` — установка PNG/`draft.md` в `components/docs/docs`.
- Внешние приложения каталога: сценарии в их репозиториях (`app-autoboard`,
  `app-chatcoop`, `app-cardcoop`, `app-ku`), подключаются через
  `scripts/blackbox/core-apps.list` и `ui-apps.list`; свой PR — в репозиторий
  приложения (`C9S/app-ku#4` — пример).
- Сборка сайта: репозиторий `C9S/coopenomics` (`~/coopenomics-docs`),
  `newsite/build.sh`, workflow `.github/workflows/publish-blago-docs.yaml`.
  Меню и контент берутся из `mono`; новый каталог в `newsite/build.sh` и
  карточка приложения при необходимости добавляются в `coopenomics`.
- Задачник и журнал: `docs/plans/C28-124-docs-screenshots-sync.md`, `docs/plans/99D-1-technical-docs-sdk.md`.
- GraphQL-справочник: `components/controller/docs/index.html` (SpectaQL).
  Собирается из локальной схемы `components/controller/schema.gql` командой
  `pnpm --filter @coopenomics/controller run docs` (в `spectaql-config.yml`
  указан `introspection.schemaFile: ./schema.gql`). Схему даёт
  `pnpm --filter @coopenomics/controller run generate-schema` (code-first,
  backend поднимать не нужно). В `preview.yml` и `publish-blago-docs.yaml`
  оба шага стоят перед сборкой сайта, поэтому новые поля и операции сами
  попадают в `/graphql/index.html`; отдельно коммитить `controller/docs`
  не требуется. Если снимок справочника ещё без якоря операции, макрос
  `sdk_operation` показывает имя поля GraphQL простым кодом.
- Проверка ссылок: `python3 components/docs/check_docs_refs.py` сверяет
  `sdk_operation`/`sdk_class`/`sdk_type`/`get_sdk_doc` с TypeDoc SDK и
  `schema.gql`, а `get_graphql_doc` — с полями Query/Mutation. В `preview.yml`
  и `publish-blago-docs.yaml` она идёт после генерации SDK/GraphQL-справочников;
  отчёт пишется в Job Summary. Макрос `app_operation("<app>", "<операция>", "…")`
  описывает операции схем приложений каталога из `components/docs/app-schemas/`;
  при обновлении схемы приложения обновите её снимок. `--write-coverage <файл>`
  сохраняет таблицу «операция → страница» и покрытие приложений. `preview.yml` запускается и по расписанию
  (понедельник 04:00 UTC) из `dev` — еженедельная пересборка справочников и
  предпросмотра.
- Объединённая схема и песочница: `node components/docs/build_combined_schema.mjs`
  собирает core + `components/docs/app-schemas/manifest.json` в
  `schema.combined.gql` и фолбек-интроспекцию для GraphiQL
  (`/graphql/sandbox/`). Сама песочница загружает схему интроспекцией выбранного
  endpoint (testnet или свой сервер), фолбек — снимок документации.
  Храповик: `python3 components/docs/check_schema_ratchet.py [--check-testnet]`,
  пороги и список приложений — в `manifest.json`, тесты — в
  `components/docs/tests/`. Новое приложение каталога добавляется в манифест
  со снимком схемы и разделом документации; уменьшение операций/покрытия
  валит CI. Базовый `pnpm check` (`scripts/check.sh`, `pnpm check:docs-ratchet`)
  тоже гоняет храповик — забыть приложение в манифесте нельзя.

## Сюиты и запуск в CI

Доступные `app` в `ui-docs.yaml`: `soviet`, `chairman`, `expenses`, `cashier`,
`reports`, `participant`, `marketplace`, `marketplace-keu`, `edubridge`,
`blagorost` (`--group=pre`), `blagorost-voting` (`--group=voting`), `auth` (вход, вступление в
пайщики, восстановление доступа), `robot`, `chatcoop`, `cardcoop`, `ku`
(внешние — из `core-apps.list`/`ui-apps.list`).

Перед запуском ветку с правками нужно запушить в Gitea и обновить GitHub-зеркало:

```bash
# из ~/.config/tea/config.yml достать token
curl -s -X POST -H "Authorization: token $TOK" \
  https://git.coopenomics.world/api/v1/repos/C9S/mono/push_mirrors-sync
# иногда первый ответ 422 — повторить через 2–3 с до 200
```

Запуск прогона:

```bash
gh workflow run ui-docs.yaml -R coopenomics/mono --ref <ветка> -f app=<сюита>
# точечно только нужные сценарии (через запятую):
gh workflow run ui-docs.yaml -R coopenomics/mono --ref <ветка> \
  -f app=blagorost -f only=adaptation,clearance,project-create
```

Важно:
- `only=` работает только внутри выбранной группы сюиты; частичный прогон
  `ku/trusted-*` без предыдущих сценариев упадёт — сюиту `ku` гонять целиком.
- `blagorost` и `blagorost-voting` — **два разных чистых прогона**: голосование
  и результаты необратимо меняют состояние.
- Полный `blagorost` pre идёт заметно дольше точечного (12 сценариев ×
  prepare); финальную проверку лучше делать полным прогоном.
- Прогоны не отменяют друг друга, но могут ждать общий раннер; статус смотреть
  `gh run view <id> -R coopenomics/mono`.

## Забрать и разобрать результат

Артефакт: `ui-docs-<app>-<run_id>` (внутри `shots/<сценарий>/…` и
`shots/_suite/{summary.json,diff.md}`).

```bash
pnpm docs:pull --app=<app> --run=<run_id>
# для voting поверх pre:
pnpm docs:pull --app=blagorost-voting --run=<run_id> --keep
pnpm docs:diff --app=<базовое-приложение>
```

Либо напрямую: `gh run download <run_id> -R coopenomics/mono -n "ui-docs-<app>-<run_id>" -D /tmp/ui-...`.
Смотреть: `summary.json` (passed/failed, `reason`), `FAIL.png`, `console.log`,
лог шага — `gh run view <run_id> --log | grep -a ...` (ANSI-коды могут ломать
grep).

Установка кадров из манифеста: у каждого `manifest.json` есть
`meta.assetsDir` и `shots[].file`; копировать PNG в
`components/docs/docs/<assetsDir>/<file>`, старые неактуальные кадры удалять
осознанно. После установки проверить, что все ссылки `/assets/new/...` из
страниц существуют, а новые кадры не остались без упоминания. Для черновика
страницы: `node components/docs-harness/lib/install.mjs <сценарий> [--md]`.

Алгоритм:
1. Красные сценарии — смотреть причину (`result.json`, `console.log`, FAIL-кадр),
   чинить селектор/ожидание сценария или harness; только потом перезапуск.
2. По зелёным прогонам открыть изменившиеся/новые PNG глазами и сверить с
   прозой; при несовпадении текста — править страницу.
3. Сюита считается закрытой, только когда все её сценарии зелёные.

## Актуальные грабли (проверено)

- **Iframe `@voskhod/capital`:** содержимое страниц — в рамке; кнопки действий
  страницы (`Проект`, `Артефакт`, `Задача`, `План`, `Внести деньгами` и др.)
  рисуются через bridge в **шапке стола (host)**, поэтому кликать их через
  `page.host` / host-locator. Диалоги открываются внутри рамки (`page.locator`).
  В `docs-harness/lib/frame-page.mjs` есть `page.host` и `page.frame()`.
- В шапке бывает **скрытый мобильный дубль** кнопки: CSS-селекторы
  `button:has-text(...)` могут взять скрытый элемент. Для host-кнопки брать
  `page.host.locator('button', { hasText: ... })`; видимость проверять по
  `getBoundingClientRect()` (у fixed-шапки `offsetParent === null`).
- **Тосты** (`Заявка подана`, `Доверенное лицо принято`) не всегда видны в
  рамке — ждать изменение состояния строки/панели (`На рассмотрении`,
  `Рассмотрена`, появление доверенного), а не текст тоста.
- **Ключи при входе по паролю:** вход со стола ротирует ключ в цепи. В
  `seed-capital` есть `withFixtureKeys` / `restoreFixtureKeys` (`signed-document.ts`),
  оборачивать подписи фикстур; для ku-подобных репозиториев — аналог
  (`activateFixtureKeys`/`changeActiveKey`).
- **Учёт времени app-capital:** авто-билеты отключены (562-14). Сценариям
  `tasks`/`commits` нужна фаза `08-investments` (компонент `Active`), иначе все
  часы по DONE-задачам остаются «В работе». В `09-tasks` ручные worklog-записи
  создаются через `capitalAddWorklog` (идемпотентно, от имени председателя).
- **Draw.io:** внешний `embed.diagrams.net` в CI может не загрузиться; редактор
  показывает индикатор загрузки до `safetyRevealTimer` (45 с), потом пустой
  iframe. В документации честно писать про доступ к `embed.diagrams.net`, не
  выдавать пустой кадр за редактор.
- **`app-ku`:** при правках сценариев/seed открывать PR в `C9S/app-ku`; в
  `core-apps.list`/`ui-apps.list` временно указывать ветку PR, после merge
  вернуть `dev`.
- **Регистрация (`auth/signup`):** ошибка `GENERATOR_DOCUMENT_TYPE_UNKNOWN:
  Документа с номером N в реестре нет — собрать его нельзя` на шаге
  «Проверьте заявление» означает, что манифест приложения (`app-capital`,
  `package.json` → `coopenomics.coreRegistries.agreements[].registry_id`)
  ссылается на шаблон, которого нет в `@coopenomics/docs-templates`. Проверять
  `registry_id` в манифесте приложения, а не селектор сценария; чинить PR в
  приложении и временно указывать его ветку в `core-apps.list` (так закрыт
  `app-capital#21`: `blagorost_offer` 999 → 1000).
- **Навигация `nav/platform.yml`:** не делать вложенную группу, где первым
  пунктом лежит `registration/index.md`, а следом другие страницы —
  `mkdocs-section-index` сворачивает её в один пункт, и `join`/`recover` пропадают
  из меню. Пишите пункты плоско (`Вступление в кооператив: registration/index.md`,
  `Вступить в пайщики: registration/join.md`, `Восстановление доступа: auth/recover.md`).

## Обновление прозы и навигации

- Тексты писать по фактам кадров и кода приложения, без «воды» и домыслов.
- Новый экран без страницы: создать `new/<раздел>/<страница>.md`, положить
  кадры в `assets/new/...`, добавить пункт в `nav/platform.yml` или
  `nav/apps.yml`; для нового приложения — еще `newsite/build.sh` и карточку в
  `coopenomics/newsite/parts/apps/index.md`.
- **Не придумывать новые сценарии ради покрытия.** Если экрана/сценария в
  продукте нет — не плодить фиктивный; если сценарий уже есть в harness, но не
  задокументирован — исследовать и завести/дополнить страницу и кадры (так
  закрыты `expenses/counterparties`, `reports/funds`, `chairman/cooperative-params`).
  Приложения без документации (`app-greetings`, `app-dadata`) — отдельные
  задачи, их не выдавать за покрытые.
- **Техническая часть страниц «Разработчикам»** — свёрнутые аккордеоны SDK:
  `{{ sdk_operation("Mutations.Accounts.RegisterAccount", "Зарегистрировать аккаунт") }}`,
  `{{ sdk_class("Classes.Document", "Подпись документа ключом") }}`,
  `{{ sdk_type("SignedBlockchainDocument", "Подписанный документ") }}`,
  `{{ sdk_install() }}`. Одна строка макроса `main.py` собирает независимый
  `<details>` с путём SDK, ссылками SDK/GraphQL, описанием TypeDoc, примером
  вызова и `IOutput`; блоки открываются по несколько сразу и по умолчанию
  свёрнуты. Не разворачивать цепочки мутаций и интерфейсов простынёй в тексте
  страницы. Справочник макросов — `components/docs/macros-guide.md`.

## Предпросмотр ветки (внешний, GitHub Pages)

Для просмотра собранного сайта до прода используется **внешний** GitHub Pages:
`https://coopenomics.github.io/` (репозиторий
`coopenomics/coopenomics.github.io`, workflow `.github/workflows/preview.yml`).
Сайт собирается из `coopenomics@master` + ветки `mono` тем же
`newsite/build.sh`, что и прод; `robots.txt` закрывает индексацию. Наш
`docs-1`/`docs-preview.blago.coop` не задействуются.

Запуск/обновление предпросмотра для ветки:

```bash
gh workflow run preview.yml -R coopenomics/coopenomics.github.io \
  -f mono_ref=<ветка-mono> \
  # необязательно: -f coopenomics_ref=<ветка-каркаса>
```

Проверить: `gh run view <run_id> -R coopenomics/coopenomics.github.io` → success,
затем `curl -sI https://coopenomics.github.io/` (200) и открыть/проверить
несколько изменившихся страниц и картинок (`/assets/new/...` также 200).
После новых коммитов в ветку перезапускать команду заново. Ссылку на превью
указывать в PR и в отчёте владельцу.

**Прод:** после согласования и merge PR в `dev`/`testnet`/`main` прод-сборка
`docs.blago.coop` идёт через `publish-blago-docs.yaml` (GH-зеркало
`coopenomics/coopenomics`, dispatch `deploy_blago_docs` из
`.github/workflows/docs-dispatch.yaml` или ночной cron). Руками прод-сборку
веткой не запускать.

## Цикл PR, план и Blago

1. Ветка от `dev` (`docs/...`), коммиты по этапам, пушить в Gitea; зеркало
   GitHub обновлять `push_mirrors-sync` (см. выше).
2. Обновить `docs/plans/<план>.md`: что снято, какие сюиты зелёные (ID
   прогонов), какие дефекты найдены, какие хвосты.
3. Синхронизировать план в тело задачи Blago (сохранить frontmatter):
   `blago add <id> && blago push` из рабочего workspace (`~/blago/<env>`).
4. Создать PR в Gitea (`tea pr create`/API) в `dev`; в теле коротко:
   что изменилось в harness/CI и сиде, какие сценарии/страницы/кадры
   обновлены, ID зелёных прогонов, найденные дефекты UI (не маскировались),
   отдельные PR в приложения, ссылка на предпросмотр, открытые хвосты.
5. После merge/решения владельца — прод-публикация; временные ветки
   приложений в списках вернуть на `dev`.

## Anti-patternы

- Запускать стенды/браузер локально «на секунду» — нет, только CI.
- Пушить предпросмотр ветки на боевой `docs-preview.blago.coop`/`docs-1`.
- Перезаписывать существующий текст страницы без сверки с новым кадром.
- Забыть `only`-совместимость сюиты (`ku` гонять целиком) или перепутать
  `blagorost` и `blagorost-voting`.
- Коммитить чужие файлы и `components/app-kit/template/INSTALL.md`.
- Скрывать расхождение/баг словами «особенность стенда»; всё спорное — в
  отчёт PR и владельцу.
