# Tasks: Робот Сбер-платежей (`sberpoll`, Этап 1 — MVP)

## 1. Инфраструктура данных, порты и реестр расширений

- [x] 1.1 Обновить `components/controller/src/extensions/sberpoll/sberpoll.ports.ts`: добавить `SECRET_CIPHER_PORT`, `PAYMENT_PROVIDER_REGISTRY_PORT`, `PAYMENT_NOTICE_LOG_PORT` к существующим обязательным портам.
- [x] 1.2 Создать доменные enum и коды ошибок в `domain/enums/` и `domain/entities/` (`SberEnvironment`, `UnmatchedReasonCode`, `UnmatchedStatus`, `ResolveUnmatchedAction`, `SberpollErrorCode`).
- [x] 1.3 Создать Kysely-миграции в `sberpoll.database-migrations.ts` для таблиц `sberpoll_credentials`, `sberpoll_sync_state`, `sberpoll_unmatched_transactions` с индексами.
- [x] 1.4 Создать шлюзы `TableStore` (`infrastructure/database/sberpoll-stores.ts`) и репозиторий (`infrastructure/database/sberpoll.repository.ts`) с пагинацией `PaginationInputDTO` и методами PostgreSQL advisory locks.
- [x] 1.5 Зарегистрировать `sberpollDatabaseMigrations` и обновить запись `sberpoll` в `components/controller/src/extensions/extensions.registry.ts` (`availability: ExtensionAvailability.NON_MAINNET_ONLY`, `configPolicy`).

## 2. mTLS-клиент, авторизация и жизненный цикл ключей Sber API

- [x] 2.1 Добавить бандл доверенных корневых УЦ Сбера и Минцифры в `infrastructure/certs/sber-mintsifry-ca.pem`.
- [x] 2.2 Реализовать `infrastructure/sber/sber-mtls-http.client.ts`: сборка и кэширование `https.Agent` в памяти по `p12_sha256`, `rejectUnauthorized: true`, rate-limit ≥ 2100 мс, backoff на 429/5xx, санитизация секретов в логах и ошибках.
- [x] 2.3 Реализовать `infrastructure/sber/sber-auth.service.ts`: шифрование/расшифровка через `SECRET_CIPHER_PORT`, парсинг X.509 `.p12` (`notAfter`, `subject.CN`), проверка read-only `scope` (`has_excessive_scopes`), обновление `access_token`/`refresh_token` и 30-дневная ротация `client_secret` под advisory lock.
- [x] 2.4 Реализовать `infrastructure/sber/sber-statement.client.ts`: методы `getIncrementStatement` (`/fintech/api/v2/statement/increment`), `getTransactionsStatement` (`/fintech/api/v2/statement/transactions`) и `testConnection`.

## 3. Провайдер оплаты QR `ST00012` и пайплайн сверки выписки

- [x] 3.1 Переработать `application/services/sberpoll-payment.provider.ts` (и `sberpoll-extension.module.ts`): регистрация в `PAYMENT_PROVIDER_REGISTRY_PORT`, исправление `createPayment(hash)` (`Math.round(amount * 100)`, маркер `Платёж №<shortOrderId>`, `bankSafeText`, `VAT_EXEMPT_NOTE`).
- [x] 3.2 Реализовать `application/services/sber-statement-poller.service.ts`: планировщик (каждые 5 мин инкремент + 02:00 ночная сверка), single-flight через `pg_try_advisory_lock`, ручной запуск синхронизации с опциональным `statementDate`.
- [x] 3.3 Реализовать идемпотентную обработку транзакций: фильтр `direction === 'CREDIT'`, валюта `RUB`, проверка `PAYMENT_NOTICE_LOG_PORT`, поиск платежа, проверка суммы, обновление в `PAID` + публикация `orderStatusUpdate`, либо сохранение в `sberpoll_unmatched_transactions` без перевода в `FAILED`.
- [x] 3.4 Реализовать сервис ручного разбора несопоставленных поступлений (привязка к `PENDING`-платежу с идемпотентной записью в `PAYMENT_NOTICE_LOG_PORT` или пометка `IGNORED`).

## 4. GraphQL API, локализация и генерация SDK

- [x] 4.1 Вынести все тексты и сообщения об ошибках в `i18n/ru.json`.
- [x] 4.2 Создать GraphQL DTO в `application/dto/` (с явными thunk-типами `@Field(() => ...)` и бизнес-описаниями на русском).
- [x] 4.3 Создать `application/resolvers/sberpoll-admin.resolver.ts`: `sberpollStatus`, `sberpollUnmatchedTransactions`, `sberpollConfigureCredentials`, `sberpollUploadCertificate`, `sberpollTestConnection`, `sberpollTriggerSync`, `sberpollResolveUnmatchedTransaction` с проверкой ролей (`Chairman` для настроек, `Chairman`/`Member`/кассир для просмотра и разбора).
- [x] 4.4 Перегенерировать схему и SDK (`generate-schema` → `generate-client` → сборка `@coopenomics/sdk`).

## 5. Интерфейс в изолированном расширении `components/desktop/extensions/sberpoll` (`mono-canon`)

- [x] 5.1 Зарегистрировать собственный рабочий стол `sberpoll` в `extensions.registry.ts` (controller) и `extensions-registry.ts` (desktop), изолировав права `SberpollRights` строго на стол `sberpoll` (без правок `chairman` и `cashier`).
- [x] 5.2 Создать изолированное расширение `components/desktop/extensions/sberpoll/` (`install.ts`, `i18n/`, `api/`, `model/`, `pages/SberpollPaymentsPage.vue` — «Реестр автоплатежей», `pages/SberpollSettingsPage.vue` — «Настройки подключения») по канону `mono-canon` с `WalletCard`, `PageHint`, `BaseTable`, `DetailsDrawer` и `useLiveReload`.

## 6. Тестирование и стендовая проверка с реальной выпиской

- [x] 6.1 Написать модульные тесты: `sberpoll-qr.spec.ts`, `sberpoll-auth.spec.ts`, `sberpoll-poller.spec.ts` (моки Sber API, покрытие QR, округления, ротации, `.p12`, write-scopes, `CREDIT`/`DEBIT`, идемпотентности и `unmatched_transactions`).
- [x] 6.2 Подготовить инструкцию/скрипт стендовой проверки для 5-го стенда: read-only подключение реального счёта Сбера, перенос/создание тестовых `PENDING`-платежей по реальным операциям с продакшена и запуск `sberpollTriggerSync(statementDate)` с проверкой автозачисления, `unmatched_transactions` и идемпотентности.
- [x] 6.3 Выложить ветку в PR (Gitea), дождаться зелёного CI и развернуть на 5-м стенде для совместной проверки с реальным счётом владельца.
