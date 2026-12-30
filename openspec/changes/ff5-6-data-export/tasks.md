# Tasks: Экспорт реестров и подписанных документов кооператива (FF5-6)

## 1. Инфраструктура, зависимости и миграция БД

- [ ] 1.1 Добавить env-переменные (`DATA_EXPORT_STORAGE_DIR`, `DATA_EXPORT_FILE_TTL_SECONDS=86400`, `DATA_EXPORT_DOWNLOAD_TOKEN_TTL_SECONDS=120`, `DATA_EXPORT_MAX_ACTIVE_JOBS=2`, `DATA_EXPORT_MAX_ARCHIVE_BYTES`) в `components/controller/src/config/config.ts` и `components/controller/.env-example`.
- [ ] 1.2 Создать SQL-миграцию таблицы `data_export_jobs` (`pnpm -F @coopenomics/controller schema:generate data-export-jobs`), зарегистрировать её в `src/infrastructure/database/migrations/index.ts`, прогнать `schema:check` и обновить `database.types.ts` (`schema:types`).
- [ ] 1.3 Добавить зависимости `exceljs`, `archiver` и `@types/archiver` в `components/controller/package.json`.

## 2. Права, уведомления, аудит и живая лента

- [ ] 2.1 Добавить право ядра `DataExport: ['manage']` исключительно для роли `chairman` в `components/controller/src/application/rights/core-rights.ts`.
- [ ] 2.2 Добавить email-only workflow `DataExportVerificationCode` (`id: 'kod-podtverzhdeniya-eksporta-dannykh'`) в `components/notifications/` (шаблон, локализация, экспорт в `Workflows`) и собрать `@coopenomics/notifications`.
- [ ] 2.3 Добавить `SecurityEventKind.DataExportRequested` в `components/controller/src/domain/auth-v2/security-events/security-event.types.ts` и словари локализации ядра.
- [ ] 2.4 Зарегистрировать `{ code: 'core', table: 'data_export_jobs', staff_only: true }` в `CORE_LOCAL_TABLES` (`components/controller/src/infrastructure/blockchain/chain-changes.service.ts`).
- [ ] 2.5 Добавить редактирование полей `challengeToken`, `code`, `downloadUrl` в `MutationLoggingInterceptor`.

## 3. Backend: ядро модуля `application/data-export/`

- [ ] 3.1 Создать перечисления (`DataExportSection`, `DataExportTableFormat`, `DataExportJobStatus`, `DataExportChallengeMethod`) с `registerEnumType` и GraphQL DTO в `components/controller/src/application/data-export/`.
- [ ] 3.2 Реализовать `DataExportJobKyselyRepository` (создание, переходы статусов и обновление прогресса с публикацией сигнала в `ChainChangesService`, пагинированный список по `coopname`, выборка `QUEUED`, поиск просроченных, сброс зависших `RUNNING`, подсчёт активных заданий).
- [ ] 3.3 Реализовать `DataExportChallengeService` (приоритет TOTP → EMAIL → fail-closed, Redis challenge с привязкой к параметрам выгрузки, счётчик попыток до 5, cooldown 60 с и лимит 5 отправок для EMAIL, атомарное потребление challenge).
- [ ] 3.4 Реализовать `DataExportArtifactStoreService` (каталог `DATA_EXPORT_STORAGE_DIR`, проверка свободного места через `statfs`, защита от path traversal, потоковый расчёт SHA-256, удаление файлов и очистка `.part` при старте).
- [ ] 3.5 Реализовать общие утилиты:
  - `spreadsheet-writer.util.ts` (потоковый `ExcelJS.stream.xlsx.WorkbookWriter`, UTF-8 BOM `;` CSV, защита `sanitizeSpreadsheetCell` от formula injection);
  - `sig-file-builder.util.ts` (сборка канонического `.coopsig` `SigFile v2.0`, `canonicalSignedAt`, санитизация имён папок/файлов под Windows/macOS/Linux);
  - `subject-name-cache.util.ts` (батчевый кэш ФИО/наименований по `username`).

## 4. Backend: экспортёры 7 разделов, упаковщик ZIP, воркер и API

- [ ] 4.1 Реализовать `participants.exporter.ts` (`01_Пайщики/`: 5 таблиц — сводная, физлица с паспортами, ИП, организации, платёжные реквизиты; чтение батчами из `users`, `factory_records`, `blockchain_deltas`).
- [ ] 4.2 Реализовать `documents.exporter.ts` (`02_Документы/`: табличный реестр с путями к файлам, потоковая выгрузка PDF из `factory_documents` с проверкой SHA-256, генерация `.coopsig` `SigFile v2.0`, раскладка по `Файлы/<ГГГГ>/<ГГГГ-ММ>/<пакет>/`, сборка `02_Документы/manifest.json` `PackageManifest v1.0`).
- [ ] 4.3 Реализовать `payments.exporter.ts` (`03_Платежи/`: таблица платежей + потоковая выгрузка приложенных чеков из `payment_files` / `MinioFileStorageAdapter` в `Чеки/`).
- [ ] 4.4 Реализовать `meets.exporter.ts` (`04_Общие_собрания/`: таблицы «Собрания» и «Вопросы повестки и итоги»).
- [ ] 4.5 Реализовать `expenses.exporter.ts` (`05_Расходы/`: 3 таблицы — записки, план, контрагенты + потоковая выгрузка приложенных файлов из `expense_files` / `MinioFileStorageAdapter` в `Файлы/`).
- [ ] 4.6 Реализовать `ledger.exporter.ts` (`06_Бухгалтерия/`: `LEDGER_ACCOUNTS` — счета, кошельки кооператива, кошельки пайщиков; `LEDGER_POSTINGS` — операции и двойные проводки батчами).
- [ ] 4.7 Реализовать `powers-and-branches.exporter.ts` (`07_Доверенности_и_участки/`: доверенности и кооперативные участки).
- [ ] 4.8 Реализовать `DataExportArchiveBuilderService` (потоковая упаковка в ZIP через `archiver` с `store` для PDF/изображений и `deflate` для таблиц/JSON/CSV/`.coopsig`, генерация `README.txt` и `export-manifest.json`).
- [ ] 4.9 Реализовать `DataExportWorkerService` (PostgreSQL advisory lock, немедленный запуск по событию + `@Interval(30_000)`, троттлинг обновлений прогресса, крон очистки просроченных через 24 часа `@Cron('*/15 * * * *')`, восстановление зависших `RUNNING` при старте).
- [ ] 4.10 Реализовать `DataExportService`, `DataExportResolver` (`dataExportConfig`, `dataExportJobs`, `requestDataExportChallenge`, `resendDataExportChallengeCode`, `confirmDataExport`, `issueDataExportDownloadToken`, `deleteDataExportJob`) и `DataExportDownloadController` (`GET /v1/data-export/download/:token` с `consumeSingleUse`, строгими заголовками безопасности, `X-Accel-Buffering: no`, стримингом и аудитом).
- [ ] 4.11 Подключить `DataExportModule` в `AppModule` и добавить локализацию всех ошибок и текстов контроллера.

## 5. SDK и генерация клиента

- [ ] 5.1 Пересобрать GraphQL-схему (`pnpm -F @coopenomics/controller run generate-schema`) и Zeus-клиент (`pnpm -F @coopenomics/controller run generate-client`).
- [ ] 5.2 Добавить селекторы, запросы (`Queries.DataExport.*`) и мутации (`Mutations.DataExport.*`) в `components/sdk/src/` и собрать `@coopenomics/sdk`.

## 6. Desktop UI: раздел «Экспорт данных» на Столе Председателя

- [ ] 6.1 Добавить маршрут `chairman-data-export` (`/:coopname/chairman/data-export`, `requires: 'DataExport:manage'`, Material-иконка `download`) в `components/desktop/extensions/chairman/install.ts` и локализацию в `components/desktop/extensions/chairman/i18n/ru.json`.
- [ ] 6.2 Реализовать API/model-слой `components/desktop/extensions/chairman/entities/DataExport/` со строгой типизацией через `IInput['data']` из `@coopenomics/sdk`.
- [ ] 6.3 Реализовать страницу `DataExportPage.vue` по канону `mono-canon` (`pug`, `PageHint`, `WalletCard` в `.wallet-grid`, `BaseBanner`, выбор 7 разделов с «Выбрать всё», флаги PDF+`.coopsig` и приложенных файлов, переключатель `Excel`/`CSV`, фильтр периода, `BaseTable` истории с живым прогрессом и кнопками «Скачать» / «Удалить файл», `EmptyState`, `useLiveReload`, мобильная адаптация `<= 600px`).
- [ ] 6.4 Реализовать диалог подтверждения `DataExportConfirmDialog.vue` (`BaseDialog`, поддержка TOTP и EMAIL с обратным отсчётом 60 с, без layout shift).

## 7. Тесты, реестр и приёмка

- [ ] 7.1 Написать модульные тесты контроллера: `DataExportChallengeService` (TOTP приоритет, EMAIL fallback, fail-closed, 5 попыток, single-use, cooldown), `spreadsheet-writer.util` (UTF-8 BOM CSV, экранирование formula injection, XLSX), `sig-file-builder.util` (совместимость `.coopsig` SigFile v2.0 и `canonicalSignedAt` с верификатором, санитизация путей), `documents.exporter` (раскладка пакетов, проверка `doc_hash`, обработка `PDF_MISSING`/`HASH_MISMATCH`), `DataExportDownloadController` (одноразовое скачивание, 410 на повтор, заголовки, path traversal), `DataExportService` (проверка владельца и статуса).
- [ ] 7.2 Завести запись фичи `data-export` в `test-registry/` и проверить гейты (`pnpm check`, `check-ui-canon`, `check-live-mirror`, `check-i18n`, `check-enum-literals`, `check-legacy-rights`, `analyze-cycles`).
- [ ] 7.3 Провести визуальную проверку страницы «Экспорт данных» на стенде (светлая и тёмная темы, десктоп и мобильная ширина) и открыть PR в ветку `dev`.
