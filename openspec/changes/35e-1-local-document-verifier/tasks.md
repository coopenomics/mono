# Tasks — Локальный верификатор документов в ядре mono (35E-1)

## 1. Парсер (`@coopenomics/parser2` и конфиг)

- [ ] 1.1. В репозитории `parser2` добавить опциональный параметр `publish.nativeTables?: NativeTableName[]` в конфиг (`src/config/index.ts`, `src/config/schema.ts`), `BlockProcessor` и фильтр публикации (`src/core/streamLoop.ts`, `src/core/Parser.ts`).
- [ ] 1.2. Добавить юнит-тесты в `parser2` на фильтрацию `publish.contracts` + `publish.nativeTables: ['permission']` и на обратную совместимость без `nativeTables`.
- [ ] 1.3. Выпустить новую версию `@coopenomics/parser2` и обновить её в `components/controller/package.json` (`pnpm-lock.yaml`).
- [ ] 1.4. Добавить `nativeTables: [permission]` в `parser2.config.yaml` в корне `mono`.

## 2. База данных и синхронизация истории ключей (`components/controller`)

- [ ] 2.1. Создать SQL-миграцию ядра `permission-history` (`pnpm -F @coopenomics/controller schema:generate permission-history`), описать таблицу `permission_history` и индексы (`uq_permission_history_natural`, `idx_permission_history_temporal`, `idx_permission_history_keys`), прогнать `schema:check` и `schema:types`.
- [ ] 2.2. Реализовать доменные интерфейсы, enum'ы (`PermissionHistorySource`, `PermissionKeyCheckStatus`, `PermissionIndexSyncStatus`), порт и Kysely-репозиторий `PermissionHistoryKyselyRepository` (upsert `ON CONFLICT DO NOTHING`, point-in-time поиск `findAtTime`, проверка `hasAnyForUsername`, откат `deleteAfterBlock`, очистка `deleteRpcSeedForUsernames`, статистика `getCounts`).
- [ ] 2.3. Реализовать `CoopAccountRegistryService` (кэш `Set<string>` аккаунтов кооператива: `config.coopname`, `users`, `soviet::participants`, `soviet::boards`, допроверка БД при промахе, пополнение при событиях).
- [ ] 2.4. Реализовать `PermissionHistorySyncService` (`implements IForkAwareSyncer`): обработка `native-delta` `permission` с нормализацией `auth.keys`, фильтрацией по `CoopAccountRegistryService`, записью в БД, сигналом `ChainChangesService.publishLocal('permission_history', ...)`, откатом при форке (`deleteAfterBlock`) и фоновым `rpc_seed` из `BlockchainService.getAccount()` для аккаунтов с 0 записей.
- [ ] 2.5. Подключить обработку `case 'native-delta'` в `BlockchainConsumerService` и зарегистрировать таблицу `{ code: 'core', table: 'permission_history' }` в `CORE_LOCAL_TABLES` (`ChainChangesService`).

## 3. GraphQL API, права и SDK (`components/controller`, `components/sdk`)

- [ ] 3.1. Добавить право `Document: ['verify']` в `coreRightsTable.account` (`components/controller/src/application/rights/core-rights.ts`).
- [ ] 3.2. Реализовать `PermissionIndexStatusService` (расчёт `stream_lag` из Redis `XINFO GROUPS`, `current_block`/`current_block_time` из `XREVRANGE`, `head_block` из `BlockchainService.getInfo()`, классификация `SYNCED`/`LAGGING`/`OFFLINE`).
- [ ] 3.3. Реализовать `DocumentVerifierService` (проверка C6 с канонизацией публичного ключа через `PublicKey.from(...).toString()` и проверкой `BEYOND_INDEX`/`NOT_INDEXED`) и `DocumentVerifierResolver` (`checkPermissionKey`, `getPermissionIndexStatus`) под `@UseGuards(GqlJwtAuthGuard, RightsGuard)` и `@RequireRight('Document', ['verify'])`.
- [ ] 3.4. Перегенерировать `components/controller/schema.gql` (`generate-schema`), клиент Zeus (`generate-client`), добавить селекторы и запросы `Documents.CheckPermissionKey` и `Documents.GetPermissionIndexStatus` в `components/sdk` и собрать `@coopenomics/sdk`.

## 4. Инструмент Backfill (`components/controller`)

- [ ] 4.1. Реализовать CLI-скрипт `components/controller/src/scripts/backfill-permission-history.ts` и npm-скрипт `permission-history:backfill` (потоковое чтение NDJSON, фильтрация по аккаунтам кооператива, батчевый upsert `source = 'backfill'`, удаление заменённых `rpc_seed`, поддержка `--dry-run` и `--file`).

## 5. Фронтенд рабочего стола (`components/desktop`)

- [ ] 5.1. Добавить зависимости `fflate` и `canonicalize` в `components/desktop/package.json`.
- [ ] 5.2. Реализовать клиентский модуль `src/shared/lib/document-verifier/` (`types.ts`, `canonicalize.ts`, `checks.ts` для C1–C5, `parse.ts` для PDF+`.coopsig` и ZIP с восстановлением UTF-8).
- [ ] 5.3. Реализовать `src/features/DocumentVerifier/` (`api/index.ts` на типах SDK, `model/verify.ts` — оркестратор C1–C7 и вердикта).
- [ ] 5.4. Реализовать UI по канону `mono-canon` (Pug, `@coopenomics/ui-kit`, `--p-*`, Material Icons): `DocumentVerifierWidget.vue`, `DocumentVerificationReport.vue`, `DocumentVerifierPage.vue` с `useLiveReload(['core::permission_history'], ...)`, стилями печати `@media print`.
- [ ] 5.5. Подключить вкладку и маршрут «Верификатор документов» в реестре документов стола совета (`extensions/soviet/install.ts`, `ListOfDocumentsPage.vue`) и в разделе «Документы» стола пайщика (`extensions/participant/install.ts`, `UserDocumentsPage.vue` с `PageTabs`).
- [ ] 5.6. Добавить ключи локализации (ru) и перегенерировать `keys.generated.ts`.

## 6. Тесты, реестр и приёмка

- [ ] 6.1. Написать модульные тесты в `components/controller`: `PermissionHistorySyncService` (свой/чужой аккаунт, форк, идемпотентность, `rpc_seed`), `DocumentVerifierService` (C6 `EOS...`/`PUB_K1_...`, `CHECKED` active/inactive, `NOT_INDEXED`, `BEYOND_INDEX`), `backfill-permission-history` (фильтрация по кооперативу, `--dry-run`, очистка `rpc_seed`).
- [ ] 6.2. Написать модульные тесты в `components/desktop` (Vitest) на `checks.ts` (C1–C5, JCS и legacy, несовпадение хэша/подписи) и `parse.ts` (одиночная пара, ZIP с `manifest.json`, ZIP без `manifest.json` с кириллическими именами).
- [ ] 6.3. Обновить `test-registry/` сценариями локального верификатора документов.
- [ ] 6.4. Проверить на стенде: перезапуск `parser2` и `coopback`, скачивание реального документа из реестра, загрузка в обе вкладки (совет и пайщик), проверка вердикта «Документ подлинный» (C1–C6 pass, C7 warn) и проверка изменённого файла («Документ не прошёл проверку»).
- [ ] 6.5. Зафиксировать в `playbooks` (отдельным PR после релиза) обновление `parser2.config.yaml` (`nativeTables: [permission]`) и инструкцию пролива прод-backfill.
