# AGENTS.md — mono (coopenomics/mono)

Краткие обязательные правила монорепозитория. Подробные справочники вынесены в `docs/agent-ref/` — читай соответствующий файл перед правкой области:
- [Тесты, SDK login и гейты цепи](docs/agent-ref/tests-and-gates.md) — обязательные тесты на фичи, `useLiveReload`, запрет `pnpm test`/`tsc` локально.
- [Расширения, Backend и GraphQL каноны](docs/agent-ref/backend-and-graphql.md) — `innercoop`, `extension-kit`, NestJS controller, GraphQL схемы.
- [Desktop канон, клиентские переменные и стандарты](docs/agent-ref/desktop-and-standards.md) — дизайн-система `@coopenomics/ui-kit` (см. также скилл `mono-desktop-canon`), 4 файла клиентской env-переменной, English имена, `.standard.yaml`.
- [Фабрика документов, реестр, кошельки, совет, Vault](docs/agent-ref/docs-and-registry.md) — `C9S/docs-factory`, выкатка реестра релизом, политика выхода кошельков, единый реестр решений робота, `SERVER_SECRET`, канон единицы отпуска Стола Заказов.

## Стек монорепы

| Слой | Где | Технология |
|------|-----|------------|
| Backend (coopback) | `components/controller/` | NestJS 10, TypeScript, Kysely (PostgreSQL), GraphQL, EventEmitter2 |
| Frontend (UI пайщика) | **`components/desktop/`** | **Vue 3 + Quasar** в SSR-режиме (`quasar dev --mode ssr`) |
| Контракты | `components/contracts/` | EOSIO/CDT, C++ |
| SDK для frontend | `components/sdk/` | TypeScript, авто-генерится из controller GraphQL schema |
| Parser blockchain | `parser2` (пакет `@coopenomics/parser2`, конфиг `parser2.config.yaml`) | TypeScript |
| Boot/orchestration | `components/boot/` | TypeScript |

**Frontend (`components/desktop/`) — FSD структура:** `src/{app,pages,processes,widgets,features,entities,shared,stores,desktops,boot}/`.

Когда план говорит «UI компонент» / «frontend integration» — путь `components/desktop/src/{features|widgets|pages|processes}/<name>/`, расширение `.vue` (composition API + `<script setup lang="ts">`), стили Quasar (QChip/QBtn/QCard/QDialog…), GraphQL через Apollo Client + сгенерированные типы из `components/sdk/`. Dev — `pnpm --filter @coopenomics/desktop run dev` или `devnet` (без SSR).

**НЕ путать:** НЕТ `components/app-cooperative/` — не предлагать. Все frontend-сессии работают в той же монорепе, что и backend. В стеке **никакого React нигде нет**.

## Worktree-политика

**Для mono-ai-4 (базовая ветка `marketplace2`, Стол заказов):** **worktree приветствуется** — изоляция работ + параллельные ветки. Если worktree пуст от `node_modules` и `.env` (pnpm их не дублирует):

```bash
WT=/home/admin/mono-ai-4/.claude/worktrees/<name>
ln -s /home/admin/mono-ai-4/node_modules $WT/node_modules
ln -s /home/admin/mono-ai-4/components/controller/node_modules $WT/components/controller/node_modules
ln -s /home/admin/mono-ai-4/components/controller/.env $WT/components/controller/.env
```

Аналогично для других пакетов, чьи тесты будут запускаться (`components/desktop/node_modules`, `components/sdk/node_modules`). `jest` из bin: `cd $WT/components/controller && ./node_modules/.bin/jest -i <test>` — корректно резолвит ts-jest и подхватывает `.env`.

**Подвох cooptypes:** когда `controller/node_modules` — симлинк на main, пакет внутри `node_modules/cooptypes -> ../../cooptypes` раскрывается **относительно main checkout**. `import { MarketContract } from 'cooptypes'` тянет d.ts из main, не из worktree. Если worktree обновлён, а main позади — TSC падает на отсутствующих типах. **Фикс:** перед TSC в worktree controller'а — `git pull` в main checkout до того же коммита (или хотя бы где cooptypes/src синхронен) + `pnpm build` в `main/components/cooptypes/`.

## PR-flow

**Базовая ветка mono-ai-1 — `dev`.** Прямые коммиты в `dev` для мелких фиксов разрешены и не требуют feature-ветки/PR (отменено 2026-05-22 пользователем). Для крупных задач — feature-ветка (`feat/...` или `fix/...`) от dev и PR в dev; merge делает пользователь на GitHub. Push в `main` / `mvp` — по-прежнему только через PR.

**Релиз/деплой — FF-промоушн `dev → testnet → main`** (см. `scripts/RELEASE.md`). Номер — semver платформы v3, один на выпуск: его всегда получают образы и компоненты платформы, а библиотеки для приложений (SDK, ui-kit, innercoop…) — только если их код изменился с прошлого выпуска (README и тесты не в счёт; `app-kit sdk` ставит каждому пакету его последнюю версию не старше выпуска, 487-69). Каждый выпуск — новая последняя цифра (3.2.0 → 3.2.1 → 3.2.2), сколько бы в нём ни было `feat`; среднюю (`pnpm run cut minor`) и первую (`pnpm run cut major`) — только слово владельца (08.12.2026). Версию бампает `lerna` ОДИН раз на dev (`scripts/cut-release.sh`), тот же коммит едет вверх по fast-forward (`scripts/promote.sh testnet|main`). `testnet`/`main` не несут своих коммитов — только FF-указатели, поэтому merge-конфликтов нет. **В `testnet`/`main` прямых коммитов и повторных бампов версии быть не должно** — это ломает FF. Деплой триггерит push в testnet/main с изменением `lerna.json`; окружение определяет ветка (main → prod). Старые `publish-alpha.sh`/`publish-prod.sh` (merge `-X theirs` + per-branch бамп + back-merge) удалены — они и плодили 20-package.json конфликты.

**Не stash'ить `-u` при unstaged WIP пользователя.** Это создаёт окно для потери при drop/конфликте. Если нужно временно убрать unstaged — `git stash push -- <конкретные-paths>` либо коммит-в-feature, и только свои файлы. Кейс 2026-05-18: после `git stash -u`+`drop` при конфликте потерял WIP пользователя (infra.ts/config.ts/quasar.config.cjs и др.).

### Story-by-story для проекта «Стол заказов» (mono-ai-4 на marketplace2)

Каждая story из MVP-эпиков «Стол заказов» (`coopenomics/mono`, базовая ветка `marketplace2`, чекаут `~/mono-ai-4`, BMad-spec'и `_blago/.../components/3-minimalnyy-produkt/_bmad-output/`) идёт через PR.

Workflow:
1. Worktree от `marketplace2` на feature-ветке `feat/<E>-<S>-<slug>`.
2. Edits + unit-тесты; tsc + jest должны быть зелёные.
3. Commit + push feature-ветку.
4. `gh pr create --base marketplace2 --head feat/<E>-<S>-<slug>`.
5. Merge **пользователем на GitHub** (не вызывать `gh pr merge` без явной просьбы).
6. После merge — fetch + checkout marketplace2 в основной чекаут, удалить feature-ветку + worktree, запустить e2e / blockchain тесты против обновлённого marketplace2.

### Umbrella-PR на эпик vs цепочка PR

При работе story-by-story в одной feature-area **не плодить отдельные PR на каждую story с одинаковой целевой веткой**. Каждый последующий PR показывает кумулятивный diff (всё, что в head минус то, что уже мёрджнуто в base). Если предыдущие PR ещё не смерджены — в diff вылазят дубликаты файлов всех предыдущих stories.

**Default — umbrella-PR на эпик** (для крупных эпиков с >3 stories): одна `feat/<E>-epic` ветка + один PR; каждая story — отдельный коммит. Worktree последовательно, push после каждой story, PR обновляется. Так закрыт Эпик 1 Стола заказов (umbrella #380).

**Альтернатива — stacked-PRs с `base:<prev-feat>`:** каждый PR таргетится на предыдущую feature-ветку. После merge нижнего GitHub автоматически перетарджетит верхние. Требует дисциплины и тулинга.

**Анти-паттерн:** worktree от `feat/1-2-...`, потом от `feat/1-3-...`, и каждый PR в `marketplace2`. Цепочка branches правильная (изоляция), но цепочка PR — нет. Кейс Эпика 1 Стола заказов 2026-05-14: 11 PR `#370-#380` подряд от `marketplace2`, каждый +N stories назад. Пользователь дошёл до review #372 и обнаружил дубли. Закрыл #372-#379, оставил только #380.

## Контракты — деньги считает контракт (ОБЯЗАТЕЛЬНО)

Правила заданы владельцем 08.10.2026 после того, как расчёты ЦПП «Образование»
оказались на сервере, а контракт проверял только верхнюю границу суммы. Образец
правильного — `components/contracts/cpp/edubridge` и
`lib/core/edubridge/economy.hpp`.

1. **Денежная математика — только в контракте.** Суммы взносов, возвратов,
   удержаний, резервов и выплат считает действие контракта по условиям из
   своих таблиц (ставки, сроки, число занятий, проценты). Контроллер сумму не
   считает и аргументом не передаёт: он задаёт условия отдельным действием,
   вызывает действие процесса и читает результат из таблиц цепи. Максимум для
   бэкенда — «дёрнуть метод, чтобы контракт пересчитал». Иначе контракт
   бесполезен.
2. **Сумма-аргумент допустима в двух случаях:** её называет человек (расход,
   конвертация, возврат паевого взноса) либо это ожидаемое значение из
   подписанного документа — контракт считает сам и отклоняет расхождение.
3. **Действие не перебирает таблицу.** Никаких циклов по всем подпискам,
   участникам, строкам. Одно действие обрабатывает одну запись; порядок и
   перебор ведёт бэкенд, расчёт по каждой записи — контракт. Полноту обхода
   контракт обеспечивает учётом в самой записи (остаток, счётчик, номер
   последней обработанной), а не циклом.
4. **Отказ контракта — с кодом:** `eosio::check(условие, "КОНТРАКТ_ПРИЧИНА: текст")`,
   например `"EDUBRIDGE_FEE_MISMATCH: Сумма взноса в заявлении расходится…"`.
   Код разбирает `extension-kit/src/errors/chain-error.ts` (`chainErrorCode`,
   `chainRefusalOf`), клиент получает типизированную ошибку. Сравнивать отказы
   — по коду, не по тексту. Новая проверка без кода не принимается.
5. **Правило процесса, которое держит контракт, приложение проверяет заранее**
   и показывает в интерфейсе до обращения в цепь (заблокированное поле,
   напоминание, понятный отказ). Пользователь не должен узнавать о правиле из
   ответа цепи.
6. **Показ суммы до транзакции** (котировка, предварительный возврат) — одной
   функцией на сервере с пометкой, что это показ; деление и округление — как в
   контракте. Источник истины — контракт.

Перед сдачей денежного процесса: `grep` по сервисам расширения на вызовы цепи с
вычисленным `amount`/`refund`; `grep "eosio::check(" -A2 … | grep -v "<КОНТРАКТ>_"`
по контракту — проверок без кода быть не должно.

## Сборка контрактов на ARM-машине

Скрипты `components/contracts/build-all.sh` и `build.sh` хардкодят образ
`dicoop/blockchain:latest`, который опубликован **только под `linux/amd64`** —
на ARM (Raspberry Pi 5, Apple Silicon без qemu-binfmt и пр.) `docker run` падает
с `exec /bin/bash: exec format error` сразу после старта контейнера.

**Для ARM использовать multi-arch образ `dicoop/blockchain_v5.1.1:dev`** —
у него тег `dev` указывает на manifest list с нативными `dev-arm64` и
`dev-amd64` под капотом. Запуск:

```bash
cd components/contracts
rm -rf build && mkdir build
docker run --rm --name cdt \
  --volume "$(pwd)/:/project" \
  -w /project/build \
  dicoop/blockchain_v5.1.1:dev \
  /bin/bash -c "cmake -DBUILD_TARGET='marketplace' -DTEST_TARGET= -DVERBOSE=ON -DBUILD_TESTS=OFF -DIS_TESTNET=OFF .. && make -j2"
```

Замена образа в build-скриптах на ARM — отдельный фикс (этот файл документирует
рабочий обход, пока скрипты не перевели на multi-arch манифест глобально).

## Схема базы контроллера — только миграциями (C28-79)

Запросы к базе идут через Kysely, сущностей TypeORM в коде нет (C28-81). Добавил или поменял колонку — `pnpm -F @coopenomics/controller schema:generate <имя> [расширение]` создаёт заготовку миграции, SQL вписывается руками, затем `schema:check` и `schema:types`; поле записи и настройки шлюза таблицы правятся вместе с миграцией. Без миграции колонки не будет ни на одном узле, и CI-шаг «Схема базы — только миграциями» упадёт. Подробно — `components/controller/migrations/README.md`.

## DRY — любое 2-кратное повторение выносится в общее (ОБЯЗАТЕЛЬНО)

Любой кусок кода (валидация, маппинг, guard, построение payload, helper-логика), повторённый **второй раз**, обязан быть вынесен в общее: `shared/`-helper / util / базовый класс (controller) или соответствующий FSD-слой `shared/` (desktop). Это **обязательное правило**, не рекомендация — не «то тут то там стряпать одно и то же».

**Триггер:** заметил второе вхождение → сразу выноси, не копируй. Применяется и в controller, и в desktop. (Зафиксировано пользователем в ревью PR #17 «Стол заказов».)
