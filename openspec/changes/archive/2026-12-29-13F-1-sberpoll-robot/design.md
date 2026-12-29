# Design: Робот Сбер-платежей (`sberpoll`, Этап 1 — MVP)

## Context

Расширение `sberpoll` живёт в `components/controller/src/extensions/sberpoll/` и должно строго соблюдать границы пакетов `@coopenomics/innercoop` и `@coopenomics/extension-kit` (запрещены импорты `~/...`). База данных расширения строится только через Kysely-миграции (`sberpoll.database-migrations.ts`) и шлюзы `TableStore`.

Владелец также поставил требование предусмотреть практический способ проверки робота на 5-м стенде (`mono-ai-5`) против реального банковского счёта с реальными движениями, соответствующими продакшену, без проведения новых реальных денежных переводов.

## Goals / Non-Goals

**Goals:**
- Запустить полноценный контур приёма входящих платежей Сбера (набор «Компаниям», Read-Only) с автоматическим поддержанием mTLS/OAuth2-сессии и 30-дневной ротацией `client_secret`.
- Исключить утечку секретов в БД, API, логах и на диске.
- Обеспечить идемпотентную сверку без ложных `FAILED` и с прозрачным журналом несопоставленных операций для кассира.
- Обеспечить проверку на 5-м стенде на реальной выписке за прошлую дату (`statementDate`).

**Non-Goals:**
- Контур СберКорус ЭДО и первичные документы (Этап 2 — отдельная спецификация).
- Исходящие платёжные поручения (`PAY_DOC_RU`) и входящие вебхуки от банка.
- Вынос `sberpoll` в отдельное контейнерное приложение каталога (остаётся встроенным расширением в `mono` по текущей архитектуре).

## Decisions

### 1. Хранение секретов в `sberpoll_credentials` вместо `extensions.config`
- **Решение:** Хранить все секреты и вращаемые токены (`client_id`, `client_secret`, `.p12`, пароль `.p12`, `access_token`, `refresh_token`) в отдельной таблице `sberpoll_credentials` (1 строка на `coopname`), шифруя каждое чувствительное поле через `SECRET_CIPHER_PORT.encrypt()`.
- **Обоснование:** `access_token` (60 мин), `refresh_token` (180 дн) и `client_secret` (40 дн) обновляются фоновым воркером автоматически; бинарный `.p12` (4–10 КБ) неудобно держать в JSON-конфиге расширения; разделение исключает гонки при сохранении настроек председателем. В таблице сразу оставляются заделы (nullable-поля или расширяемость миграцией) под Этап 2 (ЭДО).

### 2. mTLS-клиент в оперативной памяти + доверенные CA
- **Решение:** `SberMtlsHttpClient` расшифровывает `.p12` и пароль в памяти, собирает `https.Agent({ pfx, passphrase, ca: SBER_MINTSIFRY_CA_BUNDLE, rejectUnauthorized: true })` и кэширует агент по `sber_p12_sha256`. При смене сертификата старый агент уничтожается (`agent.destroy()`).
- **Rate-limit:** встроенный минимальный интервал 2100 мс между последовательными запросами к Sber API и экспоненциальный backoff при HTTP 429 / 5xx.
- **Санитизация:** перехватчики ошибок очищают `Authorization`, токены, `client_secret` и `passphrase` до записи в `LOGGER_PORT`.

### 3. Атомарность ротации токенов и single-flight опроса через PG Advisory Locks
- **Решение:**
  - Обновление токена и ротация `client_secret`: `pg_advisory_xact_lock(hashtext('sberpoll:auth:' || coopname))` с повторным чтением актуальной записи после захвата лока (double-check).
  - Цикл опроса выписки: `pg_try_advisory_lock(hashtext('sberpoll:poll:' || account_number))`. При занятом локе тик пропускается без ошибки.

### 4. Схема БД (3 таблицы Этапа 1 в `sberpoll.database-migrations.ts`)
1. `sberpoll_credentials` — зашифрованные ключи, `.p12`, `p12_expires_at`, `p12_subject_cn`, `p12_sha256`, `client_secret_rotated_at`, `has_excessive_scopes`, `sber_env`, `sber_account_number`.
2. `sberpoll_sync_state` — `account_number` (PK), `last_modify_date`, `last_full_reconcile_date`, `last_success_at`, `last_error_code`, `last_error_at`, `consecutive_failures`.
3. `sberpoll_unmatched_transactions` — `id` (UUID PK), `operation_id` (UNIQUE), `account_number`, `transaction_date`, `amount`, `currency`, `payer_inn`, `payer_name`, `payment_purpose`, `extracted_marker`, `reason_code`, `candidate_payment_id`, `status`, `resolved_by`, `resolved_at`, `created_at`. Индексы: `(status, created_at DESC)`, `(payer_inn)`.

### 5. Формат маркера и поиск платежа без полного перебора
- **Решение:** В `createPayment(hash)` в начале `Purpose` добавляется маркер `Платёж №<shortOrderId>` (короткий идентификатор из `payment.memo` или стабильный короткий код из `payment.hash`, который также сохраняется в `payment.secret` при создании реквизитов, если `secret` ещё не задан).
- **Поиск при сверке:** сначала прямой поиск через `PAYMENT_PORT.list({ direction: INCOMING, status: PENDING, secret: marker }, ...)` или `findByHash(marker)`. Если платёж создан до внедрения `secret` (например, исторический платёж с продакшена в формате `memo` с `№<число>`), выполняется ограниченный постраничный поиск среди открытых `PENDING`-платежей (их число ограничено временем жизни `expired_at`).

### 6. Стратегия проверки на 5-м стенде против реального банковского счёта
- **Проблема:** У владельца есть реальный расчётный счёт в Сбере с реальными движениями, соответствующими продакшену; на 5-м стенде (тестнет) выполнять реальные переводы не требуется, но необходимо убедиться, что робот работает с настоящим Sber API и корректно сверяет платежи.
- **Решение (2 шага без риска для продакшена):**
  1. На 5-м стенде подключаем реальный счёт в `sberpoll` с токеном **строго Read-Only (`GET_STATEMENT_ACCOUNT`)** и `.p12`. Проверяем `sberpollTestConnection`.
  2. Добавляем в `sberpollTriggerSync(statementDate?: string)` возможность запросить полную выписку `GET /fintech/api/v2/statement/transactions` за конкретную прошлую дату `YYYY-MM-DD`:
     - Берём 2–3 реальные входящие операции за выбранную дату (либо снимаем read-only выгрузку `payments` с продакшена за эту дату и переносим в `payments` 5-го стенда со статусом `PENDING` и без лишних персональных данных).
     - Запускаем `sberpollTriggerSync({ statementDate: 'YYYY-MM-DD' })`.
     - Проверяем: совпавшие реальные операции автоматически перевели тестовые `PENDING`-платежи в `PAID` и записались в `PAYMENT_NOTICE_LOG_PORT`; остальные реальные `CREDIT`-операции сохранились в `sberpoll_unmatched_transactions`; повторный запуск за ту же дату не создал дублей (идемпотентность).

## Risks / Trade-offs

- **Риск:** Ошибка при ротации `client_secret` на 30-й день может остановить опрос через 10 дней.
  - **Мера:** Запись `last_error_code` в `sberpoll_sync_state`, предупреждение в `sberpollStatus` и возможность вручную обновить `client_secret` через UI.
- **Риск:** Разные форматы назначения платежа у исторических платежей (до нового маркера).
  - **Мера:** Парсер маркера поддерживает как новый формат `Платёж №<id>`, так и legacy-формат `№(\d+)` из существующего зачатка; всё нераспознанное безопасно сохраняется в `sberpoll_unmatched_transactions`.
- **Риск:** Недоступность Sber API с узла разработки из-за сетевых ограничений или отсутствия корневого сертификата Минцифры.
  - **Мера:** Включить актуальный бандл корневых УЦ Сбера/Минцифры в `infrastructure/certs/sber-mintsifry-ca.pem` и проверить соединение через `sberpollTestConnection` на 5-м стенде.
