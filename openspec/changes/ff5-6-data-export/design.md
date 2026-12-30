# Design: Экспорт базы данных и реестров кооператива (FF5-6)

## 1. Архитектурное размещение и границы модулей

Функциональность относится к ядру узла (работает напрямую с рабочей БД PostgreSQL кооператива, `TWO_FACTOR_VERIFIER`, `AuditService`, `SecurityEventNotificationService`, `ChainChangesService` и `NotificationService`), поэтому размещается в **ядре контроллера**:

- `components/controller/src/application/data-export/` — прикладной NestJS-модуль (`DataExportModule`), подключаемый в `AppModule`:
  - `enums/data-export.enums.ts` — перечисления (TypeScript `enum` + `registerEnumType`):
    - `DataExportMode`: `DATABASE_BACKUP`, `REGISTRY_EXPORT`
    - `DataExportFormat`: `PG_DUMP_CUSTOM`, `XLSX`, `CSV`
    - `DataExportRegistry`: `DOCUMENTS`, `PARTICIPANTS`, `PAYMENTS`, `MEETS`, `EXPENSES`, `LEDGER_ACCOUNTS`, `LEDGER_POSTINGS`
    - `DataExportJobStatus`: `QUEUED`, `RUNNING`, `READY`, `FAILED`, `EXPIRED`, `DELETED`
    - `DataExportChallengeMethod`: `TOTP`, `EMAIL`
  - `dto/` — GraphQL Input/Object DTO с описаниями на пользовательском языке (без техно-жаргона и без строковых литералов статусов)
  - `resolvers/data-export.resolver.ts` — GraphQL API под `@UseGuards(GqlJwtAuthGuard, RightsGuard)` и `@RequireRight('DataExport', 'manage')`
  - `controllers/data-export-download.controller.ts` — REST-эндпоинт `GET /v1/data-export/download/:token`
  - `services/`:
    - `data-export-challenge.service.ts` — step-up 2FA (TOTP + Email OTP в Redis)
    - `data-export.service.ts` — оркестрация создания/просмотра/удаления заданий и выдачи одноразовых ссылок
    - `data-export-worker.service.ts` — фоновый воркер под PostgreSQL advisory lock + очистка по TTL
    - `database-backup.exporter.ts` — потоковый запуск `pg_dump`
    - `registry-export.exporter.ts` — диспетчер выгрузки 7 реестров батчами в `.xlsx` / `.csv` / `.zip`
    - `exporters/*.exporter.ts` — по одному чистому читателю на реестр (или сгруппированы по домену) + общий helper форматирования (`spreadsheet-writer.util.ts` с защитой от formula injection — соблюдение DRY)
    - `data-export-artifact-store.service.ts` — работа с локальным временным каталогом `DATA_EXPORT_STORAGE_DIR` (сохранение, чтение потоком, подсчёт SHA-256, удаление, очистка осиротевших файлов)
  - `repositories/data-export-job.kysely-repository.ts` — Kysely-репозиторий для таблицы `data_export_jobs`

Новых циклических зависимостей и `forwardRef` не возникает: `DataExportModule` импортирует `AuthV2Module` (для `TWO_FACTOR_VERIFIER`, `AuditService`, `SecurityEventNotificationService`), `NotificationCenterModule`, `RedisModule`, `DatabaseModule`, `Ledger2Module` (или читает напрямую из `KYSELY` + `LEDGER2_STATE_PORT`).

## 2. Схема базы данных (миграция Kysely)

Создаётся новая миграция ядра `pnpm -F @coopenomics/controller schema:generate data-export-jobs` (регистрируется в `src/infrastructure/database/migrations/index.ts`, обновляется `database.types.ts` через `pnpm schema:types`):

Таблица `data_export_jobs`:
- `id` (`uuid`, PK, `gen_random_uuid()`)
- `coopname` (`varchar(64)`, NOT NULL)
- `created_by_username` (`varchar(64)`, NOT NULL)
- `created_by_user_id` (`varchar(64)`, NOT NULL)
- `mode` (`varchar(32)`, NOT NULL) — `DATABASE_BACKUP` | `REGISTRY_EXPORT`
- `format` (`varchar(32)`, NOT NULL) — `PG_DUMP_CUSTOM` | `XLSX` | `CSV`
- `registries` (`jsonb`, NOT NULL, default `'[]'::jsonb`) — массив `DataExportRegistry[]` (пустой для `DATABASE_BACKUP`)
- `date_from` (`timestamptz`, NULL) — опциональный фильтр периода
- `date_to` (`timestamptz`, NULL) — опциональный фильтр периода
- `verification_method` (`varchar(16)`, NOT NULL) — `TOTP` | `EMAIL`
- `status` (`varchar(16)`, NOT NULL) — `QUEUED` | `RUNNING` | `READY` | `FAILED` | `EXPIRED` | `DELETED`
- `progress_message` (`text`, NULL) — текущий этап подготовки (например, какой реестр выгружается)
- `file_name` (`varchar(255)`, NULL) — человекочитаемое имя файла для `Content-Disposition` (например, `voskhod-db-2026-12-30-1600.dump` или `voskhod-registries-2026-12-30-1600.zip`)
- `file_rel_path` (`varchar(512)`, NULL) — относительный путь внутри `DATA_EXPORT_STORAGE_DIR` (проверяется на path traversal!)
- `mime_type` (`varchar(128)`, NULL)
- `size_bytes` (`bigint`, NULL)
- `checksum_sha256` (`varchar(64)`, NULL)
- `row_counts` (`jsonb`, NULL) — сводка числа выгруженных строк по каждому реестру (`Record<string, number>`)
- `error_code` (`varchar(64)`, NULL)
- `error_message` (`text`, NULL)
- `download_count` (`integer`, NOT NULL, default `0`)
- `last_downloaded_at` (`timestamptz`, NULL)
- `started_at` (`timestamptz`, NULL)
- `completed_at` (`timestamptz`, NULL)
- `expires_at` (`timestamptz`, NULL)
- `created_at` (`timestamptz`, NOT NULL, default `now()`)
- `updated_at` (`timestamptz`, NOT NULL, default `now()`)

Индексы:
- `(coopname, created_at DESC)` — для пагинированного списка на странице экспорта;
- `(status, created_at ASC)` — для выборки очереди воркером;
- `(status, expires_at)` — для крона очистки просроченных файлов.

## 3. Права доступа и аудит

1. В `components/controller/src/application/rights/core-rights.ts`:
   - В ветку `chairman` добавляется право `DataExport: ['manage']`.
   - Ни одна другая роль (`account`, `participant`, `council`, `cashier`, `auditor`) это право не получает.
2. В `components/controller/src/domain/auth-v2/security-events/security-event.types.ts`:
   - Добавляется `SecurityEventKind.DataExportRequested = 'data_export_requested'` с локализованным заголовком в словаре контроллера.
3. При каждом подтверждённом запуске и каждом скачивании пишется запись в `AuditService` (`data_export.requested`, `data_export.downloaded`) с `subjectId`, `actor`, `ip` и метаданными выгрузки.
4. В `MutationLoggingInterceptor` (и логах) секретные поля (`code`, `challengeToken`, `downloadUrl`) маскируются как `[REDACTED]`.

## 4. Протокол Step-Up 2FA (TOTP / Email OTP)

Используем проверенный паттерн `LoginTwoFactorService`, адаптированный под подтверждение конкретной операции:

1. **Определение метода (`resolveMethod(user)`)**:
   - Если `await twoFactorVerifier.isEnabled(user.id)` → `DataExportChallengeMethod.TOTP`.
   - Иначе если `user.email && user.is_email_verified && user.subscriber_id` → `DataExportChallengeMethod.EMAIL`.
   - Иначе → метод недоступен (`DATA_EXPORT_VERIFICATION_UNAVAILABLE`, fail-closed).
2. **Хранение challenge в Redis**:
   - Ключ `data_export:challenge:<token>` (32 байта `randomBytes`, hex), TTL 600 секунд.
   - Полезная нагрузка JSON: `{ userId, username, coopname, mode, format, registries, dateFrom, dateTo, method, emailCodeHash, emailSendCount, createdAt }`.
   - Отдельные счётчики в Redis:
     - `data_export:challenge:attempts:<token>` — атомарный инкремент; при `>= 5` challenge немедленно удаляется;
     - `data_export:challenge:resend:<token>` — cooldown 60 секунд; максимум 5 отправок на один challenge.
3. **Шаблон уведомления `@coopenomics/notifications`**:
   - Новый email-only workflow `DataExportVerificationCode` (`id: 'kod-podtverzhdeniya-eksporta-dannykh'`), payload `{ code, scopeLabel, ttl }`, тексты в `components/notifications/src/i18n/ru.json` (и `en.json` при наличии).
   - В не-production окружениях код печатается в лог контроллера для удобства разработки и тестирования; в `production` — никогда.
4. **Атомарность подтверждения**:
   - После успешной проверки кода (`TWO_FACTOR_VERIFIER.verify` для TOTP или `timingSafeEqual(sha256(code), emailCodeHash)` для EMAIL) ключ challenge атомарно удаляется из Redis (`consumeSingleUse` / `del` с проверкой возврата `1`), чтобы параллельный повторный запрос с тем же токеном не создал два задания.

## 5. Полная резервная копия PostgreSQL (`DATABASE_BACKUP`)

### Совместимость `pg_dump` в Docker

На стендах и узлах работает `postgres:18`, а базовый образ контроллера `node:22-slim` основан на Debian 12 (bookworm), где штатный `postgresql-client` — версии 15 (несовместим с сервером 18).

**Решение**: в `Dockerfile` (stage `runtime`) и `components/controller/Dockerfile` устанавливается официальный пакет `postgresql-client-18` из репозитория PGDG (`apt.postgresql.org`, только клиентская часть без сервера, ~15 МБ), с проверкой `pg_dump --version` на этапе сборки образа.

### Безопасный запуск `pg_dump`

- Выполняется через `spawn('pg_dump', args, { env: { ...process.env, PGPASSWORD: config.postgres.password }, shell: false, stdio: ['ignore', 'ignore', 'pipe'] })`.
- Аргументы:
  - `--format=custom`
  - `--compress=6`
  - `--no-owner`
  - `--no-acl`
  - `--lock-wait-timeout=10000`
  - `--exclude-table-data=public.tokens` (не выгружаем активные refresh-токены сессий; схема таблицы сохраняется)
  - `-h <host>`, `-p <port>`, `-U <username>`, `-d <database>`
  - `-f <tmpFilePath>`
- Ограничение времени выполнения: настраиваемый таймаут `DATA_EXPORT_PG_DUMP_TIMEOUT_MS` (по умолчанию 15 минут = `900000`), по истечении процесс завершается `SIGTERM` → `SIGKILL`.
- Запись сначала идёт в `<file>.part`, затем атомарно переименовывается в финальный файл, считается SHA-256 потоком (`fs.createReadStream` → `crypto.createHash('sha256')`).
- При ошибке `stderr` санитизируется (убираются потенциальные пароли/строки подключения) и сохраняется в `error_message` (урезанным до 500 символов).

## 6. Выгрузка 7 реестров кооператива (`REGISTRY_EXPORT`)

Все запросы к БД выполняются батчами (`BATCH_SIZE = 500`) по курсору/ID (никаких `SELECT *` без `LIMIT`, правило без полного перебора с OOM). Для разрешения ФИО субъектов используется кэш `Map<string, string>` в рамках одного задания (загружаемый батчами `WHERE username IN (...)`).

| Реестр | Источники в PostgreSQL | Листы / CSV-файлы | Период (`dateFrom`/`dateTo`) |
|---|---|---|---|
| `DOCUMENTS` | `signed_documents` (`coopname`) | `documents` («Документы») | по `COALESCE(signed_at, document_created_at, created_at)` |
| `PARTICIPANTS` | `users` + актуальные версии `factory_records` (`individuals`, `organizations`, `entrepreneurs`, `deleted = false`) + актуальные дельты `soviet::participants` | `participants` («Пайщики») | по `joined_at` / `created_at` (если задан) |
| `PAYMENTS` | `payments` (`coopname`) | `payments` («Платежи») | по `created_at` |
| `MEETS` | `meet_pre` + `meet_processed` + актуальные дельты `meet::meets` (`coopname`) | `meets` («Общие собрания») | по `open_at` / `created_at` |
| `EXPENSES` | `expense_proposals`, `expense_plans`, `expense_counterparties` (`coopname`) | 3 таблицы: `expense_proposals` («Служебные записки»), `expense_plans` («План расходов»), `expense_counterparties` («Контрагенты») | по `created_at` (кроме справочника контрагентов — выгружается целиком) |
| `LEDGER_ACCOUNTS` | `LEDGER2_STATE_PORT.getAccounts`, `getWallets` + `program_wallets` (`coopname`) | 3 таблицы: `ledger_accounts` («Бухгалтерские счета»), `ledger_wallets` («Кошельки кооператива»), `program_wallets` («Кошельки пайщиков») | снимок текущего состояния (период не применяется) |
| `LEDGER_POSTINGS` | `LEDGER2_STATE_PORT.getHistory` (постранично) + `LEDGER2_STATE_PORT.getPostings` (постранично) | 2 таблицы: `ledger_operations` («Операции»), `ledger_postings` («Проводки») | по `createdAt` |

### Форматы вывода и упаковка

- **Новые зависимости в `components/controller/package.json`**: `exceljs` и `archiver` (+ `@types/archiver`).
- **Формат `XLSX`**:
  - Выбран 1 реестр → одиночный файл `<coopname>-<registry>-<YYYYMMDD-HHmm>.xlsx` (через `ExcelJS.stream.xlsx.WorkbookWriter`).
  - Выбрано >1 реестра → `<coopname>-registries-<YYYYMMDD-HHmm>.zip` со стриминговой упаковкой отдельного `.xlsx` файла на каждый реестр.
- **Формат `CSV`**:
  - Кодировка UTF-8 с BOM (`\uFEFF`), разделитель `;`, RFC 4180 экранирование кавычек и переводов строк.
  - Выбран 1 однотабличный реестр (`DOCUMENTS`, `PARTICIPANTS`, `PAYMENTS`, `MEETS`) → одиночный файл `.csv`.
  - Выбран составной реестр (`EXPENSES`, `LEDGER_ACCOUNTS`, `LEDGER_POSTINGS`) или >1 реестра → `.zip`-архив с отдельным `.csv` на каждую таблицу.
- **Защита от CSV/Formula Injection**:
  - Общий helper `sanitizeSpreadsheetCell(value: unknown, isNumeric?: boolean)`: если значение — строка (не числовая колонка) и начинается с `=`, `+`, `-`, `@`, `\t`, `\r`, добавляется ведущий символ `'`.

## 7. Фоновый воркер, временное хранилище и потоковая отдача

1. **PostgreSQL advisory lock**:
   - Воркер берёт `pg_try_advisory_lock(hashtext('data_export_worker:' || coopname))` на отдельном соединении пула, чтобы одновременно обрабатывалось строго 1 задание кооператива (в том числе при 2 репликах во время blue-green деплоя).
   - Триггер запуска: мгновенно после `confirmDataExport` через `EventEmitter2` (`data-export.job.queued`) + страховочный `@Interval(30_000)` + очистка просроченных файлов `@Cron('*/15 * * * *')`.
   - На `OnModuleInit`: перевод зависших `RUNNING` в `FAILED` (`DATA_EXPORT_INTERRUPTED_BY_RESTART`) и очистка осиротевших `.part`-файлов в `DATA_EXPORT_STORAGE_DIR`.
2. **Конфигурация окружения** (`components/controller/src/config/config.ts` и `.env-example`):
   - `DATA_EXPORT_STORAGE_DIR` (default: `path.join(os.tmpdir(), 'coop-data-exports')`)
   - `DATA_EXPORT_FILE_TTL_SECONDS` (default: `3600` — 1 час)
   - `DATA_EXPORT_DOWNLOAD_TOKEN_TTL_SECONDS` (default: `120` — 2 минуты)
   - `DATA_EXPORT_PG_DUMP_TIMEOUT_MS` (default: `900000` — 15 минут)
   - `DATA_EXPORT_MAX_ACTIVE_JOBS` (default: `3` — не более 3 незавершённых заданий в очереди)
3. **Одноразовая ссылка скачивания**:
   - Мутация `issueDataExportDownloadToken(jobId)` проверяет право `DataExport:manage`, совпадение `job.created_by_username === currentUser.username`, статус `READY`, неистёкший `expires_at` и физическое наличие файла.
   - Генерирует 32-байтный hex-токен, сохраняет в Redis ключ `data_export:dl:<sha256(token)>` со значением `{ jobId, username, coopname }` и TTL 120 секунд, возвращает `{ url: "${config.backend_url}/v1/data-export/download/${token}", expiresSeconds: 120 }`.
   - `DataExportDownloadController` (`GET /v1/data-export/download/:token`):
     - Проверяет формат токена (`/^[a-f0-9]{64}$/`), атомарно потребляет запись через `redis.consumeSingleUse(key)`.
     - Загружает задание из БД, проверяет `status === READY`, `expires_at > now` и валидность пути внутри `DATA_EXPORT_STORAGE_DIR` (`path.resolve` + prefix check).
     - Устанавливает заголовки: `Content-Type`, `Content-Disposition: attachment; filename="..."; filename*=UTF-8''...`, `Content-Length`, `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `X-Accel-Buffering: no`, `Referrer-Policy: no-referrer`.
     - Отдаёт файл через `fs.createReadStream(fullPath).pipe(res)`, обновляет `download_count`, `last_downloaded_at` и пишет аудит.
4. **Живые обновления (`ChainChangesService`)**:
   - В `CORE_LOCAL_TABLES` добавляется `{ code: 'core', table: 'data_export_jobs', staff_only: true }`.
   - При каждом переходе статуса задания (`QUEUED`, `RUNNING`, `READY`, `FAILED`, `EXPIRED`, `DELETED`) репозиторий/воркер вызывает `chainChanges.publishLocal('core', 'data_export_jobs', job.id)` (если не срабатывает автоматически через Kysely-шлюз).

## 8. Интерфейс Desktop UI (Стол Председателя)

Строго по канону `mono-canon` (`pug`, `@coopenomics/ui-kit`, без сырых hex/px, без FontAwesome, i18n в `components/desktop/extensions/chairman/i18n/ru.json`):

- **Маршрут**: `/:coopname/chairman/data-export` (`name: 'chairman-data-export'`, `icon: 'download'`, `requires: 'DataExport:manage'`, `agreements: agreementsBase`, `requiresAuth: true`) в `components/desktop/extensions/chairman/install.ts`.
- **Страница**: `components/desktop/extensions/chairman/pages/DataExportPage/ui/DataExportPage.vue`:
  1. Закрываемая подсказка `PageHint` (`storage-key='chairman:data-export:hint-dismissed'`) — короткое пояснение о двух режимах и сроке хранения временных файлов.
  2. Сводка состояния (`.wallet-grid` с `WalletCard` с `symbol=''`): способ подтверждения (Приложение-аутентификатор / Электронная почта / Не настроен), готовых файлов к скачиванию, всего выгрузок.
  3. Баннер `BaseBanner` (warning), если `verificationAvailable === false`, со ссылкой на страницу настроек профиля для подтверждения почты или подключения 2FA.
  4. Два блока действий (два `BaseCard`, на мобильном `<= 768px` в колонку):
     - **Карточка «Полная резервная копия базы данных»**: описание формата `.dump` (`pg_restore`), предупреждение о наличии ПДн и зашифрованных ключей узла, кнопка `BaseButton` «Создать копию базы данных» (дизейблится при активном дампе или недоступности `pg_dump` / 2FA).
     - **Карточка «Выгрузка реестров кооператива»**: чекбоксы 7 реестров (`BaseCheckbox`) + кнопка «Выбрать все / Снять выбор», переключатель формата (`Excel (.xlsx)` / `CSV`), опциональные даты периода «С» / «По» (`BaseInput` type date с `reserve-hint-space`), кнопка `BaseButton` «Выгрузить выбранные реестры».
  5. **История выгрузок (`BaseCard` + `BaseTable`)**: колонки «Дата», «Тип и состав», «Формат», «Статус» (`BaseChip`), «Размер», «Доступен до», «Действия» (`Скачать` / `Удалить файл`). На мобильном (`<= 600px`) кнопки перестраиваются в два яруса. При пустой истории — `EmptyState`.
  6. **Диалог подтверждения (`DataExportConfirmDialog.vue` на `BaseDialog`)**: показывает сводку запускаемой выгрузки, канал подтверждения (TOTP или маскированный email), поле ввода 6-значного кода, кнопку повторной отправки письма с обратным отсчётом (для `EMAIL`), кнопки «Отмена» и «Подтвердить и запустить».
  7. **Живые обновления**: `useLiveReload([{ code: 'core', table: 'data_export_jobs' }], reloadJobs)` — автоматическое обновление статуса задания до «Готов» без таймеров `setInterval` и без перезагрузки страницы.
  8. **Скачивание**: при клике «Скачать» вызывается `Mutations.DataExport.IssueDownloadToken`, после чего браузер запускает скачивание по полученной временной ссылке (через скрытый элемент `<a :href="url" rel="noopener noreferrer">` с программным кликом, без открытия лишних окон браузера).

## 9. Гейты и проверка качества

- `scripts/check-schema-migrations.mjs` — таблица `data_export_jobs` добавляется строго миграцией + обновляется `database.types.ts`.
- `scripts/check-enum-literals.mjs` — все статусы/режимы/форматы/реестры строго через TypeScript `enum`.
- `scripts/check-legacy-rights.mjs` — используется только `@RequireRight('DataExport', 'manage')`.
- `scripts/check-ui-canon.mjs` & `scripts/check-vue-pug.mjs` — только `pug`, обёртки `@coopenomics/ui-kit`, токены `--p-*`, Material Icons.
- `scripts/check-live-mirror.mjs` — `useLiveReload` подключён к таблице `data_export_jobs`.
- `scripts/check-i18n.mjs` — все пользовательские строки на сервере и столе вынесены в i18n-словари.
- `scripts/analyze-cycles.mjs` — 0 `forwardRef`.
- `scripts/check-registry.mjs` — завести фичу `data-export` в `test-registry/` с тест-кейсами.
