# mono — Desktop дизайн-канон, переменные клиента и стандарты процессов

## ⚠️ ДИЗАЙН-КАНОН desktop — ОБЯЗАТЕЛЕН К ИСПОЛЬЗОВАНИЮ

**ПРИ ЛЮБОЙ ВЁРСТКЕ В `components/desktop/` НЕ ВЫДУМЫВАТЬ СТИЛИ.** Всегда сначала свериться с каноном. Не строй гипотез о цветах/радиусах/типографике/паттернах из памяти — иди и читай.

**Полная спецификация канона — в навыке `/mono-canon`** (правила обёрток, цвета/токены, иконки, структура страницы, stop-signals), а также в `components/desktop/PRODUCT.md` и `components/desktop/DESIGN.md`. Автоматический храповик — `node scripts/check-ui-canon.mjs` (входит в `pnpm check`). Здесь — короткая выжимка; при расхождении побеждает навык `mono-canon`.

**Источник истины — в самом репозитории** (НЕ внешние HTML/прототипы):

| Что | Путь |
|---|---|
| Токены палитры/типографики/spacing/radii (`--p-*`) | `components/ui-kit/src/css/tokens.css` |
| Прототип-классы компонентов + typography-утилиты `.t-*` | `components/ui-kit/src/css/components.css` |
| Оверрайды Quasar под канон | `components/ui-kit/src/css/quasar-canon.css` |
| Минимальная SCSS-палитра Quasar (`$primary`/`$dark`) | `components/desktop/src/css/quasar.variables.scss` |
| Базовые обёртки | `components/ui-kit/src/base/` (`@coopenomics/ui-kit`) |
| Доменные блоки / layout | `components/desktop/src/shared/ui/{domain,layout}/` |
| Контекст продукта и дизайн-системы | `components/desktop/PRODUCT.md`, `components/desktop/DESIGN.md` |
| **Живой эталон** (`/_dev/ui` в dev-сборке) | `components/desktop/src/pages/_dev/ui/index.vue` |

**При сомнении — открыть `tokens.css` и `_dev/ui/index.vue`, смотреть как сделано там.** Внешний `shared/MONO Design System.html` и `auth-prototype/` каноном НЕ являются — это устаревшие прототипы.

**Запреты:**
- Экран собирается из готовых компонентов: `shared/ui/base` (вместо сырых `q-input`/`q-btn`/`q-card`/`q-table`/`q-chip`/`q-dialog`/`q-select`), `shared/ui/domain` (WalletCard, DataRow, DocumentRow, IdentityPanel…), `shared/ui/layout` (PageHead, PageTabs, AppHeader/AppDrawer). Голый Quasar — только где обёртки нет (`q-icon`, `q-toggle`, `q-list`, `q-menu`, `q-tooltip`, `q-tabs`, `q-separator`, `q-spinner`, `q-inner-loading`…). Props обёрток не угадывать — читать `*.types.ts` рядом.
- Цвет — только токены `var(--p-*)` (поверхности `--p-surface*`, текст `--p-ink*`, линии `--p-line*`, акцент `--p-primary`, статусы `--p-pos/neg/warn/info`) либо utility-классы/color-props. Никаких сырых hex/rgb. Темы light/dark переключаются через `[data-theme]` на `<html>` — токены следуют сами.
- Spacing/радиусы/типографика — токены `--p-1..--p-10` (4px…72px), `--p-r-sm/md/lg/xl`, `--p-fs-*`/`--p-lh-*` либо классы `.t-*`. Без хардкод-px.
- Иконки — `q-icon(name='…')` именами Material Icons. **FontAwesome (`fa-*`) запрещён** — заменять на Material-эквивалент попутно.
- Запрещённые/удаляемые токены: `--mp-*` (старый `marketplace-tokens.scss`), `--tr-*`, `--ds-*`. Легитимны только `--p-*`, `--q-*` (Quasar автоген), `--prog-*`.
- Никаких локальных переопределений `.q-btn`/`.q-card`/`.q-notification` в feature-файлах — Quasar-overrides централизованы в `quasar-canon.css`.
- **Цветная полоса на карточке запрещена** (решение владельца 03.09.2026): ни accent-стрип сверху (`::before` с `--p-primary`), ни цветной рельс слева у баннеров и карточек. Плоские карточки — волосяная рамка `--p-line` и никакой тени; тень только у overlay (диалог, меню, drawer). Цвет смысла несёт мягкая заливка (`--p-*-soft`) и цвет значка, а не полоса.
- **Карточки показателей раздела (денежные и не-денежные счётчики) — ТОЛЬКО `WalletCard` в `.wallet-grid`** (эталон — Стол заказов: `BranchSummaryTab.vue`, `TurnoverTop.vue`; отчёты: `NdflPage.vue`, `FundsPage.vue`). Для не-денежных счётчиков (аккаунты, записи, количество) передаётся `program="wallet"` и `symbol=""`. Самописные сетки/полосы чисел внутри `BaseCard` и голые строки на фоне `--p-canvas` запрещены (кейс 28.12.2026, 35E-1).
- **Верхняя информационная подсказка страницы — ТОЛЬКО закрываемый `PageHint`** (`storage-key="..."`) из `@coopenomics/ui-kit`; ошибки и предупреждения — `BaseBanner`, никогда ручной `.banner.banner--*`.

**Кейс 2026-05-28:** при сомнении в каноне пошёл искать его во внешнем HTML/auth-prototype вместо репозитория — перевёрстал не туда, переделывал. SoT — репо (`components/ui-kit/src/css/tokens.css` + `_dev/ui` + `DESIGN.md`) и навык `/mono-canon`, не внешние файлы.

## Переменная клиента desktop живёт в ЧЕТЫРЁХ файлах — правим все сразу

Фронт не читает `.env` напрямую: он берёт `window.__APP_CONFIG__`, а его собирают
**четыре независимых списка ключей**. Пропустил один — переменная стоит в
контейнере, а до браузера не доезжает, и фича молча выключена.

| Файл | Когда работает |
|---|---|
| `components/desktop/src/shared/config/createEnvObject.ts` | сборка клиента (`process.env` инлайнится) |
| `components/desktop/src-ssr/middlewares/injectEnv.ts` | SSR: инъекция `<script>` в `<head>` |
| `components/desktop/src-ssr/middlewares/generateConfig.ts` | SSR: отдача `/config.js` |
| `components/docs-harness/lib/desktop-config.mjs` (`KEYS`) | **SPA-dev на стендах mono-ai-N** — пишет `desktop/public/config.js` |

Плюс сами значения — в `components/desktop/.env` (и в примере `.env-example`,
см. правило про примеры ниже).

Четвёртый список легко забыть: он не в desktop, а в harness, и именно он
действует на dev-стендах — там `quasar dev --mode spa`, SSR-middleware не
работают, а `public/` Vite отдаёт статикой раньше fallback'а. Пустые значения
генератор пропускает: `КЛЮЧ=` из примера иначе перекрыл бы пустой строкой
дефолт, вшитый в пакет.

**Кейс 2026-08-22/23 (CoopID).** `COOPID_ISSUER`/`COOPID_CLIENT_ID` дописали в
три места из четырёх. На форме входа висело «Вход по паролю станет доступен
после подключения авторизации кооператива» — при том что переменные стояли и в
`.env`, и внутри контейнера. Рестарт desktop не помогал и помочь не мог:
`/config.js` перехватывался статикой из harness. Проверка одной командой:

```bash
curl -s "http://127.0.0.1:<DESKTOP_PORT>/config.js?t=$(date +%s)" | grep -i <КЛЮЧ>
```

Пусто — переменная не доехала, и дело не в контейнере, а в списке ключей.

**Тот же принцип шире: конфигурационные файлы ведутся комплектом.** Добавил
переменную — прошёл по всему комплекту сразу, а не по тому файлу, где сегодня
болит: `.env` стендов, корневой `.env.example`, `components/controller/.env-example`,
`components/desktop/.env-example`, `docker-compose.yaml` (проброс в сервис) и
четыре списка выше. Полкомплекта = переменная, которая есть у меня и отсутствует
у всех остальных после деплоя.

## Frontend desktop — English имена

В `components/desktop/` и любом Vue/TS frontend коде **все имена идентификаторов — английские**:
- Имена Vue-компонентов: `BaseInput`, `BaseDialog`, `WalletCard`, `IdentityPanel`.
- Имена файлов и директорий: `shared/ui/BaseInput/BaseInput.vue`.
- CSS-классы: `.base-card`, `.wallet-card__icon`, `.id-panel__hero`.
- SCSS-переменные: `$primary`, `$prog-blagorost`, `$separator-color`.
- TS-типы, интерфейсы, переменные, функции: `interface WalletCardProps`, `function useWalletData()`.

**Why:** Unicode-имена ломают тулчейн (Vite/Webpack резолверы и aliases часто на ASCII-only regex; TypeScript symbol-resolution на не-ASCII нестабильно; ESLint `vue/component-name-in-template-casing` ждёт PascalCase ASCII; импорты `import БазоваяКнопка from '@/shared/ui/БазоваяКнопка'` невыносимы при review).

**Заголовки в .vue, label-ы кнопок, тексты в UI — по-русски** (это user-facing strings). Не путать с правилом «онтологические class_id по-русски» — то про EMP/ТЭМ и blago-документы, не про frontend.

**Кейс 2026-05-18:** при подготовке UX-спецификации для components/desktop ошибочно применил правило русских имён к Vue-компонентам (`БазоваяКнопка`, `БазовоеПолеВвода`); пользователь поправил.

## Стандарты процессов (.standard.yaml) — бизнес-языком

**Писать и править стандарты — только по скиллу `/coop-standards`** (схема, правила графа и связей между процессами, проверка перед сдачей). Короткая памятка — `components/contracts/AGENTS.md`.

`components/contracts/cpp/**/*.standard.yaml` — документация для методолога/бухгалтера, не для разработчиков контракта. В `purpose`, `description`, `note`, `human` запрещены технические термины:

- никаких «callback», «soviet::exec», «soviet::createagenda», «AUTHORIZE_CALLBACK_SIGNATURE», «type-string», «registry N», «proposed расширение enum'а»;
- никаких «backend formирует», «controller вызывает», «contract отдаёт» — пишем кто что делает на уровне бизнеса (председатель / совет / заказчик / поставщик);
- технические `marketplace::propwroff`-имена в полях `action`/`name`/`triggered_by` оставляем как identifier'ы, но всё человеко-читаемое в `human`/`purpose`/`description` — на бизнес-словаре;
- бухгалтерские проводки `Дт 91 / Кт 10` — допустимы (бухгалтер их понимает);
- если процесс встроен в более общий — ссылаемся на стандарт по имени-человеку («типовой процесс решения совета»), не на техническую реализацию повестки.

Эталоны: `p.mkt.return.standard.yaml`, `p.cap.rid.standard.yaml`, `reg.coop.standard.yaml`. Антипример — `p.mkt.wroff.standard.yaml` в PR #399 review 2026-05-18 (был забит callback-описаниями и «type=mktwroff»).
