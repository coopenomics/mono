# Design: Экспорт реестров и подписанных документов кооператива (FF5-6)

## 1. Архитектурное размещение и границы модулей

Экспорт работает с ключевыми таблицами ядра (`users`, `factory_records`, `signed_documents`, `factory_documents`, `payments`, `payment_files`, `meet_pre`, `meet_processed`, `expense_*`, `blockchain_deltas`, `program_wallets`, `powers_of_attorney`), `LEDGER2_STATE_PORT`, `MinioFileStorageAdapter`, `TWO_FACTOR_VERIFIER`, `AuditService`, `SecurityEventNotificationService`, `NotificationService` и `ChainChangesService`. Поэтому модуль размещается в **ядре контроллера**:

```
components/controller/src/application/data-export/
├── data-export.module.ts
├── enums/
│   └── data-export.enums.ts          # DataExportSection, DataExportTableFormat, DataExportJobStatus, DataExportChallengeMethod
├── dto/
│   ├── data-export-config.dto.ts
│   ├── data-export-challenge.dto.ts
│   ├── data-export-job.dto.ts
│   ├── request-data-export-challenge.input.ts
│   ├── confirm-data-export.input.ts
│   └── data-export-download-token.dto.ts
├── resolvers/
│   └── data-export.resolver.ts       # GraphQL API (@UseGuards(GqlJwtAuthGuard, RightsGuard), @RequireRight('DataExport', 'manage'))
├── controllers/
│   └── data-export-download.controller.ts  # GET /v1/data-export/download/:token
├── repositories/
│   └── data-export-job.kysely-repository.ts
└── services/
    ├── data-export-challenge.service.ts    # Step-up 2FA (TOTP приоритет, иначе Email OTP)
    ├── data-export.service.ts              # Оркестрация, выдача одноразовых ссылок, удаление
    ├── data-export-worker.service.ts       # Очередь под PG advisory lock, прогресс, крон очистки (24 ч)
    ├── data-export-artifact-store.service.ts # Временный каталог, SHA-256, проверка свободного места, path traversal guard
    ├── data-export-archive-builder.service.ts # Сборка ZIP через archiver + README.txt + export-manifest.json
    ├── utils/
    │   ├── spreadsheet-writer.util.ts      # Потоковый ExcelJS WorkbookWriter + UTF-8 BOM CSV + защита от formula injection
    │   ├── sig-file-builder.util.ts        # Каноническая сборка SigFile v2.0 (.coopsig) и санитизация имён/путей
    │   └── subject-name-cache.util.ts      # Батчевый кэш ФИО/наименований субъектов в рамках задания
    └── exporters/
        ├── participants.exporter.ts        # 01_Пайщики/
        ├── documents.exporter.ts           # 02_Документы/ (таблица + PDF + .coopsig + manifest.json)
        ├── payments.exporter.ts            # 03_Платежи/ (таблица + Чеки/ из payment_files)
        ├── meets.exporter.ts               # 04_Общие_собрания/
        ├── expenses.exporter.ts            # 05_Расходы/ (3 таблицы + Файлы/ из expense_files)
        ├── ledger.exporter.ts              # 06_Бухгалтерия/ (счета/кошельки + операции/проводки)
        └── powers-and-branches.exporter.ts # 07_Доверенности_и_участки/
```

Новых циклических зависимостей и `forwardRef` не возникает. Изменение `Dockerfile` и установка `pg_dump` не требуются (полный дамп БД исключён из скоупа по решению владельца).

## 2. Схема базы данных (миграция Kysely)

Создаётся миграция ядра `pnpm -F @coopenomics/controller schema:generate data-export-jobs` (добавляется в `src/infrastructure/database/migrations/index.ts`, типы обновляются командой `pnpm schema:types`).

Таблица `data_export_jobs`:
- `id` (`uuid`, PK, `gen_random_uuid()`)
- `coopname` (`varchar(64)`, NOT NULL)
- `created_by_username` (`varchar(64)`, NOT NULL)
- `created_by_user_id` (`varchar(64)`, NOT NULL)
- `sections` (`jsonb`, NOT NULL, default `'[]'::jsonb`) — массив `DataExportSection[]`
- `table_format` (`varchar(16)`, NOT NULL) — `XLSX` | `CSV`
- `include_document_files` (`boolean`, NOT NULL, default `true`) — выгружать ли бинарные PDF и `.coopsig`
- `include_attachments` (`boolean`, NOT NULL, default `true`) — выгружать ли приложенные чеки платежей и файлы расходов из MinIO
- `date_from` (`timestamptz`, NULL)
- `date_to` (`timestamptz`, NULL)
- `verification_method` (`varchar(16)`, NOT NULL) — `TOTP` | `EMAIL`
- `status` (`varchar(16)`, NOT NULL) — `QUEUED` | `RUNNING` | `READY` | `FAILED` | `EXPIRED` | `DELETED`
- `progress_percent` (`integer`, NOT NULL, default `0`) — 0..100
- `progress_message` (`text`, NULL) — текущий шаг («Документы: 450 из 1200 PDF...»)
- `file_name` (`varchar(255)`, NULL) — например `voskhod-export-2026-12-30-1630.zip`
- `file_rel_path` (`varchar(512)`, NULL) — относительный путь внутри `DATA_EXPORT_STORAGE_DIR`
- `mime_type` (`varchar(128)`, NULL) — `application/zip`
- `size_bytes` (`bigint`, NULL)
- `checksum_sha256` (`varchar(64)`, NULL)
- `summary` (`jsonb`, NULL) — сводка `{ rowCounts: Record<string, number>, pdfCount: number, attachmentCount: number, warningCount: number }`
- `error_code` (`varchar(64)`, NULL)
- `error_message` (`text`, NULL)
- `download_count` (`integer`, NOT NULL, default `0`)
- `last_downloaded_at` (`timestamptz`, NULL)
- `started_at` (`timestamptz`, NULL)
- `completed_at` (`timestamptz`, NULL)
- `expires_at` (`timestamptz`, NULL) — `completed_at + 24 часа`
- `created_at` (`timestamptz`, NOT NULL, default `now()`)
- `updated_at` (`timestamptz`, NOT NULL, default `now()`)

Индексы:
- `(coopname, created_at DESC)` — история выгрузок на странице;
- `(status, created_at ASC)` — очередь воркера;
- `(status, expires_at)` — крон очистки просроченных файлов.

## 3. Права, аудит, уведомления и редактирование логов

1. **`coreRightsTable`** (`components/controller/src/application/rights/core-rights.ts`):
   - В ветку `chairman` добавляется `DataExport: ['manage']`.
2. **Уведомление кода подтверждения** (`components/notifications/`):
   - Новый email-only workflow `DataExportVerificationCode` (`id: 'kod-podtverzhdeniya-eksporta-dannykh'`), payload `{ code, scopeLabel, ttl }`.
   - Тексты добавляются в `components/notifications/src/i18n/ru.json` (и `en.json` при наличии).
3. **Уведомление безопасности**:
   - `SecurityEventKind.DataExportRequested = 'data_export_requested'` в `security-event.types.ts` + локализация заголовка.
4. **Аудит**:
   - `AuditService.record`: события `data_export.requested` (при подтверждении запуска) и `data_export.downloaded` (при скачивании файла) с `subjectId`, `actor`, `ip`, `jobId`, `sections`.
5. **Маскирование секретов**:
   - В `MutationLoggingInterceptor` поля `challengeToken`, `code`, `downloadUrl` заменяются на `[REDACTED]`.

## 4. Протокол Step-Up 2FA (`DataExportChallengeService`)

1. **Выбор канала**:
   - `await twoFactorVerifier.isEnabled(user.id)` → `DataExportChallengeMethod.TOTP`.
   - Иначе если `user.email && user.is_email_verified && user.subscriber_id` → `DataExportChallengeMethod.EMAIL`.
   - Иначе → ошибка `DATA_EXPORT_VERIFICATION_UNAVAILABLE` (fail-closed).
2. **Состояние в Redis**:
   - Ключ `data_export:challenge:<token>` (32 байта `randomBytes` hex), TTL 600 с.
   - Хранит `userId`, `username`, `coopname`, все параметры выгрузки (`sections`, `tableFormat`, `includeDocumentFiles`, `includeAttachments`, `dateFrom`, `dateTo`), `method`, `emailCodeHash`, `emailSendCount`.
   - Привязка параметров к challenge исключает подмену состава выгрузки после ввода кода.
3. **Анти-перебор и одноразовость**:
   - `data_export:challenge:attempts:<token>` — атомарный инкремент; на 5-й ошибке challenge удаляется (`DATA_EXPORT_CHALLENGE_TOO_MANY_ATTEMPTS`).
   - `data_export:challenge:resend:<token>` — cooldown 60 с; максимум 5 писем на challenge.
   - При успешной проверке challenge удаляется атомарно до создания `data_export_jobs`.
   - В не-production окружении email-код печатается в лог контроллера для отладки; в `production` — никогда.

## 5. Точная структура архива и спецификация всех 7 экспортёров

Все таблицы читаются из PostgreSQL батчами (`BATCH_SIZE = 500`) и пишутся потоково на диск во временный файл перед добавлением в ZIP, либо напрямую в поток `archiver`.

### Общая структура ZIP-архива

```
<coopname>-export-<YYYYMMDD-HHmm>.zip
├── README.txt
├── export-manifest.json
├── 01_Пайщики/
│   └── Реестр_пайщиков.xlsx  (или participants_summary.csv, individuals.csv, entrepreneurs.csv, organizations.csv, payment_methods.csv)
├── 02_Документы/
│   ├── Реестр_документов.xlsx  (или documents.csv)
│   ├── manifest.json           (PackageManifest v1.0 для Локального верификатора)
│   └── Файлы/
│       └── <ГГГГ>/<ГГГГ-ММ>/<ГГГГ-ММ-ДД>_<Название>_<username>_<pkg8>/
│           ├── 01_<Название>_<hash10>_<Фамилия>.pdf
│           ├── 01_<Название>_<hash10>_<Фамилия>.coopsig
│           ├── 02_<Название>_<hash10>_<Фамилия>.pdf
│           └── 02_<Название>_<hash10>_<Фамилия>.coopsig
├── 03_Платежи/
│   ├── Реестр_платежей.xlsx  (или payments.csv)
│   └── Чеки/
│       └── <ГГГГ-ММ>/<paymentHash8>_<fileId>_<имя_файла>
├── 04_Общие_собрания/
│   └── Реестр_общих_собраний.xlsx  (или meets.csv, meet_agenda_results.csv)
├── 05_Расходы/
│   ├── Реестр_расходов.xlsx  (или expense_proposals.csv, expense_plans.csv, expense_counterparties.csv)
│   └── Файлы/
│       └── <proposalHash8>/<kind>_<fileId>_<имя_файла>
├── 06_Бухгалтерия/
│   ├── Счета_и_кошельки.xlsx  (или ledger_accounts.csv, ledger_wallets.csv, program_wallets.csv)
│   └── Операции_и_проводки.xlsx  (или ledger_operations.csv, ledger_postings.csv)
└── 07_Доверенности_и_участки/
    └── Доверенности_и_участки.xlsx  (или powers_of_attorney.csv, branches.csv)
```

### Детализация по каждому экспортёру

1. **`participants.exporter.ts` (`01_Пайщики/`)**:
   - Читает `users` батчами по `id`.
   - Для каждого батча `username[]` догружает:
     - актуальные записи `factory_records` (`deleted = false`, последняя версия по `COALESCE(block_num, 0) DESC, id DESC` для каждого `payload->>'username'`) в коллекциях `individuals`, `entrepreneurs`, `organizations`, `paymentMethods`;
     - актуальные строки `soviet::participants` из `blockchain_deltas` (`present = true`, последняя по `block_num` для каждого `primary_key`) — статус в цепи (`accepted` / `blocked` / `exited`), участок (`braname`), `type`, `created_at`.
   - Листы/таблицы:
     - **Все пайщики**: `username`, `Тип субъекта`, `ФИО / наименование`, `Роль`, `Статус в узле`, `Статус в цепи`, `Участок`, `Email`, `Email подтверждён`, `Телефон`, `ИНН`, `ОГРН / ОГРНИП`, `Адрес`, `Дата вступления`, `Создан`, `Публичный ключ`, `Реферер`.
     - **Физические лица**: `username`, `Фамилия`, `Имя`, `Отчество`, `Дата рождения`, `Телефон`, `Email`, `Адрес`, `Паспорт серия`, `Паспорт номер`, `Кем выдан`, `Дата выдачи`, `Код подразделения`, `Статус`, `Дата вступления`.
     - **ИП**: `username`, `Фамилия`, `Имя`, `Отчество`, `Дата рождения`, `ИНН`, `ОГРНИП`, `Страна`, `Город`, `Адрес`, `Телефон`, `Email`, `Статус`, `Дата вступления`.
     - **Организации**: `username`, `Тип`, `Краткое наименование`, `Полное наименование`, `ИНН`, `ОГРН`, `КПП`, `Представитель (ФИО)`, `Должность`, `Основание`, `Страна`, `Город`, `Юридический адрес`, `Фактический адрес`, `Телефон`, `Email`, `Статус`, `Дата вступления`.
     - **Платёжные реквизиты**: `username`, `ID метода`, `Тип`, `Наименование / банк`, `Реквизиты`.

2. **`documents.exporter.ts` (`02_Документы/`)**:
   - Читает `signed_documents` (`coopname`, опциональный период по `COALESCE(signed_at, document_created_at, created_at)`) батчами по 50 строк, упорядоченными по `package_signed_at ASC, package ASC, role ASC, id ASC`.
   - Из каждой строки извлекает подписанный документ (`document` из `document_aggregate` — поддерживаются все роли: `statement`, `decision`, `act`, `agreement`, `link`; при составном агрегате извлекаются все документы пакета с дедупликацией по `doc_hash + hash`).
   - При `includeDocumentFiles = true`:
     - Читает `binary` (`BYTEA`) из `factory_documents` по `hash = doc_hash` (с приоритетом точного `block_num = meta.block_num`, затем последней версии — точно как `DocumentAggregator.getDocumentByHash`), строго по одному документу за раз.
     - Сверяет `SHA-256(binary)` с `doc.doc_hash` (case-insensitive).
     - Строит канонический JSON **`.coopsig`** (`SigFile v2.0` через `sig-file-builder.util.ts`):
       - `v: '2.0'`
       - `canonicalization: Cooperative.Document.canonicalizationForVersion(doc.version)`
       - `algorithm: { name: 'ecdsa-secp256k1', oid: '1.3.132.0.10' }`
       - `hash: { name: 'sha256', oid: '2.16.840.1.101.3.4.2.1' }`
       - `content: { filename: pdfName, mime: 'application/pdf' }`
       - `canonical: { doc_hash, meta_hash, hash }` (регистр сохраняется байт-в-байт!)
       - `meta: doc.meta ?? {}`
       - `signatures`: массив с `public_key`, `signature`, `signed_at` (`canonicalSignedAt` — без миллисекунд и `Z`), `signed_hash`, `signer_certificate` (из агрегата или `UserCertificateDomainService`), `issuer_signature: null`.
     - Помещает PDF (`store: true`) и `.coopsig` (`deflate`) в `02_Документы/Файлы/<ГГГГ>/<ГГГГ-ММ>/<папка-пакета>/`.
     - Ограничивает длину имени папки (<= 80 символов) и имени файла (<= 90 символов), санитизирует символы `<>:"/\|?*` и управляющие символы (совместимость с Windows/macOS/Linux).
     - Записывает тройку `{ name, document: "Файлы/...", signature: "Файлы/..." }` в `02_Документы/manifest.json` (`PackageManifest v1.0`).
   - В таблицу `Реестр_документов` пишет: `Дата подписи`, `Дата создания`, `Код шаблона (registry_id)`, `Наименование`, `Роль`, `Статус`, `Номер протокола`, `Пайщик (username)`, `ФИО / наименование`, `Подписанты`, `Хэш документа`, `Хэш PDF (doc_hash)`, `Хэш пакета`, `Блок`, `Путь к PDF`, `Путь к подписи (.coopsig)`, `Статус файла`.

3. **`payments.exporter.ts` (`03_Платежи/`)**:
   - Батчами читает `payments` (`coopname`, опциональный период по `created_at`) + связанные записи `payment_files` по `payment_hash`.
   - При `includeAttachments = true` и настроенном `MinioFileStorageAdapter` потоково читает каждый объект через `fetchObjectForReadProxy(physicalKey)` (`gateway-files/<storage_key>`) и добавляет в `03_Платежи/Чеки/<ГГГГ-ММ>/<hash8>_<fileId>_<safeName>` (`store: true` для PDF/изображений).
   - Ошибки отсутствия объекта или недоступности MinIO записываются в `warnings` манифеста, экспорт продолжается.

4. **`meets.exporter.ts` (`04_Общие_собрания/`)**:
   - Читает `meet_pre` + `meet_processed` + актуальные дельты `meet::meets` (`blockchain_deltas`, `coopname`, опциональный период по `open_at`).
   - Лист 1 «Собрания» — метаданные собрания, должностные лица (с ФИО), кворум, бюллетени, статус.
   - Лист 2 «Вопросы повестки и итоги» — построчная развёртка `agenda` и `results`.

5. **`expenses.exporter.ts` (`05_Расходы/`)**:
   - Читает батчами `expense_proposals` (период по `created_at`), `expense_plans` (период по `created_at`), `expense_counterparties` (справочник целиком) и `expense_files`.
   - При `includeAttachments = true` и настроенном `MinioFileStorageAdapter` потоково добавляет файлы из `expenses-files/<storage_key>` в `05_Расходы/Файлы/<proposalHash8>/<kind>_<fileId>_<safeName>`.

6. **`ledger.exporter.ts` (`06_Бухгалтерия/`)**:
   - `LEDGER_ACCOUNTS`: `LEDGER2_STATE_PORT.getAccounts(coopname)`, `getWallets(coopname)` и батчами `program_wallets` (`coopname`, `present = true`).
   - `LEDGER_POSTINGS`: постраничное чтение `LEDGER2_STATE_PORT.getHistory` (limit 500) и `getPostings` (limit 500) с опциональным периодом по `createdAt`.

7. **`powers-and-branches.exporter.ts` (`07_Доверенности_и_участки/`)**:
   - Батчами `powers_of_attorney` (`coopname`) и актуальные дельты `branch::branches` из `blockchain_deltas`.

### Защита от CSV/Formula Injection и потоковая запись

- Общий helper `spreadsheet-writer.util.ts`:
  - `sanitizeSpreadsheetCell(value, isNumeric)` — для нечисловых строк, начинающихся с `=`, `+`, `-`, `@`, `\t`, `\r`, добавляет ведущий `'`.
  - Для `XLSX`: `ExcelJS.stream.xlsx.WorkbookWriter` пишет книгу во временный файл, затем файл добавляется потоком в ZIP и удаляется; в конце каждого листа вызывается `worksheet.commit()`.
  - Для `CSV`: потоковая запись UTF-8 BOM `\uFEFF` + строки с разделителем `;` и RFC 4180 экранированием кавычек.
- Для `archiver`: опция `zlib: { level: 6 }` по умолчанию, но для `.pdf`, `.jpg`, `.jpeg`, `.png`, `.webp`, `.heic` передаётся `{ store: true }`.

## 6. Фоновый воркер, хранилище на 24 часа и одноразовая ссылка

1. **Конфигурация окружения** (`config.ts` + `components/controller/.env-example`):
   - `DATA_EXPORT_STORAGE_DIR` — каталог временных архивов (default: `path.join(os.tmpdir(), 'coop-data-exports')`)
   - `DATA_EXPORT_FILE_TTL_SECONDS` — время хранения готового архива (default: `86400` — **24 часа**)
   - `DATA_EXPORT_DOWNLOAD_TOKEN_TTL_SECONDS` — время жизни одноразового токена скачивания (default: `120` — 2 минуты)
   - `DATA_EXPORT_MAX_ACTIVE_JOBS` — максимум незавершённых заданий в очереди на кооператив (default: `2`)
   - `DATA_EXPORT_MAX_ARCHIVE_BYTES` — верхний предел размера архива (default: `10737418240` — 10 ГБ)
2. **Воркер (`DataExportWorkerService`)**:
   - PostgreSQL advisory lock `pg_try_advisory_lock(hashtext('data_export_worker:' || coopname))` гарантирует последовательное выполнение заданий даже при 2 репликах.
   - Перед сборкой проверяет свободное место (`fs.promises.statfs`) — при свободном месте меньше 512 МБ задание переходит в `FAILED` с `DATA_EXPORT_INSUFFICIENT_DISK_SPACE`.
   - Запуск: мгновенно по событию `data-export.job.queued` + страховочный `@Interval(30_000)`.
   - Очистка просроченных файлов (`expires_at <= now()`): `@Cron('*/15 * * * *')` — удаляет файл с диска и переводит статус в `EXPIRED`.
   - На `OnModuleInit`: переводит зависшие `RUNNING` в `FAILED` (`DATA_EXPORT_INTERRUPTED_BY_RESTART`) и удаляет `.part`-файлы.
3. **Одноразовая ссылка скачивания**:
   - Мутация `issueDataExportDownloadToken(jobId)` проверяет право `DataExport:manage`, совпадение `job.created_by_username === currentUser.username`, статус `READY`, `expires_at > now` и существование файла.
   - Выпускает 256-битный hex-токен, сохраняет `data_export:dl:<sha256(token)>` в Redis (TTL 120 с), возвращает `{ url: "<BACKEND_URL>/v1/data-export/download/<token>", expiresSeconds: 120 }`.
   - `GET /v1/data-export/download/:token`:
     - Валидирует формат токена (`/^[a-f0-9]{64}$/`), атомарно потребляет запись из Redis (`consumeSingleUse`).
     - Проверяет статус `READY`, `expires_at > now` и путь внутри `DATA_EXPORT_STORAGE_DIR` (`path.resolve` + prefix check).
     - Устанавливает заголовки: `Content-Type: application/zip`, `Content-Disposition: attachment; filename="..."; filename*=UTF-8''...`, `Content-Length`, `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, `X-Accel-Buffering: no`, `Referrer-Policy: no-referrer`.
     - Стримит файл через `fs.createReadStream(fullPath).pipe(res)`, инкрементирует `download_count`, обновляет `last_downloaded_at` и пишет аудит `data_export.downloaded`.
4. **Живые обновления (`ChainChangesService`)**:
   - `{ code: 'core', table: 'data_export_jobs', staff_only: true }` в `CORE_LOCAL_TABLES`.
   - Публикация `publishLocal('core', 'data_export_jobs', job.id)` при создании, смене статуса и обновлении прогресса (throttle <= 1 раза в 2 с).

## 7. Интерфейс на Столе Председателя (Desktop UI)

Строго по канону `mono-canon` (`pug`, `@coopenomics/ui-kit`, токены `--p-*`, Material Icons, i18n в `components/desktop/extensions/chairman/i18n/ru.json`):

- **Маршрут**: `/:coopname/chairman/data-export` (`name: 'chairman-data-export'`, `icon: 'download'`, `requires: 'DataExport:manage'`, `agreements: agreementsBase`, `requiresAuth: true`) в `components/desktop/extensions/chairman/install.ts`.
- **Страница `DataExportPage.vue`**:
  1. Закрываемая подсказка `PageHint` (`storage-key='chairman:data-export:hint-dismissed'`): поясняет состав оффлайн-архива, наличие `.coopsig` для верификатора и хранение готового архива 24 часа.
  2. Сводка в `.wallet-grid` (`WalletCard`, `symbol=''`): канал подтверждения (Приложение-аутентификатор / Электронная почта / Не настроен), готовых архивов, всего выгрузок.
  3. Баннер `BaseBanner` (warning), если `verificationAvailable === false`, с кнопкой перехода к настройкам профиля.
  4. Карточка настройки выгрузки (`BaseCard`):
     - Верхняя строка с быстрыми кнопками «Выбрать всё» / «Снять выбор»;
     - Список 7 разделов (`BaseCheckbox` + краткое описание состава каждого раздела);
     - Дополнительные опции (`BaseCheckbox`): «Включить PDF-документы и файлы электронных подписей (.coopsig)» (активен при выбранном разделе «Документы», включён по умолчанию) и «Включить приложенные чеки платежей и файлы расходов» (активен при выбранных «Платежах» или «Расходах», отключён с пояснением если MinIO не настроен);
     - Переключатель формата таблиц (`Excel (.xlsx)` / `CSV`);
     - Опциональный фильтр периода («С даты» / «По дату», `BaseInput` с `reserve-hint-space`);
     - Предупреждение о наличии персональных данных в архиве и кнопка `BaseButton` «Подготовить архив».
  5. Карточка истории выгрузок (`BaseCard` + `BaseTable`):
     - Колонки: «Дата», «Состав», «Формат», «Статус и прогресс» (`BaseChip` + процент/этап для `RUNNING`), «Размер», «Хранится до», «Действия» («Скачать» / «Удалить файл»).
     - При пустой истории — `EmptyState`.
     - На мобильном (`<= 600px`) действия перестраиваются в два яруса.
  6. **Диалог подтверждения (`DataExportConfirmDialog.vue` на `BaseDialog`)**:
     - Показывает сводку выбранных разделов, канал подтверждения (TOTP или маскированный email), поле ввода 6-значного кода, кнопку повторной отправки кода с обратным отсчётом 60 с (для `EMAIL`), кнопки «Отмена» и «Подтвердить и запустить».
  7. **Живые обновления**: `useLiveReload([{ code: 'core', table: 'data_export_jobs' }], reloadJobs)` — статус и прогресс обновляются автоматически без `setInterval` и без перезагрузки.

## 8. Гейты и проверка качества

- `scripts/check-schema-migrations.mjs` — миграция `data_export_jobs` + `database.types.ts`.
- `scripts/check-enum-literals.mjs` — все статусы/разделы/форматы/методы только через TypeScript `enum`.
- `scripts/check-legacy-rights.mjs` — `@RequireRight('DataExport', 'manage')`.
- `scripts/check-ui-canon.mjs` и `scripts/check-vue-pug.mjs` — `pug`, `@coopenomics/ui-kit`, токены `--p-*`, Material Icons.
- `scripts/check-live-mirror.mjs` — `useLiveReload` подключён к `data_export_jobs`.
- `scripts/check-i18n.mjs` — все пользовательские строки на бэкенде и фронтенде в i18n-словарях.
- `scripts/analyze-cycles.mjs` — 0 `forwardRef`.
- `scripts/check-registry.mjs` — запись фичи `data-export` в `test-registry/`.
