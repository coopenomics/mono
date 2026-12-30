# Tasks: Экспорт базы данных и реестров кооператива (FF5-6)

## 1. Инфраструктура, Docker и миграция БД

- [ ] 1.1 Добавить установку `postgresql-client-18` (из официального репозитория PGDG) в `Dockerfile` (stage `runtime`) и `components/controller/Dockerfile` с проверкой `pg_dump --version`.
- [ ] 1.2 Добавить env-переменные экспорта (`DATA_EXPORT_STORAGE_DIR`, `DATA_EXPORT_FILE_TTL_SECONDS`, `DATA_EXPORT_DOWNLOAD_TOKEN_TTL_SECONDS`, `DATA_EXPORT_PG_DUMP_TIMEOUT_MS`, `DATA_EXPORT_MAX_ACTIVE_JOBS`) в `components/controller/src/config/config.ts` и `components/controller/.env-example`.
- [ ] 1.3 Создать SQL-миграцию таблицы `data_export_jobs` (`pnpm -F @coopenomics/controller schema:generate data-export-jobs`), зарегистрировать её в `src/infrastructure/database/migrations/index.ts`, прогнать `schema:check` и обновить `database.types.ts` (`schema:types`).
- [ ] 1.4 Добавить зависимость `exceljs`, `archiver` и `@types/archiver` в `components/controller/package.json`.

## 2. Права, уведомления, аудит и живая лента

- [ ] 2.1 Добавить право ядра `DataExport: ['manage']` исключительно для роли `chairman` в `components/controller/src/application/rights/core-rights.ts`.
- [ ] 2.2 Добавить email-only workflow `DataExportVerificationCode` (`id: 'kod-podtverzhdeniya-eksporta-dannykh'`) в `components/notifications/` (шаблон, локализация, экспорт в `Workflows`) и пересобрать `@coopenomics/notifications`.
- [ ] 2.3 Добавить `SecurityEventKind.DataExportRequested` в `components/controller/src/domain/auth-v2/security-events/security-event.types.ts` и локализации ядра (`components/controller/src/i18n/`).
- [ ] 2.4 Зарегистрировать `{ code: 'core', table: 'data_export_jobs', staff_only: true }` в `CORE_LOCAL_TABLES` (`components/controller/src/infrastructure/blockchain/chain-changes.service.ts`).
- [ ] 2.5 Добавить редактирование полей `challengeToken`, `code`, `downloadUrl` в `MutationLoggingInterceptor` (если ещё не редактируются).

## 3. Backend: модуль `application/data-export/`

- [ ] 3.1 Создать перечисления (`DataExportMode`, `DataExportFormat`, `DataExportRegistry`, `DataExportJobStatus`, `DataExportChallengeMethod`) с `registerEnumType` и GraphQL DTO в `components/controller/src/application/data-export/`.
- [ ] 3.2 Реализовать `DataExportJobKyselyRepository` (создание, переходы статусов с публикацией сигнала в `ChainChangesService`, пагинированный список по `coopname`, выборка следующего `QUEUED`, поиск просроченных, сброс зависших `RUNNING`, подсчёт активных заданий).
- [ ] 3.3 Реализовать `DataExportChallengeService` (выбор метода TOTP → EMAIL → fail-closed, Redis challenge с привязкой к параметрам выгрузки, счётчик попыток до 5, cooldown 60 с и лимит 5 отправок для EMAIL, атомарное потребление challenge).
- [ ] 3.4 Реализовать `DataExportArtifactStoreService` (управление каталогом `DATA_EXPORT_STORAGE_DIR`, защита от path traversal, потоковый подсчёт SHA-256, удаление файлов, очистка `.part` при старте).
- [ ] 3.5 Реализовать `DatabaseBackupExporter` (проверка наличия `pg_dump`, запуск `spawn('pg_dump', ...)` без shell с `PGPASSWORD` в env, `--format=custom`, `--compress=6`, `--no-owner`, `--no-acl`, `--lock-wait-timeout=10000`, `--exclude-table-data=public.tokens`, таймаут и санитизация stderr).
- [ ] 3.6 Реализовать общий helper `spreadsheet-writer.util.ts` (потоковый `ExcelJS.stream.xlsx.WorkbookWriter`, потоковый UTF-8 BOM CSV с разделителем `;`, `archiver` для ZIP, защита `sanitizeSpreadsheetCell` от CSV/Formula Injection).
- [ ] 3.7 Реализовать батчевые экспортёры 7 реестров (`DOCUMENTS`, `PARTICIPANTS`, `PAYMENTS`, `MEETS`, `EXPENSES`, `LEDGER_ACCOUNTS`, `LEDGER_POSTINGS`) без загрузки полных таблиц в RAM.
- [ ] 3.8 Реализовать `DataExportWorkerService` (PostgreSQL advisory lock, немедленный запуск по событию + страховочный `@Interval(30_000)`, очистка просроченных файлов по `@Cron('*/15 * * * *')`, восстановление зависших `RUNNING` при старте).
- [ ] 3.9 Реализовать `DataExportService`, `DataExportResolver` (запросы `dataExportConfig`, `dataExportJobs`; мутации `requestDataExportChallenge`, `resendDataExportChallengeCode`, `confirmDataExport`, `issueDataExportDownloadToken`, `deleteDataExportJob`) и `DataExportDownloadController` (`GET /v1/data-export/download/:token` с `consumeSingleUse`, строгими заголовками безопасности, `X-Accel-Buffering: no`, стримингом и аудитом).
- [ ] 3.10 Подключить `DataExportModule` в `AppModule` и добавить локализацию всех ошибок и текстов контроллера.

## 4. SDK и генерация клиента

- [ ] 4.1 Пересобрать GraphQL-схему (`pnpm -F @coopenomics/controller run generate-schema`) и Zeus-клиент (`pnpm -F @coopenomics/controller run generate-client`).
- [ ] 4.2 Добавить селекторы, запросы (`Queries.DataExport.*`) и мутации (`Mutations.DataExport.*`) в `components/sdk/src/` и собрать `@coopenomics/sdk`.

## 5. Desktop UI: раздел «Экспорт данных» на Столе Председателя

- [ ] 5.1 Добавить маршрут `chairman-data-export` (`/:coopname/chairman/data-export`, `requires: 'DataExport:manage'`, Material-иконка `download`) в `components/desktop/extensions/chairman/install.ts` и тексты в `components/desktop/extensions/chairman/i18n/ru.json`.
- [ ] 5.2 Реализовать API/model-слой `components/desktop/extensions/chairman/entities/DataExport/` со строгой типизацией через `IInput['data']` из `@coopenomics/sdk`.
- [ ] 5.3 Реализовать страницу `DataExportPage.vue` по канону `mono-canon` (`pug`, `PageHint`, `WalletCard` в `.wallet-grid`, `BaseBanner`, карточки обоих режимов, чекбоксы 7 реестров с «Выбрать все», переключатель Excel/CSV, фильтр периода, `BaseTable` истории выгрузок с действиями «Скачать» / «Удалить файл», `EmptyState`, `useLiveReload`, адаптация под мобильные `<= 600px`).
- [ ] 5.4 Реализовать диалог подтверждения `DataExportConfirmDialog.vue` (`BaseDialog`, поддержка TOTP и EMAIL с таймером повторной отправки, без layout shift).

## 6. Тесты, реестр и проверка

- [ ] 6.1 Написать модульные тесты контроллера: `DataExportChallengeService` (TOTP приоритет, EMAIL fallback, fail-closed, 5 неверных попыток, replay, cooldown), `spreadsheet-writer.util` (CSV BOM, экранирование formula injection, XLSX/ZIP), `DatabaseBackupExporter` (аргументы `pg_dump`, без утечки пароля, обработка ошибок/таймаута), `DataExportDownloadController` (одноразовое скачивание, 410 на повтор, заголовки безопасности, path traversal), `DataExportService` (проверка владельца и статуса).
- [ ] 6.2 Завести запись фичи `data-export` в `test-registry/` и проверить гейты (`pnpm check`, `check-ui-canon`, `check-live-mirror`, `check-i18n`, `check-enum-literals`, `check-legacy-rights`, `analyze-cycles`).
- [ ] 6.3 Провести визуальную проверку страницы «Экспорт данных» на стенде (обе темы: светлая и тёмная, десктоп и мобильная ширина) и открыть PR в ветку `dev`.
