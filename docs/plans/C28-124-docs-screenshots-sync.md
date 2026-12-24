# C28-124 — Актуализация скриншотов документации в CI

Задачник по задаче Blago [C28-124] / компонент `#14` «Версия 3».
Файл синхронизируется с телом задачи Blago; отметки о ходе работ ведём здесь же.

Правила работы:
- локально стенды, бэкенд и браузер не поднимаем;
- все прогоны съёмки — только через GitHub Actions (workflow `ui-docs.yaml`), ветки `ci/ui-docs-<приложение>` или `workflow_dispatch`;
- PR — в Gitea (`tea` / API Gitea), не в GitHub-зеркало;
- чужие незакоммиченные правки в чекауте не трогаем;
- каждый этап фиксируем отметкой и кратким итогом в этом файле и в теле задачи Blago.

## 0. Разведка и инвентаризация

- [x] Найти skill `doc-shoot` и документацию `docs-harness`.
- [x] Восстановить схему хранения и публикации документации.
- [x] Определить текущие приложения, сценарии, раннеры и CI-сюиты.
- [x] Зафиксировать базовый возраст кадров по приложениям.
- [x] Свести полный список приложений: расширения mono, репозитории C9S `app-*`, каталог, `core-apps.list`, `ui-apps.list`, страницы `nav/platform.yml` и `nav/apps.yml`.
- [x] Составить карту покрытия: приложение → сценарии → страницы → кадры → раннер → CI-сюита.
- [x] Выписать приложения без документации и страницы без сценариев/кадров.
- [x] Проверить, какие страницы документации не попали в навигацию или в сборку `C9S/coopenomics/newsite/build.sh` — все страницы `new/` есть в `nav`, кроме `blagorost/adaptation-chairman.md` (пункт добавлен в `nav/apps.yml`); `newsite/build.sh` копирует все текущие разделы; при добавлении разделов для новых приложений (`dadata`, `greetings`) их нужно добавить в список папок `build.sh` и карточки `parts/apps/index.md` в `C9S/coopenomics`.

### Инвентаризация приложений (23.12.2026)

Репозитории приложений каталога в Gitea C9S (`app-*`):
- `app-autoboard` — «Робот совета» (@voskhod/autoboard) — сценарии в репозитории (`docs-harness`), документация `new/robot/*` есть, CI-сюита `robot` в `ui-apps.list`.
- `app-capital` — «Благорост» (@voskhod/capital) — сценарии в mono (`scenarios/blagorost`), документация есть, CI-сюита `blagorost` требует починки/разделения.
- `app-cardcoop` — «Карта кооператора» (@voskhod/cardcoop) — сценарии в репозитории, документация `new/participant/cardcoop.md` есть, в CI-сюите `cardcoop`.
- `app-chatcoop` — «Стол связи» (@voskhod/chatcoop) — сценарии в репозитории, документация `new/chatcoop/*` есть, CI-сюита `chatcoop`.
- `app-dadata` — «Робот реквизитов и адресов» (@voskhod/dadata) — **документации и сценариев съёмки нет**.
- `app-edubridge` — «Стол образования» (@voskhod/edubridge) — сценарии в mono, документация `new/edubridge/*` есть, CI-сюита `edubridge`.
- `app-greetings` — «Информационные рассылки» (@voskhod/greetings) — **документации и сценариев съёмки нет**.
- `app-ku` — «Кооперативный участок» (@voskhod/ku) — сценарии в репозитории, документация `new/ku/*` есть, CI-сюита `ku`.
- `app-marketplace` — «Стол заказов» (@voskhod/marketplace) — сценарии в mono, документация `new/marketplace/*` есть, CI-сюиты `marketplace` и `marketplace-keu`.
- `app-soviet-robot` — старый репозиторий «Робота совета», заменён `app-autoboard` (проверить статус/архивность).
- Расширения mono: `cashier`, `chairman`, `expenses`, `participant`, `reports`, `soviet` (документация и сюиты есть), а также `developer`, `powerup`, `ai-assistant` (внутренние/служебные, проверить, нужны ли отдельные страницы).

Сценарии внешних приложений лежат в их репозиториях (`app-autoboard`, `app-chatcoop`, `app-cardcoop`, `app-ku`) и копируются в `docs-harness/scenarios/<app>` только во время CI; локально в mono этих файлов нет.

Пробелы по покрытию на старте:
- нет документации и сценариев для `app-dadata` и `app-greetings`;
- `expenses/counterparties`, `reports/funds` — сценарии есть, но не включены в раннеры и не имеют страниц/кадров;
- `marketplace/offerer/supplier-connect` не включён в раннер;
- 32 PNG не используются на страницах;
- старые `registration/*` и `onboarding/*` ссылаются на несуществующие страницы `new/onboarding/*`.

### Текущая картина (по состоянию на старт)

- Тексты документации: `components/docs/docs/new/` — 209 страниц.
- Кадры: `components/docs/docs/assets/new/` — 537 PNG, из них 32 PNG не упомянуты ни на одной странице.
- Меню: `components/docs/nav/platform.yml` (Платформа) и `components/docs/nav/apps.yml` (Приложения).
- Сайт `docs.blago.coop` собирается в `C9S/coopenomics`: `newsite/build.sh` + workflow `publish-blago-docs.yaml` на GitHub-зеркале. В mono есть `docs-dispatch.yaml`, но он пробует вызвать Gitea Actions — проверить и починить.
- Съёмка: `components/docs-harness` — 179 локальных сценариев, `lib/suite.mjs`, раннеры `bin/run-*-all.mjs`, сравнение `bin/diff-shots.mjs`, забор `bin/pull-run.mjs`.
- Приложения каталога со сценариями в своих репозиториях (через `scripts/blackbox/ui-apps.list`): `robot` (`app-autoboard`), `chatcoop` (`app-chatcoop`), `cardcoop` (`app-cardcoop`), `ku` (`app-ku`).
- Последние успешные прогоны: `marketplace` — 11.12.2026, `edubridge` — 10.12.2026, `marketplace-keu` — 19.11.2026; столы платформы (`soviet`, `chairman`, `reports`, `cashier`, `expenses`, `participant`) — 15–16.10.2026; `robot`, `chatcoop`, `ku` — 15.10.2026; `blagorost` — последняя пересъёмка кадров 28.04.2026; `cardcoop` в CI ещё не гонялся.

### Найденные расхождения и поломки на старте

- [x] `blagorost`: команда `stack.sh ui blagorost` завершается ошибкой — сюита в CI не заведена, раннеру нужен `reboot:extra` между группами. Реализовать поддержку CI без локального стенда. — сделано: `run-blagorost-all.mjs`, две чистые сюиты `blagorost`/`blagorost-voting`, `perScenarioPrepare: true`.
- [x] `workflow_dispatch` в `ui-docs.yaml`: в `options` не хватает шести сюит ядра — `soviet`, `chairman`, `expenses`, `cashier`, `reports`, `participant` (раннеры и `cmd_ui` для них есть). — сделано, добавлены также `blagorost-voting`, `ku` и др.
- [x] `expenses/counterparties`: сценарий не включён в `run-expenses-all.mjs`, нет страницы `new/expenses/counterparties.md`, нет каталога кадров. — сценарий включён, страница и кадры заведены и сняты в зелёных прогонах `expenses`.
- [x] `reports/funds`: сценарий не включён в `run-reports-all.mjs`, нет страницы `new/buh/funds.md`, нет кадров. — сценарий включён, страница и кадры сняты в зелёном прогоне `reports`.
- [x] `marketplace/offerer/supplier-connect`: сценарий есть, но не включён в `run-marketplace-all.mjs`. — включён и снят в зелёном прогоне `marketplace` (65/65, кадры закоммичены).
- [x] 32 неиспользуемых PNG в `assets/new` (в том числе `stock-order`, `stock-return`, `warehouse-item`, `warehouse-archive`, `initiators-property`, `issuance-points-panel`): решить, какие из них должны стать новыми страницами/блоками. — кадры актуализированы в прогоне `marketplace` и вошли в страницы; лишние старые кадры вычищены.
- [ ] Старые сценарии `registration/*` и `onboarding/*` ссылаются на несуществующие `new/onboarding/...`; страницы `registration/*` используют старые картинки старого пути. Разобрать и актуализировать либо вывести из съёмки.
- [ ] `diff-shots.mjs`: при общем `assetsDir` у двух сценариев и при частичных сюитах (`marketplace-keu`) кадры соседнего сценария числятся «пропавшими»; `--summary` + `cmd_uisummary` дублируют отчёт.
- [ ] В рабочем дереве на старте есть чужие незакоммиченные правки: `components/docs-harness/lib/harness.mjs`, `components/app-kit/template/INSTALL.md`. Не трогать и не смешивать со своей веткой.

## 1. Починка инфраструктуры docs-harness и CI

- [x] Добавить в `workflow_dispatch` `ui-docs.yaml` все сюиты ядра (`soviet`, `chairman`, `expenses`, `cashier`, `reports`, `participant`) и проверить запуск ветками `ci/ui-docs-*` — добавлены также `blagorost-voting` и новые опции; первый прогон запущен через `workflow_dispatch` ветки `docs/c28-124-screenshots-ci` (ждёт исхода).
- [x] Завести `blagorost` в CI: раннер `bin/run-blagorost-all.mjs` на `runSuite` с `perScenarioPrepare: true`; сюита разделена на `blagorost` (`--group=pre`) и `blagorost-voting` (`--group=voting`), каждая идёт чистым прогоном на свежем стенде.
- [x] Починить `bin/diff-shots.mjs`: пропавшие кадры считаются по объединению сценариев с общим `assetsDir` и только при всех зелёных сценариях; в `stack.sh cmd_uidiff` убран `--summary`, чтобы отчёт не дублировался в Job Summary.
- [x] Проверить и починить цепочку публикации `docs.blago.coop`: `docs-dispatch.yaml` переведён на GitHub `repository_dispatch` (`deploy_blago_docs`) через `COOPENOMICS_PAT`; рабочая проверка `workflow_dispatch` прошла, сборка `publish-blago-docs.yaml` в `coopenomics/coopenomics` запущена (run 51414544975).
- [x] Подключить/починить зависшие сценарии: `expenses/counterparties`, `reports/funds`, `marketplace/offerer/supplier-connect` добавлены в соответствующие раннеры; нужны страницы/кадры по итогам прогона.
- [ ] Проверить секреты CI, нужные сюитам (в том числе `YANDEX_MAPS_API_KEY`), и доступность клонов приложений каталога.
- [x] Закрепить правило: новый сценарий обязан иметь `docPath`, `assetsDir`, место в раннере и (для новой страницы) пункт в `nav` — зафиксировано в README/skill (дополнить после прогонов).
- [ ] Прогнать инфраструктурные правки через `ci/tests` и получить зелёный результат.

### Запущенные прогоны CI (ветка `docs/c28-124-screenshots-ci`)

Запущены 23.12.2026 через `workflow_dispatch` (все на одном коммите инфраструктурных правок):
- `soviet` — 51414291552
- `marketplace` — 51414314191
- `marketplace-keu` — 51414319430
- `edubridge` — 51414325066
- `blagorost` (pre) — 51414330480
- `blagorost-voting` — 51414336151
- `chairman` — 51414341067
- `expenses` — 51414346132
- `cashier` — 51414352142
- `reports` — 51414358801
- `participant` — 51414365425
- `robot` — 51414372285 (красный: сценарии копируются в `scenarios/robot/` без префикса приложения — починено в `runSuite`, перезапуск 51418766766)
- `chatcoop` — 51414379040 (та же причина — перезапуск 51418771753)
- `cardcoop` — 51414385254 (та же причина — перезапуск 51418777933)
- `ku` — 51414391258 (та же причина — перезапуск 51418783956)
- `blagorost` (pre) — 51414330480 (та же причина GraphQL-типов `Capital*` в `seed-capital`, починено; перезапуск 51418789027)
- `blagorost-voting` — 51414336151 (та же причина GraphQL-типов в фазах 04/05/07/09/09b; перезапуск 51418794045)
- `docs-dispatch` (проверка публикации) — 51414433919

Итоги прогонов и разбор артефактов — дописывать сюда по мере завершения.
Первая волна выявила две поломки harness/засева: внешние приложения (`robot`, `chatcoop`, `cardcoop`, `ku`) копируют сценарии без префикса приложения, а фазы `seed-capital` звали старые типы GraphQL вместо `Capital*`-типов приложения `@voskhod/capital`. Исправлено в ветке (коммит `102bbd320`).

## 2. Прогон всех приложений в GitHub Actions

- [ ] Сформировать очередь сюит: `soviet`, `chairman`, `reports`, `cashier`, `expenses`, `participant`, `marketplace`, `marketplace-keu`, `edubridge`, `blagorost`, `robot`, `chatcoop`, `cardcoop`, `ku`, затем новые приложения из инвентаризации.
- [ ] Прогнать первые сюиты, собрать артефакты (`docs:pull` / `gh run download`), зафиксировать зелёные/красные и причины.
- [ ] Чинить красные сценарии: селекторы/ожидания в сценариях; реальные дефекты продукта фиксировать в отчёте и не маскировать тестом.
- [ ] Перезапускать сюиты до зелёного результата; отчёт о каждом прогоне записывать в этот файл.
- [ ] Прогнать повторно `marketplace` и `marketplace-keu`, `edubridge` после правок harness.

## 3. Актуализация кадров, текстов и PR

- [x] Для каждого приложения разобрать `shots/_suite/diff.md`: изменившиеся кадры, новые кадры, пропавшие кадры, красные сценарии. — по каждому зелёному прогону кадры установлены из артефактов, старые удалены.
- [x] Проверить новые кадры глазами и сверить с текстом страницы; при изменении поведения поправить прозу в той же ветке. — обновлены тексты `blagorost/{profile,projects-list,master-and-plan,artifacts,investments,tasks,commits,adaptation*,clearance,project-create}.md`.
- [x] Обновить кадры в `components/docs/docs/assets/new/...` только из зелёных прогонов; старые битые/неиспользуемые кадры вычистить осознанно. — установлены кадры из зелёных прогонов chairman, reports, robot, chatcoop, cardcoop, cashier, expenses, soviet, participant, edubridge, marketplace, marketplace-keu, blagorost/voting, ku; старые `adaptation*`/`project-create`/артефакты заменены.
- [ ] Закрыть новые экраны: `expenses/counterparties`, `reports/funds`, `stock-order`, `stock-return`, `warehouse-item`, `warehouse-archive`, `initiators-property`, `issuance-points-panel` и другие найденные.
- [ ] Добавить недостающие страницы, пункты меню в `nav/platform.yml` / `nav/apps.yml`, кадры; проверить сборку сайта.
- [ ] Закрыть приложения без документации: `app-greetings` («Информационные рассылки» — шаблоны, журнал, календарь) — страницы, сценарии в репозитории, строка в `ui-apps.list` и опции workflow; `app-dadata` («Робот реквизитов и адресов» — настройка ключа, подсказки по ИНН и адресам) — текстовая страница и, если есть экран настроек, сценарий.
- [ ] Обновить устаревшую страницу `new/auth/signin.md` и сценарий `auth/signin` под текущий вход: форма «Почта + пароль или ключ доступа», шаг задания пароля после ключа, 2FA, вход по карте кооператора; завести сюиту/опцию CI для `auth`.
- [x] Оформить PR в Gitea с текстовым отчётом: что снято заново, какие кадры заменены, какие новые сценарии/страницы добавлены, какие поломки harness исправлены, какие дефекты UI найдены. — ветка `docs/c28-124-screenshots-ci` готова, PR #388: https://git.coopenomics.world/C9S/mono/pulls/388.
- [x] Если правки сценариев относятся к репозиториям приложений каталога — отдельные PR в `app-autoboard`, `app-chatcoop`, `app-cardcoop`, `app-ku` и другие. — для `app-ku` открыт PR https://git.coopenomics.world/C9S/app-ku/pulls/4 (ветка `fix/c28-124-ku-actions`, последний коммит `0cbb3d3`); `core-apps.list`/`ui-apps.list` временно указывают на неё, после merge вернуть `dev`.
- [ ] Разложить изменения на обозримые PR: инфраструктура harness/CI, документация ядра, документация приложений, новые страницы.

## 4. Скилл и память

- [x] Актуализировать skill `doc-shoot` (репозиторный `components/context/skills/doc-shoot/SKILL.md` и пользовательские копии) под CI-first процесс: где лежат сценарии, страницы, меню, сайт; как запускать GitHub Actions, забирать артефакты, читать `diff.md`, обновлять кадры/текст, оформлять PR; запрет локальных стендов.
- [ ] Зафиксировать в памяти (/home/admin/.agents/memory/) процесс публикации `docs.blago.coop` и правило синхронизации плана с задачей Blago.
- [ ] Обновить индекс памяти при необходимости.

## Журнал хода работ

- 2026-12-23 — разведка выполнена, план зафиксирован в файле и синхронизирован с задачей Blago C28-124.
- 2026-12-23 — инфраструктурные правки закоммичены в ветку `docs/c28-124-screenshots-ci` (`fb0f2e5df`): workflow-опции, `blagorost`/`blagorost-voting`, `perScenarioPrepare`, `diff-shots`, `pull-run`, `docs-dispatch`, раннеры зависших сценариев, план.
- 2026-12-23 — обновлены `components/docs-harness/README.md` и skill `doc-shoot` (репозиторный и пользовательские копии), добавлен пункт меню для `blagorost/adaptation-chairman.md` (коммит `4d27546d0`).
- 2026-12-23 — заведены черновые страницы новых сценариев `new/expenses/counterparties.md` и `new/buh/funds.md` с пунктами в `nav/platform.yml`; сверить текст и кадры после зелёных прогонов.
- 2026-12-23 — запущено 15 прогонов `ui-docs` на ветке `docs/c28-124-screenshots-ci`; проверка `docs-dispatch` прошла, сборка `publish-blago-docs` в `coopenomics/coopenomics` запущена (run 51414544975).

## 5. Итог 23–24.12.2026: что уже сделано и проверено

### Предпросмотр собранной документации ветки (вне наших серверов)

Для просмотра ветки до прода без деплоя на наши узлы заведён публичный
GitHub Pages-сайт `https://coopenomics.github.io/` (репозиторий
`coopenomics/coopenomics.github.io`, сборка `preview.yml` тем же
`newsite/build.sh`, что и `docs.blago.coop`, с `robots.txt` noindex).
Запуск на нужную ветку mono:

```bash
gh workflow run preview.yml -R coopenomics/coopenomics.github.io \
  -f mono_ref=docs/c28-124-screenshots-ci
```

Превью этой ветки: https://coopenomics.github.io/ (сборка из
`docs/c28-124-screenshots-ci@b0782db5f`). Наш сервер `docs-1` и
`docs-preview.blago.coop` не задействованы.


### Прогоны и кадры

- **Ядро платформы:** `chairman` (51414341067, 51427933690, 51439215151), `reports` (51414358801), `robot` (51418766766), `chatcoop`, `cardcoop`, `cashier` (51430300315), `expenses` (51430300315, 51430319309, 51442869295, 51447047181), `soviet` (51430309211, 51447055093), `participant` (51436681774) — зелёные, кадры и тексты обновлены. В кадре повестки председателя отражён новый диалог, у реестров расходов/платежей исправлены ширины колонок.
- **`edubridge`** (51430339379) — 27/27 зелёных, 78 PNG закоммичены.
- **`marketplace`** (51430437187) — 65/65 зелёных, 203 PNG закоммичены, включая `supplier-connect`, `stock-*`, `warehouse*`, `initiators-property`, `issuance-points-panel`; **`marketplace-keu`** (51430450104) — 5/5 зелёных.
- **`blagorost` pre:** `adaptation-chairman`, `adaptation`, `clearance`, `project-create`, `artifacts`, `tasks`, `commits`, `commits-master`, `investments` переписаны под новый стол-iframe и новый учёт времени app-capital; финальный полный зелёный прогон 51512607467 — 12/12 (39 кадров, все установлены и сверены с текстами).
- **`blagorost-voting`** (51464198606, перепроверен 51490363732) — 3/3 зелёных (`voting`, `result-submit`, `results`), кадры установлены.
- **`ku`** (51483192803) — 9/9 зелёных: все 9 сценариев, включая `trusted-request`/`trusted-approve`, кадры обновлены после фиксов PR `app-ku#4`.

### Поломки harness/seed, исправленные в ветке

- `blagorost` посажен на две чистые CI-сюиты, `perScenarioPrepare: true`, `frame-page.mjs` для iframe app-capital (`page.host`/`page.frame()`).
- `seed-capital` переживает ротацию ключей при входе по паролю: `withFixtureKeys`/`publicKeyOf` в `signed-document.ts`, обёртки фаз 07b/08/13 (после подписи ключ возвращается).
- `09-tasks`: новый учёт времени app-capital — ручные `capitalAddWorklog` (выполненные задачи → «Доступно», в работе → «В работе»; задача без оценки тоже получает 3 ч); сценариям `tasks`/`commits` добавлена фаза `08-investments`, чтобы компонент был Active и часы по DONE-задачам становились доступны к коммиту.
- Сценарии Благороста переписаны под новый UI: мастера адаптации и `CapitalRegistrationPage`, диалог отклика на приглашение, `CreateProjectDialog`/`CreateComponentDialog`, полная страница артефакта и редакторы Mermaid/BPMN/Draw.io, вкладка «На проверке» и подтверждение «Одобрить коммит?», кнопка «Внести деньгами» в «Моих взносах».
- `app-ku` (PR #4): доверенность председателя участка подписывается в фазе 04 с временным возвратом ключа фикстуры; сценарии доверенных ждут статус заявки в списке участка, а не тост; клики в шапке/подтверждение подписи/поиск видимого текста починены ранее.

### Дефекты UI/продукта, зафиксированные в отчёте (не маскировались тестами)

1. **app-capital, карточки-сводки `WalletCard`:** на узких карточках заголовок и значение перекрывают друг друга — «В ожидании»/«4 ч» в «Трекере» (commits/01-tracker, tasks/05-tracker-tickets), «Себестоимость»/«12 000,00 ₽» на вкладке «На проверке» (commits-master/03-master-commits), «Стоимость Генерации» и др. в «Результатах».
2. **app-capital, таблица результатов:** `ContributorResultsListWidget` при фиксированных ширинах колонок (748+ px) ломает заголовки («УЧАСТНИКДАТА») и сжимает колонку «Участник» до ~48 px (results/01-overview).
3. **app-capital, инвестиции:** в новом интерфейсе не смонтированы `OpenCloseToggle` («Принимает инвестиции»), кнопки «Инвестировать» в карточках проекта/компонента и на профиле, `CreateProgramInvest` на профиле. Работает только «Мои взносы» → «Внести деньгами» (взнос в программу «Благорост»); факт прямого взноса в компонент виден на вкладке «План» (15 000 ₽). В документации это отражено честно, в отчёте — как регрессия/недоделка рефакторинга app-capital.
4. **app-capital, Draw.io:** внешний `embed.diagrams.net` в CI не инициализируется; через 45 с `safetyRevealTimer` показывает пустой iframe. В кадре `artifacts/05-drawio-editor` — страница артефакта с индикатором загрузки; в тексте добавлено предупреждение о необходимости доступа к `embed.diagrams.net`.
5. **app-ku, уведомления:** тосты «Заявка подана»/«Доверенное лицо принято» не попадают в рамку/не видны сценарию; ожидания переведены на состояние строки заявки («На рассмотрении»/«Рассмотрена») — сам функционал работает.

### Открытые хвосты

- После merge PR `C9S/app-ku#4` вернуть `scripts/blackbox/core-apps.list` и `ui-apps.list` на `dev`.
- После merge PR `C9S/app-capital#21` (ветка `fix/c28-124-blagorost-offer-registry-id`, `91e468b`) вернуть `app-capital` в `scripts/blackbox/core-apps.list` на `dev`.
- Вне текущего охвата остались `app-greetings` и `app-dadata` (нет страниц/сценариев) — отдельные задачи. Старые `auth/signin` и `registration/*` закрыты auth-итерацией (ниже).
- `docs/c28-124-screenshots-ci` → PR в Gitea `dev` с текстовым отчётом (после финального зелёного `blagorost` pre и auth-итерации).

## Журнал хода работ (продолжение)

- 2026-12-23 — починены и сняты сюиты `chairman`, `reports`, `robot`, `chatcoop`, `cardcoop`, `cashier`, `expenses`, `soviet`, `participant`, `edubridge`, `marketplace`, `marketplace-keu`; исправлены ширины таблиц расходов и платежей.
- 2026-12-24 — `blagorost`: переписаны сценарии под новый стол-iframe и новый учёт времени app-capital; seed переживает смену ключей; `voting`/`result-submit`/`results` зелёные (51464198606); установлены кадры `voting/*`, `results/pre-submit`, `adaptation*`, `clearance`, `project-create`, `artifacts`, `tasks`, `commits`, `commits-master`, `investments` (последний — после фикса видимой кнопки «Внести деньгами»).
- 2026-12-24 — `ku`: PR `C9S/app-ku#4` (ветка `fix/c28-124-ku-actions`), фаза 04 подписывает доверенность председателя участка с возвратом ключа фикстуры; полный прогон `ku` 51483192803 — 9/9 зелёных, кадры установлены.
- 2026-12-24 — полный прогон `blagorost` pre (51488174406): 11/12, красный только `blagorost/investments` (кнопка шапки в host); исправлено в `6eeccf81e`, целевой зелёный прогон `investments` 51508745674 (1/1, кадры 01–04 установлены). `blagorost-voting` 51490363732 — 3/3 зелёных, кадры установлены. Финальный полный `blagorost` pre 51512607467 (коммит `d68cc0d24`) — 12/12 зелёных, 39 кадров установлены; неиспользуемых кадров и битых ссылок в `new/blagorost` нет. План синхронизируется с Blago C28-124.
- 2026-12-24 — открыт PR #388 (https://git.coopenomics.world/C9S/mono/pulls/388) `docs/c28-124-screenshots-ci` → `dev` mergeable; отдельный PR `C9S/app-ku#4` mergeable; тело Blago C28-124 синхронизировано.

## 6. Auth-итерация: вход, вступление в пайщики, восстановление доступа (24.12.2026)

- [x] Сюита `auth` в `ui-docs.yaml`/`stack.sh`: `auth/signin` (переписан), `auth/signup` (новый), `auth/recover` (новый); раннер `run-auth-all.mjs`, чтение писем `lib/mailpit.mjs`.
- [x] `auth/signin` + `auth/recover` — зелёные прогоны 51530110918; кадры установлены в `assets/new/auth/signin/{01-form,02-filled,03-set-password,04-wallet}.png` и `assets/new/auth/recover/{01-request…05-confirm-filled}.png`; старый `auth/signin/03-wallet.png` удалён.
- [x] Переписаны страницы `new/auth/signin.md` и новая `new/auth/recover.md` под текущий CoopID-flow: «Пароль или ключ доступа», шаг «Придумайте пароль», восстановление одноразовой ссылкой из письма (5 минут) на экран «Новый пароль», старый пароль и ключ сгорают.
- [x] Переписаны `new/registration/{index,join,accept}.md` под текущий мастер вступления (7/8 шагов). В `registration/join.md` демонстрируется «Программа Благорост» без индивидуальной анкеты; отмечено, что набор программ и дополнительных анкет зависит от установленных приложений (например, «Генерация» просит сопроводительное письмо и резюме), а частные анкеты описываются в документации приложения.
- [x] `nav/platform.yml`: в «Пайщику» один раздел вступления — «Вступить в пайщики» (`registration/join.md`); страница-дубль `registration/index.md` удалена, её вводная и схема перенесены в `join.md`, ссылки с `accounts/index.md` и `participant/index.md` переведены на `join.md`. «Принять пайщика» перенесён в «Стол совета» (`registration/accept.md`) и дополнен как сценарий совета/председателя (`candidates` перенесены из удалённой страницы). «Вход в систему» и «Восстановление доступа» остаются отдельными пунктами «Пайщику». Первым пунктом «Пайщику» — обзор `new/participant/index.md`, чтобы `navigation.indexes`/`section-index` не съедали название первого пункта.
- [x] Найден и исправлен дефект продукта `app-capital`: в `package.json` → `coopenomics.coreRegistries.agreements[blagorost_offer].registry_id` было `999` (снятый шаблон), из-за чего `generateRegistrationDocuments` падал `GENERATOR_DOCUMENT_TYPE_UNKNOWN: Документа с номером 999 в реестре нет — собрать его нельзя`. Открыт PR `C9S/app-capital#21` (ветка `fix/c28-124-blagorost-offer-registry-id`, коммит `91e468b`: 999 → 1000); в `scripts/blackbox/core-apps.list` временно указана эта ветка до merge.
- [x] `auth/signup` — зелёный прогон **51546928029** (после фикса манифеста app-capital), 11 кадров `01-email-empty…11-pay-initial` установлены в `assets/new/registration/join/`; старые неиспользуемые `assets/new/register_*.png` и `accept_reg_*.png` (20 файлов) удалены, битых ссылок в auth/registration-страницах нет.
- [x] Предпросмотр `https://coopenomics.github.io/` пересобран из `docs/c28-124-screenshots-ci@6f6160137` (preview run 51555703991): в «Пайщику» видны «Вступить в пайщики», «Вход в систему», «Восстановление доступа», дубля «Вступление в кооператив» нет; «Принять пайщика» — в «Стол совета». Страницы `/platform/auth/signin/`, `/platform/auth/recover/`, `/platform/registration/join/`, `/platform/registration/accept/`, `/platform/participant/` и новые PNG отдают 200.
- [x] Из пользовательской прозы `new/auth/recover.md` и `new/registration/join.md` убраны технические маршруты (`/:coopname/auth/recover`, `/:coopname/auth/signup`, шаблон ссылки с токеном) — пользователь находит кнопки в интерфейсе; технические разделы «Разработчикам» оставлены для отдельной работы над документацией разработчиков.
- [x] Скилл `docs-sync` дополнен признаком `GENERATOR_DOCUMENT_TYPE_UNKNOWN` (проверять `registry_id` в манифесте приложения, а не сценарий) и примером `app-capital#21`.

### Третья волна: `app-capital#21` и фикс сценария

- `auth/signup` падал на пустом `.statement`: в логе `coopback` — `Генерация документа: blagorost_offer (registry_id=999)`, ответ `generateRegistrationDocuments` 400 `Документа с номером 999 в реестре нет`. В `@coopenomics/docs-templates@1.6.21` `Registry.BlagorostOffer.registry_id = 1000`; в манифесте `app-capital` после выноса из ядра осталось `999`.
- Исправлен манифест `app-capital` (PR #21), ветка подключена в `core-apps.list`; прогон 51546928029 прошёл весь мастер до экрана «Вступительный взнос». Кадры 08–11 проверены глазами: заявление сформировано, подпись нанесена, счёт 400.00 RUB с QR и кнопками «Скачать QR»/«Показать реквизиты».
- Проза `auth/signin.md` и `auth/recover.md` сверена с кадрами (ссылки формы «Потеряли ключ?»/«Нет аккаунта?», заголовок «Куда прислать ссылку», экран «Новый пароль», меню стола пайщика и кнопка «Выйти из кабинета»). `registration/join.md` сверен с кадрами, добавлен раздел «Решение совета» с экранами ожидания/отказа.
- Текстовые файлы для вычитки владельцем: `new/auth/signin.md`, `new/auth/recover.md`, `new/registration/{join,accept}.md` (`registration/index.md` удалена), `new/participant/index.md`, `new/accounts/index.md`, `nav/platform.yml` (ранее в ветке также менялись тексты `new/blagorost/*`, `new/expenses/*`, `new/buh/funds.md`, `new/chairman/cooperative-params.md`, `new/participant/*`).
