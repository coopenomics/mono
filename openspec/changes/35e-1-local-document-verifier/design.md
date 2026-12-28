# Design — Локальный верификатор документов в ядре mono (35E-1)

## 1. Общая архитектура

Локальный верификатор переносит проверенную модель глобального верификатора в контур ядра `mono` без развёртывания отдельного сервера, отдельного парсера и отдельной базы данных.

```
SHiP (nodeos)
  │
  ▼
@coopenomics/parser2  (publish.contracts + publish.nativeTables: [permission])
  │  Redis Stream: ce:parser2:<chain_id>:events
  ▼
BlockchainConsumerService (components/controller)
  │  case 'native-delta' (table === 'permission')
  ▼
PermissionHistorySyncService
  ├─ фильтр принадлежности: CoopAccountRegistryService (кэш Set<string>)
  ├─ запись в PostgreSQL: permission_history (ON CONFLICT DO NOTHING)
  ├─ откат на форке: ForkRegistryService (IForkAwareSyncer)
  ├─ начальный снимок (rpc_seed): BlockchainService.getAccount() при 0 записей
  └─ сигнал ленты: ChainChangesService.publishLocal('permission_history', ...)
  │
  ▼
DocumentVerifierResolver (GraphQL, @RequireRight('Document', ['verify']))
  ├─ Query checkPermissionKey(data)
  └─ Query getPermissionIndexStatus()
  │
  ▼  (@coopenomics/sdk)
components/desktop
  ├─ shared/lib/document-verifier/  (parse ZIP/PDF+.coopsig, C1–C5, C7, оркестратор)
  ├─ widgets/DocumentVerifier/      (dropzone, статус индекса, карточки отчётов)
  └─ pages/Cooperative/DocumentVerifier/DocumentVerifierPage.vue
       ├─ Стол совета → Реестр документов → вкладка «Верификатор документов»
       └─ Стол пайщика → Документы → вкладка «Верификатор документов»
```

## 2. Изменения в `@coopenomics/parser2`

В текущей версии `@coopenomics/parser2@1.9.1`:
- `BlockProcessor.processBlock` уже десериализует системные таблицы SHiP в `NativeDeltaEvent` (структура `NativePermissionRow`: `owner`, `name`, `parent`, `last_updated`, `auth: { threshold, keys: [{ key, weight }], accounts, waits }`).
- Однако `buildContractPublishFilter(contracts)` в `packages/parser2/src/core/streamLoop.ts` при заданном `publish.contracts` возвращает `false` для `kind === 'native-delta'`.

**Решение в репозитории `parser2`:**
1. В `ParserOptions.publish` (`packages/parser2/src/config/index.ts` и `schema.ts`) добавить опциональное поле `nativeTables?: NativeTableName[]`.
2. В `buildContractPublishFilter` (или новой функции `buildPublishFilter(publish)` с сохранением обратной совместимости сигнатуры) проверять:
   - `case 'native-delta': return allowedNativeTables.has(event.table)`
   - `case 'action': return allowedContracts.has(event.account)`
   - `case 'delta': return allowedContracts.has(event.code)`
   - `case 'fork': return true`
3. В `BlockProcessor` передавать `nativeTables` (и при заданном `publish.contracts` без `publish.nativeTables` либо при заданном `publish.nativeTables` пропускать `deserializeNativeDelta` для таблиц вне списка — экономия CPU на `account`/`resource_usage`/`global_property`).
4. Добавить модульные тесты в `parser2` на фильтрацию `nativeTables` + `contracts`.
5. Выпустить новую версию `@coopenomics/parser2` (например `1.10.0`), обновить зависимость в `components/controller/package.json` и добавить в `parser2.config.yaml`:
   ```yaml
   publish:
     nativeTables:
       - permission
     contracts:
       ...
   ```
6. Для прод-выкатки (отдельный PR в `playbooks`): добавить `nativeTables: [permission]` в `playbooks/mono/templates/parser2.config.yaml` и поднять `PARSER2_TAG`.

## 3. База данных контроллера (`permission_history`)

Новая SQL-миграция ядра (`pnpm -F @coopenomics/controller schema:generate permission-history`):

```sql
CREATE TABLE IF NOT EXISTS permission_history (
  id              BIGSERIAL PRIMARY KEY,
  username        TEXT        NOT NULL,
  permission_name TEXT        NOT NULL,
  parent          TEXT        NOT NULL DEFAULT '',
  threshold       INTEGER     NOT NULL DEFAULT 1,
  keys            JSONB       NOT NULL DEFAULT '[]'::jsonb,
  accounts        JSONB       NOT NULL DEFAULT '[]'::jsonb,
  waits           JSONB       NOT NULL DEFAULT '[]'::jsonb,
  block_num       BIGINT      NOT NULL,
  block_time      TIMESTAMPTZ NOT NULL,
  is_deleted      BOOLEAN     NOT NULL DEFAULT FALSE,
  source          TEXT        NOT NULL DEFAULT 'live',
  event_id        TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_permission_history_natural
  ON permission_history (block_num, username, permission_name);

CREATE INDEX IF NOT EXISTS idx_permission_history_temporal
  ON permission_history (username, permission_name, block_time DESC, block_num DESC);

CREATE INDEX IF NOT EXISTS idx_permission_history_keys
  ON permission_history USING GIN (keys jsonb_path_ops);
```

**Почему выбрана эта схема:**
- 1:1 совместимость с таблицей `permission_history` глобального верификатора: полный суперсет `authority` (`keys`, `accounts`, `waits`, `threshold`, `parent`, любые `permission_name`) позволяет в будущем поддерживать `owner`/мультиподпись без повторного репарсинга.
- Колонка `source` (`'live' | 'backfill' | 'rpc_seed'`) позволяет безопасно отличать временный снимок `rpc_seed` (`block_num = 0`) от реальных исторических событий цепи и удалять `rpc_seed` при загрузке `backfill`.
- Работа через Kysely (`PermissionHistoryKyselyRepository`), `block_num` конвертируется через `Number()` по правилам `controller/CLAUDE.md`.

## 4. Фильтрация по аккаунтам кооператива и синхронизация

### 4.1. Принадлежность аккаунта кооперативу (`CoopAccountRegistryService`)

В кооперативе подписантами документов выступают:
- сам аккаунт кооператива (`config.coopname`);
- учётные записи из таблицы `users` (кандидаты, действующие и вышедшие пайщики, члены совета, председатель);
- аккаунты из живых дельт `soviet::participants` и `soviet::boards` со `scope = config.coopname`.

Чтобы не обращаться к PostgreSQL на каждую нативную дельту чужих аккаунтов сети:
- `CoopAccountRegistryService` держит в памяти `Set<string>` известных аккаунтов кооператива, наполняемый при старте одним запросом (`SELECT username FROM users` + `SELECT DISTINCT primary_key FROM blockchain_deltas WHERE code = 'soviet' AND "table" = 'participants' AND scope = $coopname` + `config.coopname`).
- При промахе по кэшу для редкого события (`permission` случается только при создании аккаунта и `updateauth`) сервис дополнительно проверяет `users` в БД (защита от гонки, когда пользователь создан в другом инстансе или только что до прихода дельты) и кеширует положительный результат.
- При появлении дельты `delta::soviet::participants` или `delta::soviet::boards` либо при создании пользователя аккаунт сразу добавляется в кэш и проверяется на наличие истории (триггер `ensureSeeded(username)`).

### 4.2. Потребление `native-delta` и откат на форке

- В `BlockchainConsumerService.handleEvent`:
  - В ветке `case 'native-delta':` если `event.table === 'permission'`, делегируем обработку в `PermissionHistorySyncService.handleNativePermissionDelta(event)`.
  - Ошибка сохранения пробрасывается наверх (контракт `iterator.throw`, событие остаётся в PEL и переигрывается; без silent loss).
- `PermissionHistorySyncService` помечен `FORK_AWARE_MARKER` (`implements IForkAwareSyncer`), поэтому `ForkRegistryService` автоматически вызывает `handleFork(forkBlockNum)`:
  - `DELETE FROM permission_history WHERE block_num > $forkBlockNum`.
  - Записи `rpc_seed` (`block_num = 0`) при форке не удаляются.

### 4.3. Начальный снимок `rpc_seed`

- При старте приложения (`onApplicationBootstrap`, в фоне, батчами по 8 запросов, по образцу `ParticipantStatusSyncService.backfillJoinedAt`):
  - Находим аккаунты кооператива (`config.coopname` ∪ `users.username`), у которых 0 записей в `permission_history`.
  - Для каждого вызываем `BlockchainService.getAccount(username)` и сохраняем все его `permissions` с `block_num = 0`, `block_time = chainTimeToDate(account.created) ?? new Date()`, `source = 'rpc_seed'`.
- Тот же `ensureSeeded(username)` вызывается при появлении нового участника в `delta::soviet::participants` (покрывает кейс, когда пайщик ранее был создан в другом кооперативе сети и вступил в наш позже).
- Если аккаунта ещё нет в цепи (кандидат на шаге до `newaccount`), `getAccount` возвращает пустой результат и ничего не пишет — его ключ запишется при `native-delta` создания аккаунта.

### 4.4. Статус синхронизации и «белая зона» (`beyond_index`)

`PermissionIndexStatusService` вычисляет состояние локального индекса так же, как глобальный верификатор:
- `stream_lag`: через Redis `XINFO GROUPS ce:parser2:<chain_id>:events` по группе `controller-${config.coopname}` (`lag` — число невычитанных событий).
- `current_block` и `current_block_time`: последний блок потока из `XREVRANGE ce:parser2:<chain_id>:events + - COUNT 1` (fallback — максимальный `block_num`/`block_time` из `permission_history` или `blockchain_sync_state`).
- `head_block`: из `BlockchainService.getInfo()`.
- Классификация (`PermissionIndexSyncStatus`):
  - `OFFLINE`, если `stream_lag === null` или `stream_lag > 500`;
  - `LAGGING`, если `stream_lag > 10`;
  - `SYNCED`, если `stream_lag <= 10`.
- При проверке C6: если `status !== SYNCED` и `current_block_time !== null` и `at > current_block_time`, возвращается `BEYOND_INDEX` (при `SYNCED` и тихой цепи `at` сверяется с `head_block_time` — в тихой цепи с `lag = 0` новых смен ключей не было, поэтому последняя запись актуальна до текущей головы).

## 5. GraphQL API, права и SDK

### 5.1. Права (`core-rights.ts`)

В `coreRightsTable.account[0].rights`:
- `Document: ['read:own', 'verify']`

Так как `coreRolesOf` всегда включает `account`, право `Document:verify` получают все авторизованные роли (`account`, `participant`, `council`, `chairman`, `cashier`, `auditor`).

### 5.2. Резолвер `DocumentVerifierResolver`

Расположение: `components/controller/src/application/document/resolvers/document-verifier.resolver.ts` (или отдельный модуль `application/document-verifier/`, подключённый в `AppModule`).

Операции под `@UseGuards(GqlJwtAuthGuard, RightsGuard)` и `@RequireRight('Document', ['verify'])`:

1. `checkPermissionKey(data: CheckPermissionKeyInputDTO): CheckPermissionKeyResultDTO`
   - Вход: `username: string`, `public_key: string`, `at: string`, `permission_name?: string` (по умолчанию `'active'`).
   - Выход:
     - `status: PermissionKeyCheckStatus` (`CHECKED | NOT_INDEXED | BEYOND_INDEX`)
     - `active: boolean`
     - `username: string`
     - `public_key: string`
     - `at: string`
     - `last_known_block: number | null`
     - `last_known_block_time: string | null`
     - `synced_to_block: number | null`
     - `synced_to_time: string | null`
   - Сравнение ключей: оба ключа приводятся через `PublicKey.from(key).toString()` (`@wharfkit/antelope`), чтобы `EOS...` и `PUB_K1_...` одного и того же ключа совпадали.

2. `getPermissionIndexStatus(): PermissionIndexStatusDTO`
   - Выход: `status: PermissionIndexSyncStatus`, `head_block: number`, `current_block: number`, `current_block_time: string | null`, `stream_lag: number | null`, `indexed_accounts_count: number`, `total_records_count: number`.

Все enum регистрируются через `registerEnumType`. Все описания `@Field` — на русском бизнес-языке.

### 5.3. SDK (`components/sdk`)

После `generate-schema` и `generate-client`:
- Добавить селекторы и запросы в `components/sdk/src/selectors/documents/` и `components/sdk/src/queries/documents/`:
  - `Queries.Documents.CheckPermissionKey`
  - `Queries.Documents.GetPermissionIndexStatus`

## 6. Инструмент Backfill с продакшена

### 6.1. Выгрузка слепка с узла глобального верификатора (один раз на все кооперативы)

```bash
docker exec verifier-vpostgres-1 psql -U verifier -d verifier -At -c "
  SELECT json_build_object(
    'username', username,
    'permission_name', permission_name,
    'parent', parent,
    'threshold', threshold,
    'keys', keys,
    'accounts', accounts,
    'waits', waits,
    'block_num', block_num,
    'block_time', to_char(block_time AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'),
    'is_deleted', is_deleted,
    'event_id', event_id
  )
  FROM permission_history
  ORDER BY block_num ASC, id ASC
" > permission_history_prod.ndjson
```

### 6.2. Импорт на узле кооператива

CLI-скрипт `components/controller/src/scripts/backfill-permission-history.ts` (npm-скрипт `permission-history:backfill`):
- Аргументы: `--file <path>` (или `-` для `stdin`), `--dry-run`, `--batch-size <N>` (по умолчанию 500), `--all-accounts` (опционально, по умолчанию `false` — фильтрует только по аккаунтам кооператива).
- Определение аккаунтов кооператива из локальной БД:
  - `config.coopname`
  - `SELECT username FROM users`
  - `SELECT DISTINCT primary_key FROM blockchain_deltas WHERE code = 'soviet' AND "table" = 'participants' AND scope = $coopname`
  - `SELECT DISTINCT username FROM signed_documents WHERE coopname = $coopname` + `SELECT DISTINCT unnest(participants) FROM signed_documents WHERE coopname = $coopname`
- Потоковое чтение NDJSON (`readline`) — не держит весь файл в памяти.
- Вставка батчами по 500 строк с `source = 'backfill'` и `ON CONFLICT (block_num, username, permission_name) DO NOTHING`.
- После успешной вставки: для всех `username`, по которым вставлены строки `source = 'backfill'`, выполняется `DELETE FROM permission_history WHERE username = ANY($loaded) AND source = 'rpc_seed' AND block_num = 0`.
- По завершении печатается сводка: прочитано строк, отобрано по кооперативу, вставлено новых, удалено `rpc_seed`.

## 7. Фронтенд (`components/desktop`)

### 7.1. Зависимости

Добавить в `components/desktop/package.json`:
- `fflate` — распаковка `.zip` в браузере;
- `canonicalize` — канонизация JCS (RFC 8785) для C2.

`@wharfkit/antelope` (проверка `Signature.verifyDigest` и `PublicKey`) и `crypto.subtle` (SHA-256) уже доступны в `desktop`.

### 7.2. Слои FSD (DRY — единый код для обоих столов)

- `src/shared/lib/document-verifier/`:
  - `types.ts` — типы `CheckCode`, `CheckStatus`, `CheckResult`, `DocumentVerification`, `Verdict`, `ParsedDocument`, `ParseResult`.
  - `canonicalize.ts` — `jcs-1.0` (через `canonicalize`) и `legacy-node-stringify` (`JSON.stringify`).
  - `checks.ts` — чистые проверки C1–C5 (идентичные алгоритму глобального верификатора: `meta_hash.lower + doc_hash.upper`, `signedAtForHash`, `Signature.from(...).verifyDigest(...)`, проверка `signer_certificate`).
  - `parse.ts` — `parseSingle(pdf, sig)` и `parseZip(zip)` (через `fflate.unzipSync`, поддержка `manifest.json` и пар `*.pdf` + `*.coopsig`, восстановление UTF-8 из latin1-мохибейка).
- `src/features/DocumentVerifier/`:
  - `api/index.ts` — строго типизированные вызовы SDK `Queries.Documents.CheckPermissionKey` и `Queries.Documents.GetPermissionIndexStatus`.
  - `model/verify.ts` — оркестратор `verifyDocument(doc)` (C1–C5 локально, C6 через API по каждой подписи, C7 самоподписанность, вычисление `verdict`).
- `src/widgets/DocumentVerifier/ui/`:
  - `DocumentVerifierWidget.vue` — самодостаточный виджет: строка статуса локального индекса (`BaseBadge`), подсказка `.banner.banner--info`, зона загрузки `FileUploader` (`multiple`, `accept=".pdf,.coopsig,.zip"`), ошибка валидации `.banner.banner--neg`, список отчётов `DocumentVerificationReport.vue`, кнопки `BaseButton` «Новая проверка» и «Печать отчёта».
  - `DocumentVerificationReport.vue` — карточка `BaseCard` одного проверенного документа: шапка (название, подписанты, дата, бейдж `legacy` при необходимости, вердикт `BaseBadge`), тело со списком проверок C1–C7 через волосяные разделители `--p-line` и Material-иконками `check_circle`/`cancel`/`warning`.
- `src/pages/Cooperative/DocumentVerifier/ui/DocumentVerifierPage.vue`:
  - Обёртка `q-page` (отступы `--p-6` / `--p-4` как в `DocumentTemplatesPage.vue`), монтирует `DocumentVerifierWidget` и подключает `useLiveReload(['core::permission_history'], ...)` для обновления статуса индекса.

### 7.3. Маршруты и вкладки

1. **Стол совета (`extensions/soviet/install.ts`, `ListOfDocumentsPage.vue`):**
   - В `children` маршрута `documents` (до `:hash`!) добавить:
     ```ts
     {
       path: 'verifier',
       name: 'document-verifier',
       component: markRaw(DocumentVerifierPage),
       meta: {
         title: t('soviet.install.documentVerifierTitle'),
         requires: 'Document:verify',
         hidden: true,
       },
     }
     ```
   - В `ListOfDocumentsPage.vue`: включить `isVerifier` в `showTabs` и `activeTab`, добавить вкладку `{ key: 'verifier', label: t('cooperative.listOfDocumentsPage.verifierTab'), routeName: 'document-verifier' }` в `tabs`.

2. **Стол пайщика (`extensions/participant/install.ts`, `UserDocumentsPage.vue`):**
   - В `children` маршрута `user-documents` (до `:hash`!) добавить:
     ```ts
     {
       path: 'verifier',
       name: 'user-document-verifier',
       component: markRaw(DocumentVerifierPage),
       meta: {
         title: t('participant.install.documentVerifierTitle'),
         requires: 'Document:verify',
         requiresAuth: true,
         hidden: true,
       },
     }
     ```
   - В `UserDocumentsPage.vue`: добавить `PageTabs(v-if='showTabs', :tabs='tabs', :active-key='activeTab', hoist)` с вкладками «Документы» (`user-documents`) и «Верификатор документов» (`user-document-verifier`), слот `#actions` для `DocumentsToolbarActions` на десктопе (по образцу `ListOfDocumentsPage.vue`).

## 8. Открытый вопрос на согласование с Мастером

- **Проверка C8 («Наличие документа в локальном реестре кооператива»):** таблица `signed_documents` уже хранит `hash` всех документов кооператива. Мы можем:
  - **Вариант А (рекомендуемый для v1.0):** реализовать ровно C1–C7, как в глобальном верификаторе, без C8 — минимальный объём, полная паритетность с глобальным верификатором.
  - **Вариант Б:** добавить в C1–C7 информационную проверку C8 (передаётся только SHA-256 `hash` документа, сервер отвечает лишь `found: boolean, block_num: number | null` без раскрытия персональных данных; при отсутствии в реестре — `warn`, не ломающий вердикт `valid`).
