# mono (coopenomics/mono) — рабочие заметки

Этот файл — общая память агента для пяти чекаутов: `~/mono-ai-1`..`~/mono-ai-5`. Реальный файл лежит в `mono-ai-1/CLAUDE.md`, остальные четыре — симлинки сюда; правки коммитим из mono-ai-1 в ветку `dev`.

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

## Локальные тесты

**Не запускать полный jest локально** ни в mono-ai-1, ни в mono-ai-4: живой dev-стек в docker (`nodeos`, `controller dev` nodemon, `parser dev`, `n8n`) вешает CPU/RAM и блокирует chain. Полный suite — задача CI после push'а PR.

В mono-ai-4 **запрещён параллельный режим jest** (worker-pool по умолчанию) — это вешает сервер. Если нужен unit-тест — точечный с `--runInBand`:

```bash
pnpm jest tests/unit/marketplace/marketplace-onboarding-service.test.ts --runInBand
```

`pnpm generate-schema` / `pnpm generate-client` — **МОЖНО и НУЖНО запускать когда требуется** (разрешено пользователем явно). Любое изменение GraphQL-сигнатуры резолвера или типов контрактов обязано сопровождаться полным циклом регенерации (generate-schema → generate-client → sdk build, при правках cooptypes — ещё и cooptypes build), чтобы desktop получил актуальные типы. Не оставлять заглушку «до regen».

Перед коммитом достаточно `tsc --noEmit` (быстрый, не блокирует).

## ТЕСТЫ НА НОВЫЕ ФИЧИ — ОБЯЗАТЕЛЬНЫ

**Любую значимую фичу покрываю тестами до пуша. Сам, без напоминаний.**
Значимый код: `controller/src/{extensions,domain}`, `desktop/extensions`, `contracts/cpp`.

Алгоритм — скилл `/feature-tests`:

1. **Найти код фичи**, завести `test-registry/<домен>.<фича>.yaml`, вписать в `sources` маски, реально покрывающие её файлы (по ним гейт связывает изменения с фичей).
2. **Перечислить ветви механически**, а не по наитию: права (не пайщик / не председатель / чужой кооператив), статусы (операция в неподходящем статусе, повтор терминального перехода), повторы и гонки (двойной клик, две подписи, повторный вебхук), границы данных (пусто, ноль, отрицательное, превышение), отказы инфраструктуры (цепь не отвечает, токен истёк, ABI устарел). Каждая ветвь — случай `kind: side` или `break`.
3. **Спорное поведение не додумывать.** Если из кода не видно, как *должно* быть, и в стандарте не описано — `decision_needed: true` и вынести человеку списком. Тест, подогнанный под текущее поведение, превращает баг в норму.
4. **Написать тесты по уровням:** contract — сценарий `.standard.yaml`; backend — `controller/tests/unit/<домен>/`; ui — сценарий `components/docs-harness/scenarios/`, через интерфейс, без обращения к API проекта. Отдельно API-проба теми же сценариями: интерфейс мог скрыть кнопку, сервер обязан отказать сам.
5. **Прогнать `pnpm mutate:changed`.** Выживший мутант означает, что тест ничего не проверяет — доработать тест, не отключать мутатор.
6. **Обновить `status` и `test`** в реестре. `passing` честен только после шага 5.

Перед пушем — `pnpm check`. Гейты ловят забывчивость, а не халтуру: зелёный `check` не значит, что фича защищена, это показывают только мутации.

### ПОСЛЕ ЛЮБОЙ ПРАВКИ — СМОТРЕТЬ ЛОГИ КОНТРОЛЛЕРА

Контроллер поднят в docker и следит за `src/` через nodemon. **Ни eslint, ни `pnpm check` код не компилируют** — они пропускают битые импорты, несуществующие методы и ошибки инъекций. Единственная быстрая проверка компиляции и старта — логи.

```bash
docker logs --tail 40 mono-ai-1-coopback-1 2>&1 | grep -E "running on port|error TS|app crashed"
```

Ждать исхода после правки: `until docker logs --since 20s <ctr> 2>&1 | grep -qE "running on port|error TS"; do sleep 6; done`. Успех — строка `NestJS app with Express routes running on port 2998`.

Отдельно смотреть на `Nest can't resolve dependencies`, `circular dependency`, `Cannot find module` — это ошибки инъекций и границ, а не опечатки.

**Кейс 2026-08-09:** пять коммитов с зелёными гейтами, а контроллер всё это время лежал: `@coopenomics/extension-kit/sync` не резолвился. Найдено только когда пользователь спросил про логи.

### ПРОВЕРКА ТИПОВ — ТОЛЬКО В CI, ЧЕРЕЗ ВЕТКУ-ПОЛИГОН `ci/tests`

**Локально `tsc`, `vue-tsc`, `jest` не запускать — ни точечно, ни в фоне, ни
через `npx`.** Машина одна, на ней же живут dev-стенды и работа владельца;
любой прогон забирает CPU целиком и всё встаёт. Запрет действует и на
«свободный» стенд: он на том же железе.

Проверка при этом обязательна — она делается не здесь:

```bash
git push -f origin HEAD:ci/tests          # ветка-полигон
TOK=$(grep -oE "token: [A-Za-z0-9]+" ~/.config/tea/config.yml | head -1 | awk '{print $2}')
curl -s -X POST -H "Authorization: token $TOK" \
  https://git.coopenomics.world/api/v1/repos/C9S/mono/push_mirrors-sync   # зеркало без ожидания 8 ч
gh run list --repo coopenomics/mono --branch ci/tests --limit 5           # смотреть исход
```

`ci/tests` слушают три workflow: `typecheck` (tsc по всем шести пакетам плюс
vue-tsc по desktop), `check` (границы, канон, реестр) и `test` (полный набор
тестов). Пуш форсированный: полигон — не история, а стенд.

Когда пушить: не на каждый коммит (раннеры не бесплатны), а **по завершении
куска работы, до слияния**. Дождаться исхода и разобрать красное — часть работы,
а не «посмотрю потом»: незакрытый прогон означает, что ветка не проверена.

Гейт `pnpm typecheck:changed` (`scripts/typecheck-changed.sh`, храповик по
`scripts/lib/typecheck-baseline.json`) оставлен для CI и для ручного запуска
владельцем. Агенту его локально не запускать.

**Почему это важно.** Ни eslint, ни `pnpm check`, ни `pnpm build` типы не
проверяют: unbuild/esbuild их срезают, сборка зелёная на нерабочем коде. До
07.09.2026 CI-проверка знала только desktop и controller — и за один день через
эту дыру на стенд уехали две ошибки компилятора: фабрика собирала документ 1110
без обязательного поля модели (TS2741), селектор SDK спрашивал у схемы
несуществующее поле акта (TS2322). Обе владелец увидел в браузере. Теперь
`typecheck` покрывает все шесть пакетов, а долг вычищен до нуля.

### ПОЛНЫЕ ТЕСТЫ ЛОКАЛЬНО НЕ ЗАПУСКАТЬ

**Локально гоню только те тесты, которые сейчас пишу — точечно, по файлу.**
Полный прогон вешает сервер: пока он идёт (а идёт долго), на машине практически ничего не работает. Целиком тесты гоняет CI на релизе — для этого гейт и сделан.

```
pnpm exec jest -i tests/unit/<домен>/<мой-файл>.test.ts   # так
pnpm exec jest -i                                          # только по прямой просьбе
```

То же про `pnpm test`, `test:unit`, `test:ci`, `test:integration` и `mutate:changed` без аргументов — это тяжёлые прогоны, запускать по явной просьбе. Мутации ограничивать изменёнными файлами.

| команда | назначение |
|---|---|
| `pnpm check` | границы + канон + реестр, один вердикт — лёгкий, гонять свободно |
| `git push -f origin HEAD:ci/tests` | **проверка типов и тестов — только так**, локально запускать нельзя |
| `pnpm registry:audit` | что покрыто и какие области кода вне реестра |
| `pnpm exec jest -i <путь>` | **основной способ локально**: только свои тесты |
| `pnpm mutate:changed` | мутации по изменённым файлам — тяжело, по просьбе |
| `pnpm test:unit` | cooptypes, parser, notifications, controller — тяжело, по просьбе |
| `pnpm test:ci` | unit + component (component нужен MongoDB) — тяжело, по просьбе |
| `pnpm test:integration` | sdk, boot — **нужен поднятый стек**, по просьбе |

CI: Actions работают на GitHub-зеркале; PR туда не попадают, поэтому триггер — `push`, а не `pull_request`. На каждый коммит в `dev` не гоняется ничего: лимиты раннеров. `check` и `typecheck` — на `push` в `testnet`/`main`, тесты — релизным гейтом (`release` объявлен `needs: tests`, красные тесты останавливают релиз). Прогнать вручную до релиза: `workflow_dispatch` у `check`/`typecheck`, а весь релизный набор тестов — пушем в ветку-полигон `ci/tests`.

## SDK login canon

`@coopenomics/sdk` экспортирует `Client.create({api_url, chain_url, chain_id})` + метод `client.login(email, wif)`. Он сам:
1. Генерит `now` (ISO timestamp).
2. Подписывает приватным ключом (WIF) через eosjs.
3. Зовёт `Mutations.Auth.Login.mutation` с `{email, now, signature}`.
4. Возвращает `{tokens: {access: {token}, refresh: {token}}, account: {username}}`.

**Не дёргать `Mutations.Auth.Login` напрямую** — `LoginInput` ждёт `{email, now, signature}`, генерация подписи внутри SDK Client. Refresh: `Mutations.Auth.Refresh.mutation` с `{access_token, refresh_token}`. Канон используется в `blago-cli/src/session/index.ts` (loginInteractive) и в EMP-коннекторе `connectors/cooperative-tsk-login-connector` (Story 11.5).

## Ответ по факту из цепи — транзакция ждёт свой блок, экран живёт по ленте (гейты)

Решение владельца 23.09.2026 (ветка `feat/edubridge-epic`). Две половины одного правила:

**Сервер.** `BlockchainService.transact` — единственная отправка в цепь — возвращается, когда узел
разобрал блок транзакции целиком (дельты сохранены, слушатели отработали). Любая мутация
отвечает уже изменёнными данными; писать для этого ничего не нужно. Предел
`BLOCKCHAIN_WRITE_WAIT_DELTA_MS`; изнутри разбора цепи транзакции не ждут. Подробности —
`components/controller/CLAUDE.md`, «Write-mutation pattern».

**Экран.** Экран, который грузит данные при открытии, подключает живое обновление по ленте
изменений цепи (подписка `chainChanges`, одна на приложение):

```ts
useLiveReload([liveTable(CapitalContract, CapitalContract.Tables.Contributors)], reload)
```

Таблица должна быть объявлена в ленте: ядро — `chain-changes.service.ts`, расширение — порт
`CHAIN_CHANGES_PORT` в `initialize()`. Личные таблицы (`owner_field`) получает только владелец
строки и совет. Сигналы по таблицам базы узла шлёт слой базы (плагин Kysely): любая запись в
объявленную таблицу через Kysely или шлюз таблицы даёт сигнал после фиксации. Готовый SQL
(`rawQuery`, `sqlBuilder`) слой базы не видит — после такой записи автор зовёт `publishLocal` сам. Двойное обновление после мутации (ответ + сигнал) сливается одним полётом.
После мутации — `live.refresh()` или сразу перечитать; **никаких `setTimeout`/`sleep`,
«оптимистичных» патчей и циклов ожидания** ни на сервере, ни на столе.

**Гейты** (`pnpm check`, ярус F, `pnpm check:fact`) — снимок долга, режим «тронул — перевёл»:
файл, изменённый после коммита снимка, обязан быть чист.

| гейт | что ловит | как чинить |
|---|---|---|
| пауза вместо факта | таймер без `// timing: <debounce\|throttle\|backoff\|timeout\|animation\|schedule\|ui> — зачем` | паузу после мутации убрать; законный таймер пометить |
| транзакция мимо факта | отправка в цепь мимо `BlockchainService.transact` (жёстко); `waitAfterTransactBeforeChainTableRead` (долг) | слать через `transact`; паузу убрать |
| экран без зеркала | `pages/`/`widgets/` грузят данные при открытии или опрашивают по таймеру без `useLiveReload` | подключить `useLiveReload`; нет источника — `// realtime: нет источника — <причина>` |

Снимки — `scripts/lib/{timing,transact-fact,live-mirror}-baseline.json`, только вниз:
`node scripts/check-<гейт>.mjs --update` отказывается, если долг вырос.

## Схема базы контроллера — только миграциями (C28-79)

Запросы к базе идут через Kysely, сущностей TypeORM в коде нет (C28-81). Добавил или поменял колонку — `pnpm -F @coopenomics/controller schema:generate <имя> [расширение]` создаёт заготовку миграции, SQL вписывается руками, затем `schema:check` и `schema:types`; поле записи и настройки шлюза таблицы правятся вместе с миграцией. Без миграции колонки не будет ни на одном узле, и CI-шаг «Схема базы — только миграциями» упадёт. Подробно — `components/controller/migrations/README.md`.

## DRY — любое 2-кратное повторение выносится в общее (ОБЯЗАТЕЛЬНО)

Любой кусок кода (валидация, маппинг, guard, построение payload, helper-логика), повторённый **второй раз**, обязан быть вынесен в общее: `shared/`-helper / util / базовый класс (controller) или соответствующий FSD-слой `shared/` (desktop). Это **обязательное правило**, не рекомендация — не «то тут то там стряпать одно и то же».

**Триггер:** заметил второе вхождение → сразу выноси, не копируй. Применяется и в controller, и в desktop. (Зафиксировано пользователем в ревью PR #17 «Стол заказов».)

## Пакеты расширений: innercoop и extension-kit

Расширение готовится к выносу из монолита, поэтому **из `src/extensions/` нельзя импортировать пути `~/...`** — за пределами контроллера их нет. Всё общее живёт в двух пакетах.

| Пакет | Что там | Зависимости |
|---|---|---|
| `@coopenomics/innercoop` | **контракты**: порты ядра (`core-ports/`), межрасширенческие порты (`cross-plugin-ports/`), DI-токены `Symbol.for('Innercoop.CorePort.<Name>')` | только peer `@nestjs/common` (INV-014) |
| `@coopenomics/extension-kit` | **каркас**: `BaseExtensionModule`, guard'ы и декораторы авторизации, сущности реестра, пагинация, документные типы GraphQL, политика конфига | nest, graphql, kysely, cooptypes, class-validator |
| `@coopenomics/extension-kit/sync` | каркас блокчейн-синхронизации: `ChainRecord`, `BaseDomainEntity`, `AbstractEntitySyncService`, `BaseChainRepository`, версии и архив форка (`ChainVersioningService`) | то же |

**Пакеты не зависят друг от друга (INV-007).** Ни в одну сторону.

### Правила, нарушение которых ломает сборку или рантайм

- **`implements` контракта из `innercoop` в каркасе не ставится.** Пакеты ортогональны, поэтому совместимость только структурная: набор полей/методов тот же, номинальной связи нет. Так сделаны `ISyncLogger`↔`ILoggerPort`, `SignedDigitalDocumentInputDTO`↔`ISignedDocumentDomainInterface`, `WinstonLoggerService`↔`ILoggerPort`.
- **Порт заменяется инъекцией, базовый класс — нет.** Если расширение делает `extends`, класс обязан физически лежать в пакете. Проверять замером `extends`, а не чтением каталога портов.
- **В пакетах нет `emitDecoratorMetadata`** — они собираются unbuild/esbuild. Значит: у полей GraphQL всегда явный thunk `@Field(() => String)`, у недекорированных параметров `@Injectable` явный `@Inject(Token)`. `@Field({ description })` без thunk'а в пакете даёт поле без типа и падение сборки схемы.
- **База в пакете — только Kysely.** Токен `KYSELY`, шлюз таблицы `TableStore`, условия отбора, `inTransaction`, `sqlBuilder` и `rawQuery` живут в каркасе; TypeORM удалён из монорепы (C28-81), гейт `pnpm check` его запрещает.
- **Скаляры и метаданные проверять на единственность экземпляра.** `GraphQLJSON` — объект, две копии дадут два скаляра `JSON` и падение схемы. Перед добавлением зависимости в пакет: `realpath components/<pkg>/node_modules/<m> components/controller/node_modules/<m>` — пути обязаны совпасть.
- **`@nestjs/common` у пакета и контроллера обязан быть одним экземпляром.** pnpm вшивает в путь хэш peer-зависимостей, поэтому один и тот же `@nestjs/common@10.4.22` раздваивается, если пакет не пинит `reflect-metadata` так же, как контроллер (`^0.1.13`). Симптом: `The intersection 'HttpException & X' was reduced to 'never'` при `instanceof` через границу — типы разные номинально. Рантайм сломался бы молча: `instanceof` вернул бы false. Проверять тем же `realpath`, что и скаляры.
- **Подпуть пакета требует `typesVersions`.** У контроллера классическая схема резолвинга (`module: commonjs` без `moduleResolution`), она игнорирует `exports`. Без `typesVersions` подпуть виден рантайму и не виден TypeScript.
- **Секреты через настройки контура не передаются.** `platformSettings()` из каркаса — только несекретное и общее (`coopname`, адреса, зона, символ токена). Ключи интеграций получают явный порт под capability-гейтом.
- **Таблицы расширение объявляет шлюзами.** Запись — обычный класс, шлюз (`infrastructure/database/<имя>-stores.ts`) задаёт таблицу, ключ, json-колонки и перечень полей; схему создают миграции расширения (`<имя>.database-migrations.ts`).
- **Утилита переезжает целиком, копия в ядре не остаётся.** Общий helper, которым пользуются и расширения, и ядро, живёт в каркасе в одном экземпляре; ядро импортирует его оттуда наравне с расширениями. Оставить в `~/shared/utils` «версию для ядра» — значит завести две реализации, которые разойдутся. Так перенесены `PaginationUtils`, `RequireFields`, `DomainToBlockchainUtils`.

### Регистрация порта

Контракт и токен — в `innercoop/core-ports/`. Адаптер — в ядре (`infrastructure/innercoop/` или рядом с сервисом-владельцем). Биндинг — только в `src/extensions/innercoop-bridge.module.ts`, он же composition root и единственное место, которому позволено знать обе стороны. По умолчанию `useExisting`; `useClass` со `scope` — если у реализации нестандартная область видимости (так у `LOGGER_PORT`: `setContext` мутирует инстанс, нужен `Scope.TRANSIENT`).

## Backend (controller) каноны

### 3 базовые роли — User / Member / Chairman

- **User** — обычный пайщик. Базовые потребительские права (заказывать, публиковать оферту, видеть свои данные).
- **Member** — **член совета** (не «член кооператива»!). User-права + read-only admin (видит склад, поток заказов, повестку — но не модерирует и не подписывает финальные действия).
- **Chairman** — председатель. User + admin (модерация, KU/whitelist/витрины, closing signature АПП-приёмки/выдачи, повестка совета на write).

Маппинг core-роли на extension-роль явно: User → orderer + опционально offerer/operator; Chairman → admin (полный write); Member → read-only admin (board_readonly). Пайщик может быть одновременно в нескольких extension-ролях — массив, не enum. Guard'ы в расширениях — локальные сейчас, в Phase 2 переключатся на платформенный CASL.

### `agreements` ссылается на существующий document registry_id

Когда расширение controller'а (marketplace, blagorost, любое следующее) хранит факт подписи документа пайщиком в глобальной on-chain таблице `agreements`, ссылка идёт через **существующий `registry_id` из платформенного реестра документов**, не через отдельный type-string типа `marketplace.cpp.stol-zakazov-v1`.

Поле `document_id` в `agreements` — FK на существующий platform registry. Extension-таблицы `*_onboarding_requirement` — `document_registry_id` ссылается на существующий ID. API запросов вида «какие документы подписаны member'ом» — `agreementsByMember(member_id, document_id_filter=[...])`.

**Технический долг платформы:** «Договор УХД сейчас не проходит через `agreements`» — отдельная задача core controller'а, вне scope конкретных расширений.

### Трёхуровневый онбординг расширений

Платформенный паттерн, обязателен для всех новых расширений controller'а.

**L1 — Кооператив (one-time):** председатель/совет принимает решение совета о подключении ЦПП, принимается положение ЦПП (статический документ из platform registry, через document factory с подстановкой параметров кооператива), оферта регистрируется в `coop_registration_offers_registry`.

**L2 — Пайщик при вступлении (per-membership):** в registration-flow появляется **выбор** ЦПП. Пайщик отмечает интересующие, document factory рендерит оферту с `{cooperative_params, member_params, agreement_date}`. Подпись пишется в глобальную on-chain `agreements`. Эта подпись **нивелирует** gate на столе расширения.

**L3 — Пайщик на рабочем столе (per-extension first visit):** backend проверяет через `agreementsByMember` — подписана ли оферта ЦПП. ДА → gate не показывается. НЕТ → gate показывается как explicit consent.

При проектировании любого нового расширения — обязательно три истории под три уровня. На MVP допустимо упростить: одинаковый `document_registry_id` для положения и оферты (физически разные документы могут быть в Phase 2).

### Marketplace asset через DI

В сервисах `components/controller/src/extensions/marketplace/**/*.service.ts` запрещён хардкод вида `const ASSET_DECIMALS = 4` / `const ASSET_SYMBOL = 'RUB'`. Decimals и symbol — через DI `MARKETPLACE_ASSET_CONFIG`:

```ts
@Inject(MARKETPLACE_ASSET_CONFIG) private readonly assetConfig: MarketplaceAssetConfig
// assetConfig.symbol, assetConfig.decimals
```

Канон-пример: `marketplace-order-create.service.ts`. См. `marketplace-asset.config.provider.ts` — мапит `config.blockchain.root_govern_symbol` / `root_govern_precision`. Разные среды (mainnet/testnet/dev) имеют разный symbol+precision.

### registry_id=800 (ReturnByAssetStatement) — клиринг, не членские взносы

Marketplace в монорепе живёт в **двух контурах**:
1. **Система клиринга** (старый, не используется) — registry_id=800. Не использовать в новых фичах.
2. **Система членских взносов** (текущий MVP) — документы лежат **рядом** с актами приёма-передачи и ТТН; другая группа registry_id.

Для нового документа Marketplace-членские-взносы: завести новый registry_id рядом с актами/ТТН и проложить цепочку `cooptypes → factory → controller → desktop`:
1. `@coopenomics/docs-templates` (репозиторий C9S/docs-factory, `packages/docs-templates`): шаблон документа в `src/registry/` и строка в его `index.ts`.
2. `@coopenomics/docs-factory` (тот же репозиторий): сборщик документа и реестр; оба пакета выходят одной версией и приходят в монорепу PR-ом робота.
3. `@coopenomics/controller`: signed-document DTO + verify в сервисе.
4. `@coopenomics/desktop`: подпись через `Classes.Document` с новым registry_id.

## GraphQL каноны (controller + desktop)

### Описания @Field — бизнес-языком

В `@Field({ description })`, `@InputType`, `@ObjectType` нельзя писать «Story 4.1», «Эпик 3», «FR11a», «composite-entity», «dispatch pipeline», «tx_snapshot», «backend deterministic order_hash». Только пользовательский язык: «Идентификатор заказа», «ПВЗ получения», «Кол-во единиц товара». Story-ссылки и инвариант-комменты — только в inline-комментариях внутри сервиса.

### Enum вместо строковых литералов

Запрещены `if (offer.cycle_type === 'volume_based')`, `status: 'ACTIVE'`, `'PENDING_MODERATION'`. Любое поле с фиксированным набором (cycle_type, status, type, kind, role) — TypeScript `enum`, при необходимости `registerEnumType` для GraphQL. В тестах константы — тоже из enum, не дублирующие строки. Перед добавлением сравнения по строке — `enum MarketplaceOfferCycleType` / `MarketplaceOrderStatus` в `domain/entities/*.types.ts`.

### Пагинация — единый паттерн

В controller-resolver'ах пагинация делается единым каноническим паттерном:
- Вход: `@Args('options', { nullable: true }) options?: PaginationInputDTO` (импорт из `@coopenomics/extension-kit`, поля page/limit/sortBy/sortOrder).
- Выход: `createPaginationResult(ItemDTO, 'PaginatedXxx')` + сигнатура `Promise<PaginationResult<T>>` (items / totalCount / totalPages / currentPage).
- Repository принимает `PaginationInputDTO`, сам считает offset/limit/sort через `findAndCount` шлюза таблицы.

Канон: `time-tracker.resolver.ts`, `expenses-management.resolver.ts`, `generation.resolver.ts`. Никаких локальных `{ limit, offset }`.

### Никаких raw GraphQL-строк в desktop

В `components/desktop/src/pages/**/api/index.ts` и аналогах запрещены конструкции:
```ts
const QUERY = `query Foo { ... }`;
await sendPOST('/v1/graphql', { query: QUERY, variables });
```
Даже с комментарием «техдолг до Zeus regen».

Обязательная процедура перед UI-кодом под новую GraphQL-операцию:
1. Добавить/изменить DTO/resolver в `components/controller/src/...` (code-first).
2. `pnpm run generate-schema` в `components/controller/` → пересоздать `controller/schema.gql`.
3. `pnpm run generate-client` в `components/controller/` → graphql-zeus кладёт клиент в `components/sdk/src/zeus/`.
4. `pnpm run build` в `components/sdk/` → unbuild собирает `dist/`.
5. В desktop импортировать `Mutations.<Domain>.<Name>` / `Queries.<Domain>.<Name>` из `@coopenomics/sdk` — типизировано end-to-end.

Если на шаге 1 не хватает поля — добавить и запустить весь цикл; не оставлять заглушку «пока».

### Строгая типизация desktop API из SDK через IInput['data']

Каждый вызов `client.Mutation` / `client.Query` в `components/desktop/src/**/api/index.ts`:
1. Принимает аргументом объект `data: IXxxInput`, где `IXxxInput = Mutations.<Domain>.<Action>.IInput['data']` (или `Queries...`) — тип берётся **прямо из @coopenomics/sdk**, не переописывается.
2. Передаёт в `variables` объект `data` целиком: `{ variables: { data } }`. Запрещено разворачивать поля: `{ variables: { data: { a, b, c } } }`.

Канон — `features/Branch/CreateBranch/{api,model}/index.ts`: тип в model `export type IXxxInput = Mutations.X.Y.IInput['data']`; функция в api `function (data: IXxxInput) { ... variables: { data } }`. Не делать `as` cast'ов.

## ⚠️ ДИЗАЙН-КАНОН desktop — ОБЯЗАТЕЛЕН К ИСПОЛЬЗОВАНИЮ

**ПРИ ЛЮБОЙ ВЁРСТКЕ В `components/desktop/` НЕ ВЫДУМЫВАТЬ СТИЛИ.** Всегда сначала свериться с каноном. Не строй гипотез о цветах/радиусах/типографике/паттернах из памяти — иди и читай.

**Полная спецификация канона — в skill `/mono-desktop-canon`** (правила обёрток, цвета/токены, иконки, структура страницы, stop-signals). Здесь — короткая выжимка; при расхождении побеждает skill.

**Источник истины — в самом репозитории** (НЕ внешние HTML/прототипы):

| Что | Путь |
|---|---|
| Токены палитры/типографики/spacing/radii (`--p-*`) | `components/desktop/src/css/mono-platform/tokens.css` |
| Прототип-классы компонентов + typography-утилиты `.t-*` | `components/desktop/src/css/mono-platform/components.css` |
| Оверрайды Quasar под канон | `components/desktop/src/css/mono-platform/quasar-canon.css` |
| Минимальная SCSS-палитра Quasar (`$primary`/`$dark`) | `components/desktop/src/css/quasar.variables.scss` |
| Обёртки / доменные блоки / layout | `components/desktop/src/shared/ui/{base,domain,layout}/` |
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

**Кейс 2026-05-28:** при сомнении в каноне пошёл искать его во внешнем HTML/auth-prototype вместо репозитория — перевёрстал не туда, переделывал. SoT — репо (`tokens.css` + `_dev/ui`) и skill `/mono-desktop-canon`, не внешние файлы.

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

**Писать и править стандарты — только по скиллу `/coop-standards`** (схема, правила графа и связей между процессами, проверка перед сдачей). Короткая памятка — `components/contracts/CLAUDE.md`.

`components/contracts/cpp/**/*.standard.yaml` — документация для методолога/бухгалтера, не для разработчиков контракта. В `purpose`, `description`, `note`, `human` запрещены технические термины:

- никаких «callback», «soviet::exec», «soviet::createagenda», «AUTHORIZE_CALLBACK_SIGNATURE», «type-string», «registry N», «proposed расширение enum'а»;
- никаких «backend formирует», «controller вызывает», «contract отдаёт» — пишем кто что делает на уровне бизнеса (председатель / совет / заказчик / поставщик);
- технические `marketplace::propwroff`-имена в полях `action`/`name`/`triggered_by` оставляем как identifier'ы, но всё человеко-читаемое в `human`/`purpose`/`description` — на бизнес-словаре;
- бухгалтерские проводки `Дт 91 / Кт 10` — допустимы (бухгалтер их понимает);
- если процесс встроен в более общий — ссылаемся на стандарт по имени-человеку («типовой процесс решения совета»), не на техническую реализацию повестки.

Эталоны: `p.mkt.return.standard.yaml`, `p.cap.rid.standard.yaml`, `reg.coop.standard.yaml`. Антипример — `p.mkt.wroff.standard.yaml` в PR #399 review 2026-05-18 (был забит callback-описаниями и «type=mktwroff»).

## Фабрика документов — отдельный репозиторий C9S/docs-factory (с 29.10.2026)

Пакет `@coopenomics/docs-factory` ставится из npm точной версией (контроллер,
`boot`, мигратор). Каталога `components/factory` в монорепе нет.

**Шаблоны документов — пакет `@coopenomics/docs-templates` (с 30.10.2026).**
Второй пакет того же репозитория, выходит одной версией с фабрикой, от
`cooptypes` не зависит. В нём реестр шаблонов (`Registry.<Имя>`: номер, текст,
схема, переводы, типы `Action` и `Model`), реестр решений совета для робота
(`decisionTypesRegistry`), модель документа (`IMetaDocument`, `IGenerate`,
`IGenerationOptions`, `IGeneratedDocument`, виды утверждения), данные
кооператива (`IVars`, `ICooperativeData`, `UdataKey`), субъекты
(`IIndividualData`, `IOrganizationData`, `IEntrepreneurData`) и реквизиты
(`IBankAccount`, `IPaymentData`). Импорт из корня пакета:
`import { Registry, UdataKey, type IMetaDocument } from '@coopenomics/docs-templates'`.
В `cooptypes` остались типы цепи, в том числе документ в цепи
(`Cooperative.Document`: `IChainDocument2`, `ISignedDocument2`, `SigFile`,
канонизация подписи) — мету документа он берёт из пакета шаблонов.

- **Версию встраивает робот, без висящих PR (решение владельца 01.11.2026).**
  Тег в C9S/docs-factory → эталоны → npm → робот кладёт коммит с новой версией
  обоих пакетов во все `package.json` и lock-файл сам:
  - выпуск ради ветки монорепы — аннотированный тег со строкой
    `mono: <ветка>` (`git tag -a v1.5.3 -m "mono: feat/mkt-secure-part"`):
    коммит идёт прямо в эту ветку, в `dev` выпуск попадает вместе с ней. Так —
    всегда, когда вывод документа меняется под модель, которой в `dev` ещё нет;
  - выпуск без привязки — лёгкий тег: робот проверяет монорепу на полигоне
    `ci/tests-docs-factory-vX.Y.Z` (Typecheck, Check, Tests) и при зелёном
    вердикте кладёт коммит в `dev`;
  - PR `deps/docs-factory-vX.Y.Z` — только когда робот встроить не смог
    (красная проверка, конфликт). Его чинит агент, выпустивший версию;
    владелец PR робота не сливает.
  Руками версию не правят; гейт `pnpm check` (`scripts/check-docs-factory-version.mjs`)
  держит точную и одну версию, фабрику и шаблоны — одной версией.
- **Переустановка не забывается.** Git-хук после `pull`/`checkout` сам делает
  `pnpm install`, если менялся `pnpm-lock.yaml`; контроллер при старте падает с
  подсказкой, если установленные фабрика или шаблоны не совпадают с объявленными.
- **Совместная правка.** `pnpm factory:link` подключает чекаут `~/docs-factory`
  — фабрику и `packages/docs-templates` (после правки — `pnpm build` сначала в
  шаблонах, затем в фабрике), `pnpm factory:unlink` возвращает npm.
  Подключённый чекаут гейт закоммитить не даст.
- **Тесты и эталоны фабрики** — в CI репозитория фабрики, не здесь.

## Реестр документов раскатывается релизом, не миграциями

Шаблоны документов больше **не правятся миграциями мигратора**. Локальный реестр
(`src/Templates/registry.ts` репозитория C9S/docs-factory, пакет `@coopenomics/docs-factory`) — источник истины; команда
`pnpm -F @coopenomics/boot run drafts:sync` сверяет его с `draft::drafts` /
`draft::translations` и доливает недостающее, переписывает разошедшееся,
поднимает версию по объявлению. Playbook деплоя контрактов
(`coopenomics/playbooks`, `contracts/setup-contracts.yaml`) запускает её из
`dicoop/bootcoop:<branch>` сразу после установки контрактов.

**Версия шаблона — требование к подписи, а не номер редакции.** Рабочий стол
сверяет версию шаблона с версией подписи пайщика (`RequireAgreements`) и при
расхождении просит подписать заново. Поэтому:

- правка текста/вёрстки/опечатки — просто меняем шаблон, `editdraft` версию не
  трогает, переподписей нет;
- смысловое изменение — дополнительно поднимаем число в
  `src/Templates/versions.ts` репозитория C9S/docs-factory, синхронизатор вызовет
  `upversion`.

Синхронизатор ничего не удаляет, версию не понижает и идемпотентен. Проверить
план без транзакций: `CHAIN_URL=... pnpm -F @coopenomics/boot run drafts:sync -- --dry-run`.

**Поднятие версии само по себе переподписей больше не вызывает.** Пайщикам
кооператива предъявляется редакция, утверждённая его советом
(`draft::approvals`, область кооператива, — фабрика утверждений документов,
компонент 66 проекта 13, задачи A3D-*). После `upversion` председатель
получает уведомление, выносит редакцию на совет со вкладки «Шаблоны
документов» (реестр документов стола совета), и только после решения совета
`draft::approve` переключает кооператив на новую редакцию: генератор берёт
новый текст, контракты подписи пишут новую версию, `RequireAgreements`
просит переподписать. До решения генератор собирает текст утверждённой
редакции из реестра узла (`draft_templates`, последний блок этой версии), а
`agreementTemplates` отдаёт утверждённую версию. Служебные документы
(повестка, протоколы, бюллетени) утверждения не требуют.

Правила выпуска редакции:

- смысловое изменение → поднять версию в `versions.ts`; каждый кооператив
  утверждает её советом сам, отставание видно в реестре шаблонов;
- правка без смысла → только текст, она доезжает до кооперативов сразу, в том
  числе в утверждённую, но уже не текущую редакцию;
- релиз, включающий сидер утверждений (`DOCUMENT_APPROVAL_SEED_ON_START`,
  первый выкат фабрики), **не совмещать с поднятием версий** — иначе перенос
  утвердит редакцию, которую совет не видел;
- документы, которыми пользуется кооператив, объявляются ядром
  (`core-document-declarations.ts`) и расширениями через
  `DOCUMENT_DECLARATION_PORT`; не объявленный шаблон в реестре кооператива
  не появляется и утверждён быть не может. Шаблоны-двойники «для
  утверждения» (995, 997, 999, 1101) не объявлять: совет утверждает рабочий
  документ в бланке.

**Новый документ расширения заводится в трёх местах сразу.** Шаблон в
`packages/docs-templates/src/registry/` и фабрика (действие, шаблон,
`Templates/registry.ts`) — оба в репозитории C9S/docs-factory — и **объявление в
реестре шаблонов кооператива**: расширение зовёт `registerDocuments` через
`DOCUMENT_DECLARATION_PORT` в своём `initialize()`
(`application/onboarding/register-<name>-documents.ts`, канон —
`register-marketplace-documents.ts`). Первые два места дают документ
генератору, третье — совету: **необъявленный шаблон в реестре кооператива не
появляется, и утвердить его редакцию нечем**. Положение и оферты наследуют
ключи шагов онбординга в `bundle`/`vars_field`, бланки собираются в один
`bundle`, протоколы объявляются `service` (утверждения не требуют).
Кейс 20.09.2026: у расширения `edubridge` объявления не было вовсе — двенадцать
шаблонов образования жили вне фабрики утверждений, и заметили это случайно.

**Ключ в раскатке синхронизатору не отдаётся.** Он живёт в кошельке
`cleos`-контейнера плейбука ровно на время деплоя контрактов и стирается вместе
с ним, поэтому команда работает в два шага: `--plan <каталог>` считает план по
цепи (только чтение) и раскладывает его файлами `actions/*.json` + `apply.sh`, а
подписывает и отправляет `cleos` из того же контейнера. Прямое применение (без
флагов, ключ из `EOSIO_PRV_KEY`) остаётся для локальной цепи. Добавляя сюда
что-то новое, ключ наружу не выносить — это осознанное требование, а не деталь
реализации.

## Новый кошелёк приложения — политика выхода из кооператива согласовывается

Выход пайщика обходит таблицу `EXIT_WALLET_POLICY`
(`contracts/cpp/lib/core/ledger2/exit_policy.hpp`): она говорит, что делать с
каждым кошельком — вернуть на главный паевой и какой операцией
(`RETURN_TO_MAIN`), оставить кооперативу (`FORFEIT`), держать выход до
закрытия обязательства (`BLOCKER`) либо не трогать (`UNTOUCHED`).

Кошелёк `USER_SHARED` без строки в этой таблице **не соберётся**: `static_assert`
роняет сборку контракта. Это страховка от забывчивости, а не решение задачи:
**какая именно политика у кошелька — вопрос к владельцу, и он решается при
проектировании приложения, а не в момент, когда падает компилятор.** Новое
приложение описывает свои кошельки и их судьбу при выходе вместе с остальной
экономикой; ответ на «пайщик уходит — что с этими деньгами» даёт Положение
ЦПП, и если Положение молчит — спрашиваем.

Правило распространяется на остатки, по которым идёт срок: материалы на
ответственном хранении (`w.edu.hold`) и подотчёт (`w.exp.adv`) держат выход,
потому что кооператив иначе остаётся с чужим имуществом и без стороны
договора.

## Решения совета для робота — ОДИН реестр

Список решений, которые робот совета умеет автоматизировать, лежит **в одном
файле**: `packages/docs-templates/src/decisionTypes.ts` репозитория
C9S/docs-factory (пакет `@coopenomics/docs-templates`, экспорт
`decisionTypesRegistry`). Больше нигде его нет — стол робота, кворум и подпись
протокола читают только этот реестр. Появился новый тип решения или шаблон протокола у старого — правится
этот файл, а не то место, где сегодня болит.

Тип попадает в реестр по двум условиям **сразу**:

1. контракт заводит по нему повестку — зовёт `soviet::createagenda`;
2. у него есть шаблон протокола, иначе роботу нечего подписывать.

Имён в `soviet_actions` (`contracts/cpp/lib/consts.hpp`) втрое больше, но это
реестр документов совета, а не список голосований: `completegm`, `ballot`,
`gmnotify`, `branchliab`, `branchauth` привязываются к пакету через `newlink` и
`make_complete_document`, голосования по ним нет вовсе. Часть имён там вообще
мёртвая — ни одного вызова в контрактах.

Решение расширения помечается полем `extension` (`capital` / `market` /
`trustee`), ядровое — `null`. Кооператив видит ядровые плюс те, чьё расширение
установлено: без Благороста, Стола заказов и Кооперативного участка их решений
в столе робота нет.

**`is_builtin` не значит «установлено».** Этот признак только запрещает удалять
расширение из каталога (`ExtensionActions.vue`). Кооператив получает сразу
лишь те расширения, у которых в реестре объявлены `defaults`
(`ExtensionDomainService.getDefaultApps`); у `trustee` их нет — стол ставит
председатель. Строка `contributor` в таблице `extensions` на старых стендах —
«Стол вкладчика», он ставится жёстко кодом и записи в реестре не имеет, к
участкам отношения не имеет.

Забыть не даёт гейт
`components/controller/tests/unit/soviet/decision-types-registry.test.ts` —
он вычитывает вызовы повестки прямо из исходников контрактов и падает, когда
появился тип, не описанный ни в реестре, ни в списке неавтоматизируемых.

## Vault & SERVER_SECRET

WIF админ-аккаунта (например `voskhod`) хранится в `vaults` PostgreSQL зашифрованным AES-256-CBC с ключом `sha256(SERVER_SECRET)`. Если `SERVER_SECRET` потом меняли — **старые записи разрушаются**, `decipher.final()` бросает `error:1C800064:Provider routines::bad decrypt`.

**Симптомы:**
- В логе coopback: `[VaultDomainService] Ошибка при получении WIF ключа для пользователя voskhod: bad decrypt`.
- В UI каскад `SignAgreementDialog` не закрывается; SPA отправляет `sendAgreement` корректно, но `wallet::signagree` on-chain не происходит.
- Следствие — `wallet::users[<coop>]` пуст, и любой последующий `is_can_transfer`/трансфер AXON падает на `Отправитель не является участником ЦПП кошелька`.

**Фикс:**
1. Достать живой WIF (для voskhod в dev — `5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3` из boot config.ini, signature-provider).
2. Шифрануть им current SERVER_SECRET (см. `controller/src/utils/aes.ts` — sha256(SECRET) → AES-256-CBC, IV 16 байт, формат `ivHex:cipherHex`).
3. `UPDATE vaults SET wif='...', updated_at=now() WHERE username='voskhod' AND permission='active';`.
4. Перезапуск coopback **не нужен** — он читает каждый раз.

**Дефолт всех mono-репозиториев — `SECRET`.** Если в каком-то `.env` стоит другое — девиация, не норма. Перед re-encrypt'ом vault'а ВСЕГДА сначала смотреть `~/mono-ai-1/components/controller/.env` (или соседнего) — это origin truth для SERVER_SECRET.

**Кейс 2026-05-18 (Эпик 0):** в `mono-ai-5/components/controller/.env` стоял `e2e-fixture-secret-DO-NOT-USE-IN-PROD`, а WIF voskhod в vaults был зашифрован оригиналом — `SECRET`. Фикс — откатить SERVER_SECRET к `SECRET` и подровнять provider'а.

## Capital — фиксы билетов времени (PR #387 merged 2026-05-15)

В `components/controller/src/extensions/capital/` была серия багов в распределении билетов времени, закрытая PR #387 в dev. Три бага:

1. **`recalcDoneEstimatesForContributorProject` / `applyExplicitEstimateToTimeEntries`** раздавал «общий остаток пула» `(estimate − total_committed) / N` всем creators, включая того, кто уже закоммитил. Фикс: личная доля `max(0, estimate/N − own_committed_estimate)` через общий helper `redistributeIssueEstimateEntries`.
2. **`commitTime` partial split** создавал committed-запись без `entry_type` и `estimate_snapshot` — БД по default'у писала `entry_type='hourly'`, что ломало последующий recalc (фильтрует только `entry_type='estimate'`). Фикс: явно копировать оба поля.
3. **`declineCommit` / `handleDeclineCommit`** меняли только `commit.status='declined'`, но не возвращали `time-entries` в `is_committed=false`. Часы оставались в `total_committed_hours`. Фикс: `revertEntriesForDeclinedCommit` через новые `findCommittedByCommitHash` / `revertCommittedEntriesByCommitHash`.

**При симптомах** «25 ч подтверждено непонятно откуда» / «доступные часы не вернулись после decline» / «парные коммиты на одну работу» — первый чек: `grep -c redistributeIssueEstimateEntries time-tracking.interactor.ts` в контейнере > 5. Если нет — деплой устарел. Если есть, но баг — посмотреть `entry_type` у committed-записей по issue: legacy записи из БАГ #2 могут до сих пор быть с `entry_type='hourly'` для split-результатов от estimate (видны по `commit_hash IS NOT NULL AND entry_type='hourly' AND estimate_snapshot IS NULL` на DONE-задаче с estimate>0). Чинятся UPDATE'ом `entry_type → estimate` с правильным `estimate_snapshot`.

**Legacy data caveat:** `capital_time_entries` с `entry_type='hourly'` + `commit_hash != NULL` могут быть как (а) настоящей hourly работой до установки estimate, так и (б) split-наследием БАГ #2. Различить: если у задачи `estimate>0` и `DONE`, и записи hourly от тех же creators что в estimate-долях — это (б), чинить.

**Edge-case дробных остатков:** при `estimate=2.5` и одном creator, после commit'а 2 ч (`Math.floor < 1` для остатка) остаётся 0.5 ч uncommitted estimate, который никогда не закоммитится. Либо ручной DELETE uncommitted остатка, либо изменить estimate на целое (но estimate в `capital_issues` — on-chain, через UI mutation, не DELETE'ом в БД).

## Стол Заказов — канон единицы отпуска (читать до любых правок сумм)

**Упаковка неделима.** Товар, отпускаемый упаковкой, принимают, выдают,
возвращают и списывают целыми упаковками; брак внутри упаковки отражается
**ценой**, а не пересчётом штук — решает оператор ПВЗ на месте. Отпуск по мере
(кг/л/шт) корректируется количеством как обычно.

- Цена (`price_per_unit`, `unit_price`, `fact_unit_price`, `arrival_price`) —
  **за единицу отпуска**: при упаковочном отпуске это цена ЗА УПАКОВКУ.
- Количество (`quantity`, `quantity_per_label`, on-chain asset) — в **базовой
  единице** и обязано быть кратно упаковке (`Marketplace::check_packaging`).
- Значит `quantity × price` — **неверно**. Сумма только через
  `calcCostAmount`/`calcCostMinor` (controller `application/shared/cost.util.ts`)
  и `marketplaceLineCost` (desktop `shared/lib/marketplace/line-cost.ts`).
- Ввод оператора (приёмка, выдача, докладка, раскладка по боксам) — в единицах
  отпуска, целыми упаковками; в базовую единицу переводится на границе с API.

Полный текст с историей инцидента 2026-08-12 — в
`components/controller/src/extensions/marketplace/README.md`, раздел «Единица
отпуска». Не предлагать «привести всё к базовым единицам»: это узаконивает
вскрытие упаковки и противоречит контракту.

## Стол Заказов MVP — текущее состояние

Проект `1-prilozhenie-stol-zakazov` в blago (coopname voskhod, hash `feabc749…3841f73`). Кооперативная закупка/распределение имущества участка (продукты, товары, услуги); пилот — Красногорск; цель 6 мес: 10 кооперативов / 1200+ пайщиков.

**Локация:** `~/blago/production/1-prilozhenie-stol-zakazov/`.

**Структура артефактов:**
- `_bmad-output/planning-artifacts/` (project-уровень): `prd.md`, `prd-validation-report.md`, `ux-design-specification.md`, `architecture.md` (status:complete 2026-05-12).
- **`components/3-minimalnyy-produkt/_bmad-output/planning-artifacts/epics.md`** (SoT для MVP) — `stepsCompleted=[1,2,3,4]`, `status: complete 2026-05-12`, 65 FRs → 11 эпиков → 57 stories. **НЕ создавать дубль на верхнем уровне `_bmad-output/planning-artifacts/`** — MVP-компонент имеет собственный bmad-output.
- `requirements/` (5 файлов): `04-brif`, `0b-protsessy`, `0f-prd`, `7e-uxui`, `d6-arkhitektura` — дубли _bmad-output (намеренно, см. правило о дублях BMad-артефактов в global memory).

**Locked Decisions L1–L9:**
- **L1:** порядок подписей АПП (приёмка поставщик→председатель финально / выдача председатель→заказчик финально).
- **L2:** `o.mkt.payout` — прежний baseline `Дт 86 / Кт 51` без счёта расчётов снят: обязательство перед поставщиком висит на счёте 76 «Расчёты с разными дебиторами и кредиторами» (приёмка `Дт 10 / Кт 76`, выплата `Дт 76 / Кт 51`; решение владельца 08.09.2026 — счёт 60 в план не вводится).
- **L3:** реверты исключены — compensating forward с собственным `operation_id`.
- **L4:** геокарта КУ обязательна на трёх столах; lat/lng в `PlaceDomainEntity`.
- **L5 / L9:** «Системный конструктор ЦПП» → реализован как трёхуровневый онбординг расширений (см. выше).
- **L6:** без отрицательного баланса в MVP (отменяет NFR-R5 PRD).
- **L7:** enum 10 кооп-категорий (овощи/фрукты, молочные, мясо, рыба, хлеб, бакалея, напитки, готовая еда, услуги, прочие).
- **L8:** двухслойная схема подписания — глобальная on-chain `agreements` (SoT) + локальные `*_onboarding_requirement`/`*_onboarding_state` per-extension.
- **L10/L11/L13:** consolidated request backend-only / cycle_type backend variation / pull-модель отчётности.

**Прогресс по эпикам (на 2026-05-15):**
- **Эпик 1** — MERGED в `marketplace2`: PR #368/#370/#371/umbrella #380.
- **Эпик 2 «Сеть ПВЗ»** — MERGED PR #381 (после rebase). Workspace `market-pvz`, KU details + Yandex geocoder, Zeus SDK.
- **Эпик 11 Story 11.1 (Ledger2 canonical actions)** — MERGED PR #375 на C++ стороне. **TS-сторона cooptypes НЕ закрыта**: `cooptypes/src/contracts/marketplace/actions/index.ts` экспортирует только LEGACY клиринговые actions, `interfaces/marketplace.ts` auto-generated из устаревшего ABI. **Блокер Эпика 4** — нужен отдельный pre-эпик PR `feat/S11-1-cooptypes-canonical`: ABI regen через `eosio-abi2ts` из новой `marketplace.abi.json` после `coopcontracts` build, либо ручное добавление 18 canonical actions + canonical tables + canonical interfaces.
- **Эпик 3 «Витрина»** — IN REVIEW. PR #382 (`feat/E3-vitrina`) OPEN MERGEABLE. 6 коммитов (Stories 3.1–3.5 + BC-sync seam), 67 unit-тестов. Stories 3.4 (CAS counters) — callback-target для Эпика 4 + scaffolding `marketplace-order-sync.service.ts` (skeleton, throw NOT_IMPLEMENTED).
- **Эпики 4-10** — BACKLOG. Issues 598-7 … 598-13 разложены; story-requirements в `598-N-…-requirements/`.

**Открытые фоллоуапы Эпика 1:**
- L3 mutation `marketplaceSignOnboardingOffer` (write-mutation pool + `sndagreement`).
- Source-маркер `'registration_flow'` vs `'extension_gate'` в DTO.
- `marketplaceAcceptCpp` валидация повестки совета — после Эпика 8 (FR40).
- Финальный юридический текст оферты — `todo-tspp-templates.md` (блокирует Stories 1.7/1.9/1.11 в продовой подаче).
- Story 1.5 интеграционный тест против тестовой ноды ЦК — после Эпика 11.

**Реальное состояние brownfield (на marketplace2 @ d98041d):**

| Слой | Готово (membership) | Donor-клиринг (нужно решить судьбу) |
|---|---|---|
| ledger2 C++/TS реестры | 12 операций `o.mkt.*`, счета 10/91, кошельки `w.mkt.member`/`w.mkt.payout`/`w.wal.member`, WalletOp `REVOKE` | — (legacy `o.mkt.supply/recv` удалены) |
| YAML-стандарты `p.mkt.{supply,return,wroff}` | canonical имена actions | — |
| C++ actions (`marketplace.hpp` + 30 .cpp) | **ничего** из canonical | `orderoffer/accept/authcontrib/authreturn/supply/...` ~1660 LOC; legacy Wallet, не ledger2 |
| process-registry в controller | заглушки под membership (`p.mkt.reqst` убран) | — |
| cooptypes/contracts/marketplace TS-actions | нет canonical | 24 клиринговых обёртки |
| controller/application + domain/marketplace | нет canonical | 23 DTO + interactor + resolver + 6 interfaces |
| controller/extensions/marketplace | — | для категорий Ozon (clean arch, 7 TypeORM entities); может пригодиться для каталога Offer'ов |
| controller/extensions/marketplace-cards | — | минимальный каркас карточек |
| desktop/pages/Marketplace | нет canonical | 11 страниц под клиринг; `desktop/extensions/market` пуст |

**Решение 2026-05-12:** стратегии миграции не делаем — donor уже не работает по старой модели; собираем новую membership-модель в существующем контуре, donor-код переписывается / удаляется напрямую без переходников.

В `/bmad-create-architecture` MVP **не вводить adapter-слой и не описывать миграционные пути**. Прямо фиксировать: какие C++ actions/DTO/Vue-страницы из donor-листа удаляются, какие переписываются под canonical (`signsupp/signchair/signiss1/signiss2/acceptbatch/declinebatch/expirecycle/prepship/createorder(новая сигнатура)/cancelorder`), какие сохраняются (shipment/coopstock — если попадают в MVP scope, отдельно проверить).

**Обязательная enforcement-база для backend** — `mono-ai-4/components/controller/CLAUDE.md` (Composite-Entity `db/bc/derived`, Write-mutation pool с placeholder/sync_key dedup, ParserClient + Redis Streams, ForkRegistry, ADR-002/008/009/011/012; параметры через `config/blockchain.config.ts`, не magic numbers).
