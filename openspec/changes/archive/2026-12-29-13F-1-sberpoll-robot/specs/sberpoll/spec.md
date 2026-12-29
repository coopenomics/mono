# Spec Delta: sberpoll

## ADDED Requirements

### Requirement: Зашифрованное хранение учётных данных и изоляция прав Sber API (Read-Only)

Расширение `sberpoll` MUST хранить секреты Sber API в `sberpoll_credentials` зашифрованными через `SECRET_CIPHER_PORT` и SHALL исключать их выдачу по API и попадание в логи. OAuth2 SHALL запрашивать только `openid GET_STATEMENT_ACCOUNT` и SHALL NOT запрашивать права на списание.

#### Scenario: Сохранение учётных данных председателем
- **WHEN** председатель вызывает мутацию `sberpollConfigureCredentials` с `client_id`, `client_secret`, токенами, средой (`sandbox` или `production`) и номером расчётного счёта
- **THEN** сервер шифрует все секреты через `SECRET_CIPHER_PORT` до записи в `sberpoll_credentials`
- **AND** GraphQL-ответ и последующие запросы `sberpollStatus` возвращают только булевы признаки наличия настроек и метаданные, без значений секретов

#### Scenario: Обнаружение избыточных write-прав в токене
- **WHEN** при сохранении или обновлении токена в его `scope` обнаружено право на списание (`PAY_DOC_RU`, `PAY_DOC_CUR`, `PAYROLL` или `BUSINESS_CARDS_TRANSFER`)
- **THEN** система устанавливает `sber_has_excessive_scopes = true` в `sberpoll_credentials`
- **AND** `sberpollStatus` возвращает предупреждение о нарушении принципа минимальных привилегий

#### Scenario: Запрет доступа обычным пайщикам
- **WHEN** пользователь с ролью `User` вызывает любую мутацию или запрос настройки/статуса `sberpoll`
- **THEN** сервер отклоняет запрос с ошибкой авторизации (401/403)

---

### Requirement: mTLS-соединение в памяти и контроль срока действия сертификата `.p12`

Все HTTP-запросы к Sber API (`fintech.sberbank.ru:9443` и `iftfintech.testsbi.sberbank.ru:9443`) MUST выполняться с клиентским сертификатом `.p12` и проверкой цепочки доверенных корневых УЦ Сбера и Минцифры (`rejectUnauthorized: true`). Сертификат `.p12` и пароль SHALL декодироваться строго в оперативной памяти без записи временных файлов на диск.

#### Scenario: Загрузка и валидация `.p12` сертификата
- **WHEN** председатель загружает `.p12` и пароль через `sberpollUploadCertificate`
- **THEN** сервер валидирует контейнер `.p12` в памяти, извлекает `notAfter` и `subject.CN`, вычисляет SHA-256 хэш и сохраняет зашифрованный `.p12` и пароль в `sberpoll_credentials`
- **AND** при наличии предыдущего кэшированного `https.Agent` уничтожает его (`agent.destroy()`)

#### Scenario: Некорректный пароль или повреждённый `.p12`
- **WHEN** загруженный файл `.p12` повреждён или пароль не подходит
- **THEN** сервер отклоняет мутацию с типизированной ошибкой `DomainError` и не перезаписывает действующий сертификат

#### Scenario: Предупреждение об истечении срока `.p12`
- **WHEN** до `sber_p12_expires_at` остаётся 30 дней или меньше (либо 7 дней и меньше)
- **THEN** `sberpollStatus` возвращает статус предупреждения о скором истечении сертификата, а UI отображает закрываемое уведомление или баннер председателю

---

### Requirement: Автоматическое обновление токенов и ротация `client_secret`

Система MUST автоматически обновлять `access_token` и `refresh_token` до истечения 60-минутного срока (и при получении HTTP 401) и MUST автоматически ротировать `client_secret` через `/v1/change-client-secret` по достижении 30 дней с даты последней ротации (до 40-дневного лимита Сбера). Обе операции MUST выполняться под PostgreSQL advisory lock.

#### Scenario: Плановое обновление `access_token`
- **WHEN** до истечения `sber_access_token_expires_at` остаётся менее 5 минут или Sber API вернул HTTP 401
- **THEN** сервис захватывает PostgreSQL advisory lock, перечитывает учётные данные, вызывает `POST /ic/sso/api/v2/oauth/token` с `grant_type=refresh_token` и немедленно сохраняет новую зашифрованную пару `access_token` и `refresh_token`

#### Scenario: Плановая ротация `client_secret` на 30-й день
- **WHEN** с даты `sber_client_secret_rotated_at` прошло 30 дней или более
- **THEN** сервис под PostgreSQL advisory lock вызывает `/v1/change-client-secret`, сохраняет новый зашифрованный `client_secret` и обновляет `sber_client_secret_rotated_at`

#### Scenario: Ручная проверка подключения
- **WHEN** председатель вызывает мутацию `sberpollTestConnection`
- **THEN** сервер выполняет mTLS-запрос с валидным токеном для проверки доступности выписки по настроенному расчётному счёту и возвращает структурированный результат успеха или типизированный код ошибки без утечки секретов

---

### Requirement: Формирование QR-кода `ST00012` с точными копейками и устойчивым маркером платежа

Метод `createPayment(hash)` провайдера `sberpoll` MUST формировать строку QR-кода стандарта `ST00012` с реквизитами кооператива, точной суммой в копейках (`Math.round(amount * 100)`), безопасным текстом (`bankSafeText`) и коротким уникальным маркером платежа в начале `Purpose`.

#### Scenario: Генерация QR-кода для суммы с копейками
- **WHEN** вызывается `createPayment(hash)` для платежа на сумму `100.50 RUB`
- **THEN** поле `Sum` в строке `ST00012` равно `10050`
- **AND** поле `Purpose` начинается с маркера `Платёж №<shortOrderId>`, проходит обработку `bankSafeText` (без буквы «ё») и не дублирует `VAT_EXEMPT_NOTE`

---

### Requirement: Регулярный опрос выписки, ночная сверка и ручной запуск за выбранную дату

`SberStatementPoller` MUST опрашивать `/v2/statement/increment` каждые 5 минут (пауза ≥ 2100 мс между страницами), выполнять ночную сверку `/v2/statement/transactions` в 02:00 и поддерживать ручной запуск за дату `statementDate`. Параллельные циклы MUST исключаться через `pg_try_advisory_lock`, курсор MUST храниться в `sberpoll_sync_state`.

#### Scenario: Инкрементальный опрос с пагинацией
- **WHEN** срабатывает 5-минутный тик планировщика для настроенного счёта
- **THEN** воркер захватывает advisory lock, загружает курсор `last_modify_date` из `sberpoll_sync_state`, постранично читает `/v2/statement/increment` по `_links[rel=next]` с паузой ≥ 2100 мс и обновляет `last_modify_date` и `last_success_at`

#### Scenario: Пропуск пересекающегося тика
- **WHEN** очередной тик планировщика запускается до завершения предыдущего цикла для того же счёта
- **THEN** `pg_try_advisory_lock` возвращает `false` и новый тик завершается без запросов к Sber API

#### Scenario: Ручной запуск синхронизации за историческую дату
- **WHEN** председатель или кассир вызывает `sberpollTriggerSync` с параметром `statementDate` (формат `YYYY-MM-DD`)
- **THEN** сервис запрашивает полную выписку `GET /fintech/api/v2/statement/transactions` за указанную дату и обрабатывает операции через стандартный пайплайн идемпотентной сверки

---

### Requirement: Идемпотентное зачисление входящих платежей и журнал несопоставленных поступлений

Система MUST зачислять только `CREDIT`-операции в `RUB`, проверяя `operationId` в `PAYMENT_NOTICE_LOG_PORT` и выполняя поиск платежа без полного перебора. При расхождении система MUST NOT переводить платёж в `FAILED`, а MUST сохранять операцию в `sberpoll_unmatched_transactions`.

#### Scenario: Успешное автоподтверждение входящего платежа
- **WHEN** получена `CREDIT`-операция в валюте `RUB`, её `operationId` отсутствует в `PAYMENT_NOTICE_LOG_PORT`, по маркеру найден `PENDING`-платёж и сумма совпадает в пределах `tolerance_percent`
- **THEN** система записывает `operationId` в `PAYMENT_NOTICE_LOG_PORT`, обновляет статус платежа на `PaymentStatus.PAID` и публикует `orderStatusUpdate` в `MESSAGE_CHANNEL_PORT`

#### Scenario: Повторное получение уже обработанной операции
- **WHEN** выписка (инкрементальная или ночная) повторно возвращает транзакцию с уже записанным `operationId`
- **THEN** система пропускает операцию без повторного обновления платежа и без создания записи в `sberpoll_unmatched_transactions`

#### Scenario: Пропуск исходящей операции (`DEBIT`)
- **WHEN** в выписке встречается транзакция с `direction === 'DEBIT'`
- **THEN** система не выполняет зачисление входящих взносов и не добавляет операцию в `sberpoll_unmatched_transactions`

#### Scenario: Несовпадение суммы или отсутствие маркера
- **WHEN** `CREDIT`-операция не содержит распознаваемого маркера платежа, не соответствует `PENDING`-платежу или её сумма не совпадает с суммой платежа
- **THEN** система сохраняет запись в `sberpoll_unmatched_transactions` (идемпотентно по `operation_id`) с соответствующим `reason_code` (`NO_MARKER`, `PAYMENT_NOT_FOUND`, `AMOUNT_MISMATCH` или `CURRENCY_MISMATCH`) и публикует сигнал обновления UI
- **AND** существующий `PENDING`-платёж остаётся в статусе `PENDING`

#### Scenario: Ручной разбор спорного поступления кассиром
- **WHEN** председатель или кассир вызывает `sberpollResolveUnmatchedTransaction` с действием привязки к `paymentId` или пометки `IGNORED`
- **THEN** при привязке система записывает `operationId` в `PAYMENT_NOTICE_LOG_PORT`, переводит выбранный `PENDING`-платёж в `PaymentStatus.PAID`, публикует `orderStatusUpdate` и переводит запись в `RESOLVED`
- **AND** при пометке `IGNORED` переводит запись в `IGNORED` с фиксацией `resolved_by` и `resolved_at`

---

### Requirement: Изолированный рабочий стол `sberpoll` в Desktop UI

Интерфейс `sberpoll` MUST жить в собственном расширении `components/desktop/extensions/sberpoll/` со своим рабочим столом `sberpoll` (без встраивания маршрутов в `chairman` или `cashier`), соответствовать канону `mono-canon` (`pug`, `@coopenomics/ui-kit`, `WalletCard` в `.wallet-grid`, `PageHint`, типизированный `@coopenomics/sdk`) и обновляться через `useLiveReload`.

#### Scenario: Рабочий стол отображается только при установленном расширении
- **WHEN** расширение `sberpoll` установлено и включено в кооперативе
- **THEN** до завершения настройки в столе «Робот Сбер-платежей» (`/:coopname/sberpoll`) председателю отображается только шлюз «Настройки подключения» (`Sberpoll:manage`, `meta.gate: true`), а раздел «Реестр автоплатежей» скрыт по условию `configured` (переход на `/payments` перенаправляет на `/settings`)
- **AND** после завершения настройки через СберБизнес ID гранты обновляются и открывается «Реестр автоплатежей» (`Sberpoll:read`); чужие столы («Стол Председателя», «Стол Кассира») не содержат маршрутов `sberpoll`

#### Scenario: Пошаговый онбординг, вход по СберБизнес ID и панель диагностики для председателя
- **WHEN** председатель открывает «Настройки подключения» (`/:coopname/sberpoll/settings`) до завершения настройки
- **THEN** отображается пошаговый мастер подключения (`VerticalStepper`) из трёх шагов: подготовка и копирование `Redirect URI`, ввод расчётного счёта / `Client ID` / `Client Secret` / загрузка `.p12` (без полей `Access Token`, `Refresh Token` и `scope`), а также вход через кнопку «Войти по СберБизнес ID» с автоматическим обменом кода на токены на скрытом маршруте `/:coopname/sberpoll/oauth-callback`
- **AND** после завершения подключения отображается сводка статуса (`WalletCard`), управление интервалом опроса, кнопки «Проверить подключение», «Войти заново по СберБизнес ID», «Изменить ключи и сертификат .p12» и ручная синхронизация за дату

#### Scenario: Разбор поступлений в реестре автоплатежей
- **WHEN** кассир, председатель или член совета открывает «Реестр автоплатежей» (`/:coopname/sberpoll/payments`)
- **THEN** отображается пагинированная таблица (`BaseTable`) спорных `CREDIT`-операций с ИНН плательщика, суммой, назначением и причиной расхождения, а по клику открывается `DetailsDrawer` с действиями «Связать с платежом» и «Игнорировать» (для ролей с правом `Sberpoll:resolve`)
