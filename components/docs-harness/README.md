# docs-harness

Сценарии Playwright, которые ходят по реальному desktop UI и собирают скриншоты для документации. Один сценарий = один раздел инструкции.

## Конвенции

- **Скриншоты** всегда 1600×1000 px (viewport 1600×1000 CSS-px × `deviceScaleFactor: 1.0`). Параметры в `lib/harness.mjs`, менять нельзя — иначе в документации будут прыгать размеры. Ширина 1600 CSS-px — обычный рабочий монитор (у владельца 1600): на 1120 px стол оказывается на грани мобильной вёрстки и таблицы/формы обрезаются, хотя прокрутка внутри них есть.
- **Тестовые пайщики** только с человеческими именами. Фикстуры в `state/participants/<username>.json`; username/email/WIF не меняются между прогонами.

## Запуск одного сценария

Перед прогоном должны быть подняты:
- блокчейн (`node` контейнер) — отдаёт chain info на `http://127.0.0.1:8888`
- индексатор цепи (`parser2`)
- controller (`coopback`) — `http://127.0.0.1:2998`
- desktop dev-сервер — `http://127.0.0.1:2999`

```bash
cd docs-harness
node run.mjs auth/signin                                 # 1. прогон → shots/auth/signin/*.png + manifest.json
node lib/render-md.mjs shots/auth/signin/manifest.json   # 2. черновик MD (только если draft.md ещё нет;
                                                         #    --force перегенерирует скелет)
# 3. пишешь прозу с admonitions в shots/auth/signin/draft.md руками
node lib/install.mjs auth/signin                         # 4. PNG+MD → ../components/docs/docs/
                                                         #    (--md чтобы принудительно перелить draft.md
                                                         #    поверх существующего; --docs-root=<path>
                                                         #    для другого клона)
```

## Контур сборки документации (end-to-end)

```
scenario.mjs ──run.mjs──► shots/<s>/*.png + manifest.json
                            │
                            ▼
             (ты дописываешь прозу в shots/<s>/draft.md)
                            │
                            ▼
              ──install.mjs──► components/docs/docs/
                                 ├── assets/new/<s>/*.png
                                 └── new/<s>/index.md

       ┌─────────────────────────────┘
       ▼
   components/docs/nav/{platform,apps}.yml  (один раз на новый раздел — руками)
       │
       ▼
   C9S/coopenomics/newsite/build.sh
       │
       ▼
   site-preview/  ← готовая статика docs.blago.coop
```

Полный пример локальной сборки и предпросмотра:
```bash
MONO_DIR=/путь/к/mono bash /путь/к/coopenomics-docs/newsite/build.sh
python3 -m http.server 8000 --directory /путь/к/coopenomics-docs/site-preview
```

Скрипт `newsite/build.sh` забирает страницы из `components/docs/docs/new/`, картинки из `components/docs/docs/assets/` и меню из `components/docs/nav/{platform,apps}.yml` — абсолютные пути `/assets/new/…/*.png` работают на `docs.blago.coop` без доп. настроек.

## Прогон в CI (workflow `ui-docs`)

Сюита приложения гоняется на GitHub Actions без локального стенда: пуш в ветку
`ci/ui-docs-<приложение>` либо кнопка workflow_dispatch с выбором приложения.
Стенд поднимает `scripts/blackbox/stack.sh` (фазы до `app`, затем `desktop` —
собранный SSR рабочий стол в контейнере за nginx стенда, http://localhost:8088,
`browser` — chromium, `ui <приложение>` — раннер сюиты, `uidiff` — сравнение
кадров с документацией, `uisummary`).

Выход прогона — артефакт `ui-docs-<приложение>-<run_id>`: каталог `shots/`
целиком. Скачать на стенд и работать как после локального прогона:

```bash
pnpm docs:pull --app=marketplace             # последний завершённый прогон ветки
pnpm docs:pull --app=marketplace --run=<id>  # конкретный
pnpm docs:diff --app=marketplace             # shots/_suite/diff.md: что разошлось с docs
node lib/install.mjs <сценарий> [--md]       # кадры (и проза) в components/docs/docs
```

`bin/diff-shots.mjs` сравнивает свежие кадры с `components/docs/docs/<assetsDir>`
попиксельно и перечисляет: красные сценарии, изменившиеся кадры (доля пикселей
и страница), новые кадры и кадры документации, которых сценарий больше не
снимает; у каждого свежего кадра в `manifest.json` пишется `sha256`, а отчёт
показывает изменения SHA-256 и расхождения с голден-манифестом.

**Голден-ассеты.** Кадры документации (`components/docs/docs/assets/**/*.png`) —
эталоны. Их SHA-256 лежит в `components/docs-harness/golden-assets.json`:

```bash
node bin/golden.mjs --check    # все ли кадры совпадают с голденом (входит в pnpm check)
node bin/golden.mjs --update   # переснять голден после одобренного обновления кадров
```

`lib/install.mjs` после копирования одобренных кадров сам обновляет их SHA-256
в голдене. Если `diff-shots` показывает `hashChanged` (SHA-256 изменился, а
разница ниже пиксельного порога) или `changed` — кадр нужно открыть глазами:
намеренное изменение UI → обновить кадр и документацию; подозрение на
регрессию → не перезаписывать эталон, зафиксировать дефект.

Новое приложение заводится в трёх местах: раннер `bin/run-<приложение>-all.mjs`
(группы сценариев поверх общего `lib/suite.mjs`; образцы — `run-marketplace-all.mjs`,
`run-edubridge-all.mjs`), ветка `case` в `cmd_ui` в `stack.sh`, список `options`
у `workflow_dispatch` в `.github/workflows/ui-docs.yaml`. Стенд готовят фазы
засева: Стол заказов — `components/boot/src/scripts/seed-marketplace`,
«Образование» — `components/api-tests/src/seed/edubridge` (на помощниках
внешнего слоя тестов); какая команда у какой группы — `lib/prepare.mjs`.

Сюиты ядра (`soviet`, `chairman`, `expenses`, `cashier`, `reports`, `participant`)
запускаются так же через `workflow_dispatch` по имени приложения. Сюита
«Благорост» разделена на две части, потому что голосование и результат
необратимо меняют состояние компонента: `blagorost` (`--group=pre`) и
`blagorost-voting` (`--group=voting`) — это два отдельных чистых прогона CI;
обе пишут кадры в `shots/blagorost/`.

Публикация сайта: `components/docs/nav/{platform,apps}.yml` + страницы
`components/docs/docs/new/*` собирает `C9S/coopenomics` (`newsite/build.sh`);
после пуша в `dev`/`testnet`/`main` workflow `docs-dispatch.yaml` дёргает
`repository_dispatch` в `coopenomics/coopenomics` (токен `COOPENOMICS_PAT`),
сборка публикует `docs.blago.coop`. Новый раздел в `docs/new/` без пункта в
`nav` на сайт не попадёт; для внешнего приложения сценарии и `suite.json`
живут в его репозитории (`docs-harness/`), строка — в `scripts/blackbox/ui-apps.list`.

## Как добавить новый сценарий

1. Создать `scenarios/<раздел>/<имя>.mjs` с обязательными `meta.docPath`
   (страница в `components/docs/docs/new/...`) и `meta.assetsDir`
   (каталог кадров в `components/docs/docs/assets/new/...`), а если это новое
   приложение — добавить сценарий в раннер его сюиты.
   ```js
   export const meta = {
     title: 'Название',
     docPath: 'new/<раздел>/<имя>.md',
     assetsDir: 'assets/new/<раздел>/<имя>',
     role: 'chairman',   // или 'participant'
   };
   export default async ({ page, shot, expect, env }) => {
     // ...
     await shot(page, '01-что-то', 'Человекочитаемое описание шага');
   };
   ```
2. `shot(name, description)` — имя попадает в PNG и в `manifest.json`, description — в alt-текст MD.
3. Ассерты: импорт не нужен, `expect` прокидывается в контекст сценария.

## Файлы

- `run.mjs` — запускает сценарий, пишет `shots/<scenario>/*.png` и `manifest.json`
- `lib/harness.mjs` — бутстрап playwright, общие хелперы (logInAsChairman и т.д.)
- `lib/render-md.mjs` — превращает `manifest.json` в `draft.md`
- `lib/install.mjs` — копирует PNG (и draft.md для новых доков) в docs-репозиторий
- `bin/run-marketplace-all.mjs` — сюита Стола заказов по цепочке состояния (образец раннера приложения)
- `bin/diff-shots.mjs` — сравнение кадров прогона с кадрами в docs и голден-хэшами, отчёт `shots/_suite/diff.md`
- `bin/golden.mjs` — проверка/обновление `golden-assets.json` (SHA-256 эталонных кадров)
- `bin/pull-run.mjs` — скачивание артефакта прогона ui-docs с GitHub Actions в `shots/`
