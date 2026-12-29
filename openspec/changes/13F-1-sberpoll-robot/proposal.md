# Proposal: Робот Сбер-платежей (`sberpoll`, Этап 1 — MVP)

## Why

В `mono` существует незавершённый зачаток расширения `components/controller/src/extensions/sberpoll/`, скрытый флагом `ExtensionAvailability.NOWHERE`. Сейчас он содержит заглушки (`YOUR_ACCESS_TOKEN`, фиксированную дату `2023-10-01`, устаревший хост `api.sberbank.ru`), не поддерживает mTLS, не ротирует `refresh_token` и `client_secret`, теряет копейки при формировании QR-кода `ST00012`, не фильтрует направление `CREDIT` и не ведёт идемпотентный журнал обработанных транзакций.

Кооперативу требуется рабочий, безопасный и автономный робот приёма входящих платежей по расчётному счёту в Сбере (набор Sber API «Компаниям», строго Read-Only), который подтверждает входящие взносы пайщиков с задержкой не более 5 минут без участия внешних посредников и без передачи прав на распоряжение средствами.

## What Changes

- **Безопасное хранение учётных данных и mTLS:**
  - Новая таблица `sberpoll_credentials` (Kysely-миграция) для зашифрованных через `SECRET_CIPHER_PORT` секретов (`client_id`, `client_secret`, `.p12`, пароль `.p12`, `access_token`, `refresh_token`), без хранения секретов в `extensions.config` и без возврата их по API.
  - Сборка `https.Agent` с клиентским `.p12` строго в оперативной памяти и проверкой цепочки доверенных корневых УЦ Сбера и Минцифры (`rejectUnauthorized: true`).
  - Парсинг X.509-сертификата `.p12` при загрузке для отслеживания `notAfter` (предупреждения за 30 и 7 дней).
  - Контроль read-only `scope` (`openid GET_STATEMENT_ACCOUNT`) с флагом предупреждения `has_excessive_scopes` при обнаружении write-прав (`PAY_DOC_RU` и аналогов).
- **Автоматический жизненный цикл токенов и ключей:**
  - Автоматическое обновление `access_token` / `refresh_token` (`POST /ic/sso/api/v2/oauth/token`) до истечения 60 минут и при HTTP 401 под PostgreSQL advisory lock.
  - Автоматическая ротация `client_secret` (`/v1/change-client-secret`) на 30-й день (до 40-дневного лимита Сбера) под PostgreSQL advisory lock.
- **Корректный QR-код и опрос выписки:**
  - Исправление `createPayment(hash)`: точный расчёт копеек `Math.round(amount * 100)`, устойчивый к обрезке маркер `Платёж №<shortOrderId>` в начале `Purpose`, `bankSafeText` и `VAT_EXEMPT_NOTE`.
  - Регистрация `sberpoll` в `PAYMENT_PROVIDER_REGISTRY_PORT` при включении и настройке расширения; перевод доступности с `NOWHERE` на `NON_MAINNET_ONLY` (до подтверждения на стенде, затем `EVERYWHERE`).
  - Планировщик `SberStatementPoller`: инкрементальный опрос `GET /fintech/api/v2/statement/increment` каждые 5 минут (пауза ≥ 2.1 с между страницами, advisory lock single-flight) + ночная сверка `GET /fintech/api/v2/statement/transactions` в 02:00 + ручной запуск сверки за выбранную дату `statementDate` (для контрольной сверки и стендовой проверки на реальной выписке).
  - Состояние курсора в таблице `sberpoll_sync_state`.
- **Идемпотентное зачисление и журнал спорных операций:**
  - Зачисление только операций `direction === 'CREDIT'` в валюте `RUB` с проверкой `PAYMENT_NOTICE_LOG_PORT` (по `operationId`) и точной суммы.
  - Перевод платежа в `PaymentStatus.PAID` и публикация `orderStatusUpdate` в `MESSAGE_CHANNEL_PORT`.
  - Сохранение спорных операций (`NO_MARKER`, `PAYMENT_NOT_FOUND`, `AMOUNT_MISMATCH`, `CURRENCY_MISMATCH`) в таблицу `sberpoll_unmatched_transactions` без ложного перевода платежа в `FAILED`.
- **GraphQL API, SDK и Desktop UI:**
  - Code-first GraphQL резолверы и DTO (статус, настройка ключей, загрузка `.p12`, проверка подключения, ручная синхронизация, список и разбор несопоставленных поступлений).
  - Перегенерация `schema.gql` и `@coopenomics/sdk`.
  - UI-экраны в изолированном расширении `components/desktop/extensions/sberpoll/` со своим рабочим столом `sberpoll` в навигаторе по канону `mono-canon` (pug, `@coopenomics/ui-kit`, `WalletCard`, `PageHint`, `useLiveReload`): «Реестр автоплатежей» (`/:coopname/sberpoll/payments`) и «Настройки подключения» (`/:coopname/sberpoll/settings`), без встраивания маршрутов в Стол Председателя или Стол Кассира.
- **План проверки на 5-м стенде:**
  - Модульные тесты с моками Sber API.
  - Read-only подключение реального банковского счёта владельца на 5-м стенде и ручной запуск сверки за историческую дату `statementDate` против тестовых или выгруженных `PENDING`-платежей с продакшена (без реальных переводов).

## Capabilities

### New Capabilities

- `sberpoll`: Безопасный автономный робот приёма входящих платежей Сбера (mTLS, OAuth2 Read-Only, авто-ротация ключей, инкрементальный и ночной опрос выписки, идемпотентное зачисление, журнал и разбор несопоставленных поступлений, интерфейс настройки и мониторинга).

### Modified Capabilities

- Нет существующих спецификаций OpenSpec для модификации (первая спецификация домена `sberpoll`).

## Out of Scope

- **Этап 2 (СберКорус ЭДО API v2.0 и первичные документы):** загрузка УПД/актов/накладных из `courier-api.esphere.ru`, хранение в MinIO, таблицы `sberpoll_edo_documents` и `sberpoll_document_payment_links`, 3-уровневый матчер многие-ко-многим с исходящими платежами — выносится в отдельную спецификацию после сдачи и проверки Этапа 1.
- Создание, подписание и отправка исходящих платёжных поручений через Sber API (`PAY_DOC_RU`, `PAY_DOC_CUR`).
- Приём входящих вебхуков от Sber API.
- Режим «Платформам» (B2BSaaS) с централизованным хранением ключей нескольких кооперативов на одном сервере.
- Отправка регламентированной отчётности в ФНС/СФР/Росстат.

## Impact

- `components/controller/src/extensions/sberpoll/` — полная реализация расширения, миграций, сервисов, клиентов, резолверов и юнит-тестов.
- `components/controller/src/extensions/extensions.registry.ts` — подключение миграций `sberpollDatabaseMigrations`, обновление `availability` и `configPolicy`.
- `components/controller/schema.gql` и `components/sdk/` — новые GraphQL-операции и сгенерированный типизированный клиент.
- `components/desktop/` — экраны настройки/диагностики `sberpoll` и разбора несопоставленных поступлений.
