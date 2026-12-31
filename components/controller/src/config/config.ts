import dotenv from 'dotenv';
import { parseTrustProxy } from './trust-proxy';
import { z } from 'zod';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { PLACEHOLDER_ENV_DEFAULTS } from './placeholder-env';
import { buildIntercoopConfig, intercoopEnvSchema } from './intercoop.config';

// Файл настроек лежит в корне пакета, а глубина текущего файла зависит от
// режима запуска: в исходниках это `src/config`, в сборке — `dist/src/config`.
// Поэтому поднимаемся вверх, пока не найдём .env, и не привязываемся к числу
// уровней
const envPath = (() => {
  let dir = __dirname;
  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = path.join(dir, '.env');
    if (fs.existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }
  return path.join(__dirname, '../../.env');
})();

dotenv.config({ path: envPath });

/** Устанавливается через `scripts/register-schema-gen-env.cjs` (-r) перед запуском generate-schema */
const isSchemaGeneration = process.env.CONTROLLER_SCHEMA_GEN === '1';

/**
 * Идентификатор основной сети Коопеномики.
 *
 * NODE_ENV различить контуры не может: в шаблоне docker-compose плейбука он
 * жёстко выставлен в `production` и на тестовом узле, и на боевом. Единственный
 * параметр, который реально приходит из inventory разным, — CHAIN_ID.
 */
const MAINNET_CHAIN_ID = '6e37f9ac0f0ea717bfdbf57d1dd5d7f0e2d773227d9659a63bbf86eec0326c1b';


const envVarsSchema = z.object({
  NODE_ENV: z.enum(['production', 'development', 'test']),
  BACKEND_URL: z
    .string()
    .min(1)
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Публичный базовый URL API (GraphQL/REST), без завершающего слэша; ICS-лента, интеграции'),
  FRONTEND_URL: z
    .string()
    .min(1)
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Публичный базовый URL рабочего стола (SPA); ссылки в письмах и deep links'),
  SERVER_SECRET: z.string(),
  TRUST_PROXY: z
    .string()
    .default('loopback, linklocal, uniquelocal')
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('От кого принимать X-Forwarded-For (синтаксис Express trust proxy): по умолчанию — только от прокси в частных сетях'),
  LOG_LEVEL: z
    .enum(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'])
    .optional()
    .describe(
      // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
      'Уровень логов winston. По умолчанию info на проде и debug в разработке. ' +
        // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
        'На debug в лог попадают успешные HTTP-запросы с временем ответа (morgan successHandler) — ' +
        // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
        'без этого в логе видны только ответы 4xx/5xx, и латентность по логам не измерить',
    ),
  PORT: z
    .string()
    .default('3000')
    .transform((val) => parseInt(val, 10)),
  JWT_SECRET: z.string().describe('JWT secret key'),
  JWT_ACCESS_EXPIRATION_MINUTES: z
    .string()
    .default('30')
    .transform((val) => parseInt(val, 10)),
  JWT_REFRESH_EXPIRATION_DAYS: z
    .string()
    .default('30')
    .transform((val) => parseInt(val, 10)),
  JWT_RESET_PASSWORD_EXPIRATION_MINUTES: z
    .string()
    .default('10')
    .transform((val) => parseInt(val, 10)),
  JWT_VERIFY_EMAIL_EXPIRATION_MINUTES: z
    .string()
    .default('10')
    .transform((val) => parseInt(val, 10)),
  JWT_INVITE_EXPIRATION_MINUTES: z
    .string()
    .default('315360000') // 10 лет в секундах
    .transform((val) => parseInt(val, 10)),
  SMTP_HOST: z.string().default(''), // Задаём пустую строку по умолчанию
  SMTP_PORT: z
    .string()
    .default('587') // Пример порта по умолчанию
    .transform((val) => parseInt(val, 10)),
  SMTP_USERNAME: z.string().default(''), // Пустая строка для необязательного значения
  SMTP_PASSWORD: z.string().default(''), // Пустая строка для необязательного значения
  EMAIL_FROM: z.string().default(''), // Пустая строка для необязательного значения
  // HTTP→SMTP релей (@coopenomics/email-relay). Если URL задан — письма уходят
  // POST'ом на релей вместо прямого SMTP (хостинг кооператива может резать порты).
  EMAIL_RELAY_URL: z.string().default(''),
  EMAIL_RELAY_TOKEN: z.string().default(''),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  COOPNAME: z.string().min(1, { message: 'Не должно быть пустым' }).default('voskhod'), // Задаём дефолтное значение, пустая строка невалидна
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  TIMEZONE: z.string().min(1, { message: 'Не должно быть пустым' }).default('Europe/Moscow'), // Пустая строка невалидна
  GRAPHQL_SERVICE: z
    .string()
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .min(1, { message: 'Не должно быть пустым' })
    .default('http://localhost:4090')
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('адрес сервиса GRAPHQL'),
  // ПРОВАЙДЕР — внешний сервис каталога приложений, облачного хостинга и
  // подписок. Подключается по желанию: пустой адрес — узел работает без
  // провайдера, доступны встроенные приложения. Кооперативы к сети провайдер
  // не подключает: это роль оператора. Ведущего сети и операторов узел читает
  // из цепи (реестр, таблицы `network` и `operators`), настройки для них нет.
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  PROVIDER_BASE_URL: z.string().default('').describe('базовый URL сервиса провайдера'),
  PROVIDER_BEARER_TOKEN: z
    .string()
    .default('')
    // i18n-ignore: описание переменной окружения — документация конфигурации
    .describe('Bearer-токен read-only витрины провайдера (GET /v1/subscription-types)'),

  // Billing Single-Hub v5: BillingModule подключается только на Восходе-хабе.
  // На спицах флаг false → модуль вообще не регистрируется, endpoints/cron
  // не появляются. Antelope не поддерживает deferred_trx — тик крона
  // инициирует backend.
  BILLING_HUB_MODE: z
    .string()
    .default('false')
    .transform((v) => v === 'true' || v === '1')
    // i18n-ignore: описание переменной окружения — документация конфигурации
    .describe('узел работает как биллинг-хаб (только Восход): включает BillingModule, крон и GraphQL Billing.*'),
  BILLING_CRON_EXPRESSION: z
    .string()
    .default('0 * * * *')
    // i18n-ignore: описание переменной окружения — документация конфигурации
    .describe('cron-выражение тика биллинга (по умолчанию ежечасно)'),
  BILLING_PACKAGE_CRON_EXPRESSION: z
    .string()
    .default('*/5 * * * *')
    // i18n-ignore: описание переменной окружения — документация конфигурации
    .describe('cron-выражение проверки бака AXON спиц (по умолчанию каждые 5 минут): объём месяца по дате и кванты сверх тарифа'),
  BILLING_PACKAGE_LOW_WATER_AXON: z
    .string()
    .default('5')
    .transform((v) => Number(v))
    .pipe(z.number().min(0))
    .describe(
      // i18n-ignore: описание переменной окружения — документация конфигурации
      'квант бака AXON для подсказки кооперативу в кабинете: ниже него провайдер выписывает квант 5 AXON за 50 ₽; само решение о пополнении принимает провайдер по переданному балансу',
    ),
  BILLING_RESERVE_WINDOW_DAYS: z
    .string()
    .default('30')
    .transform((v) => Number(v))
    .pipe(z.number().int().min(1))
    .describe(
      // i18n-ignore: описание переменной окружения — документация конфигурации
      'окно в сутках, по которому хаб считает средний суточный расход членского кошелька кооператива для метрики запаса (по умолчанию 30: в окно попадает месячная оплата подписок)',
    ),
  // Новые переменные для PostgreSQL
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  POSTGRES_HOST: z.string().min(1, { message: 'Не должно быть пустым' }).default('127.0.0.1'),
  POSTGRES_PORT: z
    .string()
    .default('5432')
    .transform((val) => parseInt(val, 10)),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  POSTGRES_USERNAME: z.string().min(1, { message: 'Не должно быть пустым' }),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  POSTGRES_PASSWORD: z.string().min(1, { message: 'Не должно быть пустым' }),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  POSTGRES_DATABASE: z.string().min(1, { message: 'Не должно быть пустым' }),

  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  REDIS_HOST: z.string().min(1, { message: 'Не должно быть пустым' }),
  REDIS_PORT: z
    .string()
    .default('6379')
    .transform((val) => parseInt(val, 10)),
  REDIS_PASSWORD: z.string(),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  BLOCKCHAIN_RPC: z.string().min(1, { message: 'Не должно быть пустым' }),
  // CSV-список RPC-endpoint'ов COOPOS (CoopID, Story 1.3): на prod ≥2 для
  // failover (механика — Story 9.4). Не задан — используется [BLOCKCHAIN_RPC].
  BLOCKCHAIN_RPC_LIST: z
    .string()
    .optional()
    .transform(v => (v ? [...new Set(v.split(',').map(s => s.trim()).filter(Boolean))] : []))
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .pipe(z.array(z.string().url({ message: 'Каждый элемент BLOCKCHAIN_RPC_LIST — валидный URL' }))),
  // Устойчивость COOPOS RPC (CoopID, Эпик 9). Интервал health-check каждого узла
  // (get_info); 0 — отключить фоновую проверку (Story 9.4).
  BLOCKCHAIN_RPC_HEALTHCHECK_INTERVAL_MS: z.coerce.number().default(10000),
  // Таймаут одиночного RPC-запроса (read + health-probe); по истечении — переключение
  // на следующий здоровый узел (Story 9.4).
  BLOCKCHAIN_RPC_TIMEOUT_MS: z.coerce.number().default(5000),
  // Сколько узлов опрашивать для M-of-N консенсуса при обновлении кэша ключей
  // (Story 9.7). <2 здоровых узлов — консенсус не проверяется (single-node).
  BLOCKCHAIN_RPC_QUORUM_SIZE: z.coerce.number().default(2),
  // Повтор транзакции, срезанной лимитами CPU/NET цепи (см. chain-retry.ts):
  // сколько раз переотправлять после первой отправки. 0 — повторов нет.
  BLOCKCHAIN_TX_RETRY_ATTEMPTS: z.coerce.number().default(3),
  // Пауза перед первым повтором, дальше удваивается (500/1000/2000мс): «не влезли
  // в блок» рассасывается за интервал блока, а ответа ждёт живой пайщик.
  BLOCKCHAIN_TX_RETRY_DELAY_MS: z.coerce.number().default(500),
  // Интервал блока цепи (мс) — для оценки времени LIB-блока, когда узел не отдаёт
  // last_irreversible_block_time напрямую (Story 9.6).
  BLOCKCHAIN_BLOCK_INTERVAL_MS: z.coerce.number().default(500),
  // Запас (мс) к границе финализации: ключ считается финализированным, только если
  // его last_updated не позже (время LIB − запас) — компенсирует оценку времени LIB
  // (Story 9.6).
  BLOCKCHAIN_FINALITY_MARGIN_MS: z.coerce.number().default(500),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  CHAIN_ID: z.string().min(1, { message: 'Не должно быть пустым' }),
  // coop_domain_db (CoopID, Story 1.4): отдельная БД в общем сервисе postgres.
  // Пароль — значением или файлом (*_FILE приоритетнее; путь /run/secrets/... в контейнере).
  // Дефолт-порт 5532 = host-маппинг существующего postgres (PG_HOST_PORT) для запуска вне контейнера.
  COOP_DOMAIN_DB_HOST: z.string().default('127.0.0.1'),
  COOP_DOMAIN_DB_PORT: z.coerce.number().default(5532),
  COOP_DOMAIN_DB_USERNAME: z.string().default('coop_app_user'),
  COOP_DOMAIN_DB_DATABASE: z.string().default('coop_domain_db'),
  COOP_DOMAIN_DB_PASSWORD: z.string().optional(),
  COOP_DOMAIN_DB_PASSWORD_FILE: z.string().optional(),
  // auth-v2 (CoopID): shared-токен вебхука authentik→controller (Story 1.5).
  AUTH_V2_WEBHOOK_TOKEN: z.string().optional(),
  AUTH_V2_WEBHOOK_TOKEN_FILE: z.string().optional(),
  // auth-v2 (CoopID, Story 1.6): секрет подписи session_binding_token (HS256) + адрес authentik.
  AUTH_V2_SESSION_BINDING_SECRET: z.string().optional(),
  AUTH_V2_SESSION_BINDING_SECRET_FILE: z.string().optional(),
  AUTHENTIK_INTERNAL_URL: z.string().default('http://authentik-server:9000'),
  // auth-v2 (CoopID, Эпик 11): admin-API токен authentik для записи пароля пайщику
  // (ensure user + set_password) — миграция «ключ→пароль» (11.4) и recovery-confirm (12.1).
  AUTHENTIK_ADMIN_TOKEN: z.string().optional(),
  AUTHENTIK_ADMIN_TOKEN_FILE: z.string().optional(),
  // auth-v2 (CoopID, Story 1.8): PEM приватного ключа (ES256K/secp256k1) permission `cert`
  // аккаунта vostok — им подписывается participant_certificate. Тот же ключ дериватится
  // в vostok.cert миграцией 052 (on-chain цепь обязана совпасть с ключом подписи).
  COOP_CERT_KEY: z.string().optional(),
  COOP_CERT_KEY_FILE: z.string().optional(),
  /**
   * Действие уходит в шину, когда его блок разобран целиком (следующий блок
   * или простой потока, ActionReleaseGate). Пока в очереди есть действия, на
   * простое каждые столько мс проверяется прогресс parser2 и группы в Redis.
   */
  BLOCKCHAIN_ACTION_RELEASE_POLL_MS: z
    .string()
    .default('100')
    .transform((val) => parseInt(val, 10)),
  /**
   * Страховка: действие без подтверждения разбора блока (Redis не ответил)
   * уходит в шину не позже этого срока — с предупреждением в журнал.
   */
  BLOCKCHAIN_ACTION_RELEASE_MAX_WAIT_MS: z
    .string()
    .default('5000')
    .transform((val) => parseInt(val, 10)),
  /**
   * Сколько мутация ждёт изменение своей транзакции из цепи, прежде чем
   * ответить «ещё идёт» (ADR-009, DEC-023). Обычно дельта приходит за доли
   * секунды — это верхняя граница, а не пауза.
   */
  BLOCKCHAIN_WRITE_WAIT_DELTA_MS: z
    .string()
    .default('3000')
    .transform((val) => parseInt(val, 10)),
  /**
   * Проверка «транзакция вошла в блок» (08.12.2026): пауза между опросами
   * головы цепи, пока транзакции нет в блоках. Блок выходит раз в полсекунды.
   */
  BLOCKCHAIN_TX_INCLUSION_POLL_MS: z.coerce.number().default(250),
  /**
   * Сколько ждать сверх срока транзакции, если блоки цепи не читаются вовсе:
   * после этого ответ «вошла ли транзакция, неизвестно».
   */
  BLOCKCHAIN_TX_INCLUSION_GRACE_MS: z.coerce.number().default(30000),
  /**
   * Сколько потребитель событий ждёт слушателей дельты (проекции в базе),
   * прежде чем будить ожидающие мутации и идти дальше. Барьер не даёт
   * медленному слушателю остановить разбор цепи.
   */
  BLOCKCHAIN_DELTA_LISTENERS_BARRIER_MS: z
    .string()
    .default('5000')
    .transform((val) => parseInt(val, 10)),
  /**
   * Story 4.4: глобальный выключатель ежечасного retention-крона архива
   * invalidated_entities/invalidated_entity_versions. На малом объёме (нынешний
   * кооператив) данные могут копиться годами — отключить кроном.
   */
  /**
   * Прогонять непринятые миграции самому при старте, не дожидаясь отдельной
   * команды. Нужно стендам: там база каждый раз создаётся с нуля, и без
   * миграций нет схемы CoopID (coop_domain_db) — сохранить ключ и записать
   * аудит некуда. Раньше это делал скрипт подъёма отдельным заходом и ради
   * этого караулил готовность контроллера, растягивая ребут.
   *
   * По умолчанию выключено: на проде миграции раскатывает релиз осознанно,
   * и самовольный прогон при каждом рестарте там недопустим. Включается явно
   * (`AUTO_MIGRATE=true` в окружении стенда).
   */
  AUTO_MIGRATE: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  BLOCKCHAIN_ARCHIVE_RETENTION_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  /**
   * Story 4.4: cron-расписание retention. Default — ежечасно. RETENTION_HORIZON_BLOCKS
   * (=1000) хардкод в BlockchainArchiveRetentionService — не вынесен в env намеренно
   * (свойство сети, не оператора).
   */
  BLOCKCHAIN_ARCHIVE_RETENTION_CRON: z.string().default('0 * * * *'),
  /**
   * Фабрика утверждений документов: напоминание председателю о редакциях,
   * ждущих решения совета. По умолчанию — по понедельникам в 9 утра.
   */
  DOCUMENT_APPROVAL_REMINDER_ENABLED: z
    .string()
    .default('true')
    .transform((val) => val === 'true'),
  DOCUMENT_APPROVAL_REMINDER_CRON: z.string().default('0 9 * * 1'),
  /** Перенос утверждений из настроек кооператива в цепь при старте узла (идемпотентен). */
  DOCUMENT_APPROVAL_SEED_ON_START: z
    .string()
    .default('true')
    .transform((val) => val === 'true'),
  /**
   * Story 6.5: при `true` mapper-fail (mapDeltaToBlockchainData → null) перестаёт
   * быть silent loss и поднимается `UnsupportedContractVersionError` из
   * `AbstractEntitySyncService.processDelta`. Парсер не ACK'ает delta — DLQ
   * сработает. Default `false` для не-ломать-прод-немедленно; включается после
   * подтверждения, что schema drift отсутствует (например на стенде).
   */
  BLOCKCHAIN_UNSUPPORTED_VERSION_STRICT: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  /**
   * Как часто пересчитывается отставание узла от головы цепи. Тик стоит один
   * RPC `get_info` и одно чтение Redis, поэтому дёшев; от него же зависит,
   * насколько быстро рабочий стол узнает, что узел вернулся в строй.
   */
  BLOCKCHAIN_SYNC_TICK_MS: z
    .string()
    .default('3000')
    .transform((val) => parseInt(val, 10)),
  /**
   * Отставание (в блоках), с которого рабочий стол считается неработоспособным
   * и закрывается заглушкой. Порог входа выше порога выхода намеренно —
   * см. `BLOCKCHAIN_SYNC_HEALTHY_LAG_BLOCKS`.
   */
  BLOCKCHAIN_SYNC_LAGGING_LAG_BLOCKS: z
    .string()
    .default('40')
    .transform((val) => parseInt(val, 10)),
  /**
   * Отставание, ниже которого узел снова считается догнавшим. Обязано быть
   * меньше порога входа: на живой сети отставание колеблется вокруг границы, и
   * при одном пороге заглушка замигает посреди работы.
   */
  BLOCKCHAIN_SYNC_HEALTHY_LAG_BLOCKS: z
    .string()
    .default('10')
    .transform((val) => parseInt(val, 10)),
  /**
   * Сколько тиков подряд узел обязан продержаться у головы, чтобы заглушка
   * снялась. Вторая половина гистерезиса: порог по блокам гасит дрожание
   * амплитуды, счётчик тиков — дрожание по времени.
   */
  BLOCKCHAIN_SYNC_HEALTHY_TICKS: z
    .string()
    .default('3')
    .transform((val) => parseInt(val, 10)),
  /**
   * Окно, после которого неподвижный курсор парсера считается обрывом чтения
   * цепи, а не медленным догоном. Курсор обновляется на каждом обработанном
   * блоке, поэтому тишина дольше нескольких десятков секунд — это остановка.
   */
  BLOCKCHAIN_SYNC_STALE_CURSOR_SECONDS: z
    .string()
    .default('60')
    .transform((val) => parseInt(val, 10)),

  // Параметры VAPID для web push
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  VAPID_PUBLIC_KEY: z.string().min(1, { message: 'VAPID_PUBLIC_KEY не должен быть пустым' }),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  VAPID_PRIVATE_KEY: z.string().min(1, { message: 'VAPID_PRIVATE_KEY не должен быть пустым' }),
  VAPID_SUBJECT: z.string().default('mailto:admin@coopenomics.world'),

  // Параметры блокчейна
  ROOT_SYMBOL: z.string().default('AXON'),
  ROOT_GOVERN_SYMBOL: z.string().default('RUB'),
  ROOT_PRECISION: z
    .string()
    .default('4')
    .transform((val) => parseInt(val, 10)),
  ROOT_GOVERN_PRECISION: z
    .string()
    .default('4')
    .transform((val) => parseInt(val, 10)),

  // Параметры Matrix
  MATRIX_HOMESERVER_URL: z.string().default('https://matrix.coopenomics.world'),
  MATRIX_ADMIN_USERNAME: z.string(),
  MATRIX_ADMIN_PASSWORD: z.string(),
  MATRIX_CLIENT_URL: z.string().default('https://element.coopenomics.world'),
  MATRIX_COMMON_ROOM_ID: z.string().optional(),

  // Параметры Sentry для отслеживания ошибок
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  SENTRY_DSN: z.string().optional().describe('Sentry DSN для отслеживания ошибок'),

  // Параметры GitHub
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  GITHUB_TOKEN: z.string().optional().describe('GitHub токен для доступа к API'),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  GITHUB_API_URL: z.string().optional().describe('Адрес GitHub API; не задан — https://api.github.com'),

  // Клиент card.coop в CoopID кооператива (карта кооператора, story 7.0/7.6). Те же значения
  // получает блюпринт coopid-cardcoop-client через окружение authentik; расширение доносит
  // их в реестр сети подписанным документом. Пустой секрет = подключение не отправляется.
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  CARDCOOP_CLIENT_ID: z.string().optional().describe('client_id клиента card.coop в CoopID кооператива'),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  CARDCOOP_CLIENT_SECRET: z.string().optional().describe('client_secret того же клиента'),
  CARDCOOP_OIDC_ISSUER: z
    .string()
    .optional()
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Issuer OIDC-провайдера cardcoop в CoopID кооператива — точно как в токенах'),

  // Параметры LiveKit для секретаря-агента
  LIVEKIT_URL: z.string().optional().describe('LiveKit server URL (ws://livekit:7880)'),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  LIVEKIT_API_KEY: z.string().optional().describe('LiveKit API key для генерации токенов'),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  LIVEKIT_API_SECRET: z.string().optional().describe('LiveKit API secret для генерации токенов'),

  // Параметры геокодера (провайдер-агностично; реализация выбирается через GEOCODER_PROVIDER)
  GEOCODER_PROVIDER: z
    .enum(['yandex', 'noop'])
    .default('noop')
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Провайдер геокодинга адресов: yandex | noop (отключён). Будущие: google, maps.me'),
  GEOCODER_API_KEY: z
    .string()
    .optional()
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('API ключ выбранного провайдера геокодинга'),
  GEOCODER_BASE_URL: z
    .string()
    .optional()
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Базовый URL HTTP API геокодера (пусто — дефолт провайдера)'),
  GEOCODER_RATE_LIMIT_RPS: z
    .string()
    .default('10')
    .transform((val) => parseInt(val, 10))
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Локальный rate-limit на запросы к провайдеру геокодинга (req/sec)'),
  GEOCODER_TIMEOUT_MS: z
    .string()
    .default('5000')
    .transform((val) => parseInt(val, 10))
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Таймаут одиночного HTTP-запроса к провайдеру геокодинга (ms)'),

  // Параметры OpenAI Whisper для STT
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  OPENAI_API_KEY: z.string().optional().describe('OpenAI API ключ для Whisper STT'),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  OPENAI_BASE_URL: z.string().optional().describe('Базовый URL для Whisper API (через chatcoop-proxy nginx)'),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  WHISPER_MODEL: z.string().default('whisper-1').describe('Модель Whisper для STT'),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  WHISPER_LANGUAGE: z.string().default('ru').describe('Язык для Whisper STT'),

  // Файловое хранилище (MinIO в dev/контуре кооператива; S3 в проде по плану E59-N).
  // MINIO_ENDPOINT без default: если не задан — file storage стартует в no-op,
  // HeadBucket не делается, операции get/put отдают понятную ошибку.
  MINIO_ENDPOINT: z
    .string()
    .optional()
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Endpoint S3-совместимого бэкенда; в compose — service name. Пусто = file storage отключён.'),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  MINIO_ACCESS_KEY: z.string().default('minioadmin').describe('Access-key для MinIO/S3'),
  // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
  MINIO_SECRET_KEY: z.string().default('minioadmin').describe('Secret-key для MinIO/S3'),
  MINIO_BUCKET: z
    .string()
    .optional()
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Имя физического бакета; по умолчанию `coop-${COOPNAME}`'),
  FILE_STORAGE_SIGNING_SECRET: z
    .string()
    .optional()
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('HMAC-секрет для подписи read-URL; пусто — берётся SERVER_SECRET'),
  FILE_STORAGE_PUBLIC_BASE_URL: z
    .string()
    .optional()
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('База публичного URL контроллера для read-URL; пусто — берётся BACKEND_URL'),

  // apps-catalog proxy (Story 9.5.b). Витрина remote-пакетов — это HTTP-прокси
  // через controller → catalog-operator /v1/public/packages. Браузер напрямую в каталог
  // не ходит, admin-secret в SPA не утекает (см. architecture-choice C).
  APPS_CATALOG_OPERATOR_URL: z
    .string()
    .optional()
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Base URL catalog-operator (apps-catalog). Пусто = резолвер вернёт пустой список (degraded mode).'),
  APPS_CATALOG_OPERATOR_API_KEY: z
    .string()
    .optional()
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Admin API ключ для apps-catalog. Пусто = degraded mode.'),

  // Subscription proxy (Story 9.3.b-sub). Активация подписки идёт через
  // catalog-delivery tenant-scoped endpoint, который требует tenant JWT, выписанный
  // catalog-operator'ом на конкретного кооператива-партнёра. tenant JWT хранится
  // ТОЛЬКО на сервере кооператива (не на каталоге восхода).
  APPS_CATALOG_DELIVERY_URL: z
    .string()
    .optional()
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Base URL catalog-delivery (apps-catalog tenant API). Пусто = subscribe mutation в degraded mode.'),
  // Публичный адрес catalog-delivery для компьютера издателя: стол разработчика
  // подставляет его в команды набора издателя (487-37). Пусто — адрес узла,
  // если он https.
  APPS_CATALOG_PUBLIC_URL: z
    .string()
    .optional()
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до подключения переводов
    .describe('Публичный адрес каталога приложений для команд набора издателя (https://catalog.example).'),
  APPS_CATALOG_TENANT_JWT: z
    .string()
    .optional()
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Статический tenant JWT (только отладка: catalog-delivery выписывает их на 30 минут). В production coopback сам выпускает и обновляет JWT ключом разрешения catalog из хранилища.'),

  // E12-3: доставка фронт-частей расширений. install.js берётся из
  // volume-кэша orchestrator'а (только реально установленные у кооператива
  // пакеты, sha256 проверен), а не из публичного каталога.
  ORCHESTRATOR_URL: z
    .string()
    .optional()
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Base URL orchestrator-сервиса контура (http://orchestrator:4000). Пусто = fallback на прямой catalog-operator путь (degraded, без фильтра установленности).'),
  // Режим разработки приложений каталога (`app-kit dev`): приложение из исходников
  // разработчика без выпуска и без согласия председателя. Только стенд разработки:
  // с NODE_ENV=production и в основной сети ядро не стартует (AppDevSessionService).
  APPS_DEV_MODE: z
    .string()
    .optional()
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('true — режим разработки приложений каталога (app-kit dev) на стенде разработки. По умолчанию выключен; на узлах тестовой и основной сети запрещён.'),
  // Шина событий приложений каталога (487-42): срок и предел журнала в Redis узла.
  // Пустая строка из .env — «значение не задано»: без этого coerce дал бы 0 и отказ при старте.
  APPS_BUS_RETENTION_DAYS: z
    .preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(1).default(7))
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Сколько суток поток шины событий приложений хранит события. Приложение, которое не работало дольше, получает отметку о пропуске и пересчитывает данные целиком.'),
  APPS_BUS_MAX_LEN: z
    .preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(1000).default(500000))
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Предел числа событий в одном потоке шины приложений: страховка памяти Redis узла поверх срока хранения.'),
  MIN_SOVIET_MEMBERS_COUNT: z
    .string()
    .optional()
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Минимум членов совета при install; пусто — 3 на production, 1 на development/test'),
  AGENDA_DISCUSSION_NOTIFY_INTERVAL_MS: z
    .preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(1000).default(600000))
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Период пакетной отправки уведомлений членам совета о новых сообщениях в обсуждениях повестки, мс (по умолчанию 600000 — 10 минут)'),
  // Экспорт реестров и подписанных документов кооператива (FF5-6).
  DATA_EXPORT_STORAGE_DIR: z
    .string()
    .optional()
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Каталог временного хранения готовых архивов экспорта; пусто — os.tmpdir()/coop-data-exports'),
  DATA_EXPORT_FILE_TTL_SECONDS: z
    .preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(60).default(86400))
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Срок хранения готового архива экспорта на диске, секунд (по умолчанию 86400 — 24 часа)'),
  DATA_EXPORT_DOWNLOAD_TOKEN_TTL_SECONDS: z
    .preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(30).max(600).default(120))
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Срок действия одноразовой ссылки скачивания архива экспорта, секунд (по умолчанию 120)'),
  DATA_EXPORT_MAX_ACTIVE_JOBS: z
    .preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(1).max(10).default(2))
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Максимум одновременно активных заданий экспорта (в очереди или в работе) на кооператив'),
  DATA_EXPORT_MAX_ARCHIVE_BYTES: z
    .preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(1048576).default(10737418240))
    // i18n-ignore: описание переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .describe('Предел размера одного архива экспорта в байтах (по умолчанию 10 ГБ)'),
}).merge(intercoopEnvSchema);

const envInput = isSchemaGeneration ? { ...PLACEHOLDER_ENV_DEFAULTS, ...process.env } : process.env;

// Валидация переменных окружения
const envVars = envVarsSchema.safeParse(envInput);

if (!envVars.success) {
  const formattedErrors = envVars.error.format();

  const errorMessages = Object.keys(formattedErrors)
    .filter((key) => key !== '_errors')
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    .map((key) => `${key}: параметр не установлен`)
    .join('\n');

  const hint = isSchemaGeneration
    // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
    ? '\n(Режим CONTROLLER_SCHEMA_GEN: проверьте, что новые обязательные поля добавлены в PLACEHOLDER_ENV_DEFAULTS в src/config/placeholder-env.ts.)\n'
    : '\n';
  console.error('❌ Ошибка конфигурации:\n', errorMessages, hint);
  process.exit(1); // Завершаем приложение в случае ошибки
}

// Экспорт настроек
export default {
  env: envVars.data.NODE_ENV,
  log_level: envVars.data.LOG_LEVEL ?? (envVars.data.NODE_ENV === 'development' ? 'debug' : 'info'),
  auto_migrate: envVars.data.AUTO_MIGRATE,
  backend_url: envVars.data.BACKEND_URL,
  frontend_url: envVars.data.FRONTEND_URL,
  port: envVars.data.PORT,
  server_secret: envVars.data.SERVER_SECRET,
  trust_proxy: parseTrustProxy(envVars.data.TRUST_PROXY),
  timezone: envVars.data.TIMEZONE,
  coopDomainDb: {
    host: envVars.data.COOP_DOMAIN_DB_HOST,
    port: envVars.data.COOP_DOMAIN_DB_PORT,
    username: envVars.data.COOP_DOMAIN_DB_USERNAME,
    database: envVars.data.COOP_DOMAIN_DB_DATABASE,
    // Ленивый геттер: отсутствие секрет-файла бьёт только по потребителям
    // coop_domain_db (миграция V2.4.0+), а не по импорту config всем coopback'ом.
    get password(): string {
      const file = envVars.data!.COOP_DOMAIN_DB_PASSWORD_FILE;
      if (file) {
        try {
          return fs.readFileSync(file, 'utf-8').trim();
        } catch (e) {
          // i18n-ignore: описание/валидация переменной окружения для схемы конфигурации при старте, до пайщика не доходит
          throw new Error(`COOP_DOMAIN_DB_PASSWORD_FILE недоступен (${file}): ${e instanceof Error ? e.message : e}`);
        }
      }
      return envVars.data!.COOP_DOMAIN_DB_PASSWORD ?? '';
    },
  },
  authV2: {
    authentikInternalUrl: envVars.data.AUTHENTIK_INTERNAL_URL,
    get webhookToken(): string {
      const file = envVars.data!.AUTH_V2_WEBHOOK_TOKEN_FILE;
      if (file) {
        try {
          return fs.readFileSync(file, 'utf-8').trim();
        } catch {
          return '';
        }
      }
      return envVars.data!.AUTH_V2_WEBHOOK_TOKEN ?? '';
    },
    get sessionBindingSecret(): string {
      const file = envVars.data!.AUTH_V2_SESSION_BINDING_SECRET_FILE;
      if (file) {
        try {
          return fs.readFileSync(file, 'utf-8').trim();
        } catch {
          return '';
        }
      }
      return envVars.data!.AUTH_V2_SESSION_BINDING_SECRET ?? '';
    },
    // auth-v2 (CoopID, Эпик 11): admin-токен authentik для записи пароля пайщику.
    // '' при отсутствии — адаптер бросает явную ошибку конфигурации при попытке записи.
    get authentikAdminToken(): string {
      const file = envVars.data!.AUTHENTIK_ADMIN_TOKEN_FILE;
      if (file) {
        try {
          return fs.readFileSync(file, 'utf-8').trim();
        } catch {
          return '';
        }
      }
      return envVars.data!.AUTHENTIK_ADMIN_TOKEN ?? '';
    },
    // PEM cert-ключа: многострочный, .trim() убирает только хвостовой перевод строки
    // (createPrivateKey терпим к нему). '' при отсутствии — потребитель (CertificateService)
    // отдаёт явную ошибку конфигурации, не падая на импорте config.
    get certKey(): string {
      const file = envVars.data!.COOP_CERT_KEY_FILE;
      if (file) {
        try {
          return fs.readFileSync(file, 'utf-8').trim();
        } catch {
          return '';
        }
      }
      return envVars.data!.COOP_CERT_KEY ?? '';
    },
  },
  blockchain: {
    url: envVars.data.BLOCKCHAIN_RPC,
    rpcList: envVars.data.BLOCKCHAIN_RPC_LIST.length
      ? envVars.data.BLOCKCHAIN_RPC_LIST
      : [envVars.data.BLOCKCHAIN_RPC],
    rpcHealthCheckIntervalMs: envVars.data.BLOCKCHAIN_RPC_HEALTHCHECK_INTERVAL_MS,
    rpcTimeoutMs: envVars.data.BLOCKCHAIN_RPC_TIMEOUT_MS,
    rpcQuorumSize: envVars.data.BLOCKCHAIN_RPC_QUORUM_SIZE,
    txRetryAttempts: envVars.data.BLOCKCHAIN_TX_RETRY_ATTEMPTS,
    txRetryDelayMs: envVars.data.BLOCKCHAIN_TX_RETRY_DELAY_MS,
    blockIntervalMs: envVars.data.BLOCKCHAIN_BLOCK_INTERVAL_MS,
    finalityMarginMs: envVars.data.BLOCKCHAIN_FINALITY_MARGIN_MS,
    id: envVars.data.CHAIN_ID,
    /** Узел работает в основной сети. Любая другая цепь (тестовая, локальная) — false. */
    is_mainnet: envVars.data.CHAIN_ID === MAINNET_CHAIN_ID,
    root_symbol: envVars.data.ROOT_SYMBOL,
    root_govern_symbol: envVars.data.ROOT_GOVERN_SYMBOL,
    root_precision: envVars.data.ROOT_PRECISION,
    root_govern_precision: envVars.data.ROOT_GOVERN_PRECISION,
    action_release_poll_ms: envVars.data.BLOCKCHAIN_ACTION_RELEASE_POLL_MS,
    action_release_max_wait_ms: envVars.data.BLOCKCHAIN_ACTION_RELEASE_MAX_WAIT_MS,
    write_wait_delta_ms: envVars.data.BLOCKCHAIN_WRITE_WAIT_DELTA_MS,
    tx_inclusion_poll_ms: envVars.data.BLOCKCHAIN_TX_INCLUSION_POLL_MS,
    tx_inclusion_grace_ms: envVars.data.BLOCKCHAIN_TX_INCLUSION_GRACE_MS,
    delta_listeners_barrier_ms: envVars.data.BLOCKCHAIN_DELTA_LISTENERS_BARRIER_MS,
    archive_retention_enabled: envVars.data.BLOCKCHAIN_ARCHIVE_RETENTION_ENABLED,
    archive_retention_cron: envVars.data.BLOCKCHAIN_ARCHIVE_RETENTION_CRON,
    unsupported_version_strict: envVars.data.BLOCKCHAIN_UNSUPPORTED_VERSION_STRICT,
    sync_tick_ms: envVars.data.BLOCKCHAIN_SYNC_TICK_MS,
    sync_lagging_lag_blocks: envVars.data.BLOCKCHAIN_SYNC_LAGGING_LAG_BLOCKS,
    sync_healthy_lag_blocks: envVars.data.BLOCKCHAIN_SYNC_HEALTHY_LAG_BLOCKS,
    sync_healthy_ticks: envVars.data.BLOCKCHAIN_SYNC_HEALTHY_TICKS,
    sync_stale_cursor_seconds: envVars.data.BLOCKCHAIN_SYNC_STALE_CURSOR_SECONDS,
  },
  document_approval: {
    reminder_enabled: envVars.data.DOCUMENT_APPROVAL_REMINDER_ENABLED,
    reminder_cron: envVars.data.DOCUMENT_APPROVAL_REMINDER_CRON,
    seed_on_start: envVars.data.DOCUMENT_APPROVAL_SEED_ON_START,
  },
  jwt: {
    secret: envVars.data.JWT_SECRET,
    accessExpirationMinutes: envVars.data.JWT_ACCESS_EXPIRATION_MINUTES,
    refreshExpirationDays: envVars.data.JWT_REFRESH_EXPIRATION_DAYS,
    resetPasswordExpirationMinutes: envVars.data.JWT_RESET_PASSWORD_EXPIRATION_MINUTES,
    verifyEmailExpirationMinutes: envVars.data.JWT_VERIFY_EMAIL_EXPIRATION_MINUTES,
    inviteExpirationMinutes: envVars.data.JWT_INVITE_EXPIRATION_MINUTES,
  },
  email: {
    smtp: {
      host: envVars.data.SMTP_HOST,
      port: envVars.data.SMTP_PORT,
      auth: {
        user: envVars.data.SMTP_USERNAME,
        pass: envVars.data.SMTP_PASSWORD,
      },
    },
    from: envVars.data.EMAIL_FROM,
    relay: {
      url: envVars.data.EMAIL_RELAY_URL,
      token: envVars.data.EMAIL_RELAY_TOKEN,
    },
  },
  coopname: envVars.data.COOPNAME,
  min_soviet_members_count: envVars.data.MIN_SOVIET_MEMBERS_COUNT
    ? parseInt(envVars.data.MIN_SOVIET_MEMBERS_COUNT, 10)
    : envVars.data.NODE_ENV === 'production'
      ? 3
      : 1,
  graphql_service: envVars.data.GRAPHQL_SERVICE,
  provider_base_url: envVars.data.PROVIDER_BASE_URL,
  provider_bearer_token: envVars.data.PROVIDER_BEARER_TOKEN,
  billing: {
    hub_mode: envVars.data.BILLING_HUB_MODE,
    cron_expression: envVars.data.BILLING_CRON_EXPRESSION,
    // Проверка бака AXON спиц — отдельный, частый такт: хаб передаёт баланс
    // провайдеру, тот решает — объём месяца по дате, квант или NOT_DUE
    // (@ant 17.10.2026).
    package_cron_expression: envVars.data.BILLING_PACKAGE_CRON_EXPRESSION,
    // Квант бака для подсказки в кабинете кооператива (решение — у провайдера).
    package_low_water_axon: envVars.data.BILLING_PACKAGE_LOW_WATER_AXON,
    // Окно среднего расхода членского кошелька для метрики запаса
    // (BillingReserveMetricsService): тревога «запас меньше недели» считает
    // сутки по фактическим списаниям журнала хаба, а не по остатку AXON.
    reserve_window_days: envVars.data.BILLING_RESERVE_WINDOW_DAYS,
    // Список коопов — из on-chain `registrator.coops` через ProviderService
    // (см. BillingCronService.activeCoopnames). Env-override отсутствует.
    // Подписант списаний — ведущий сети (аккаунт узла, config.coopname);
    // отдельного BILLING_CRON_PAYER больше нет: пайщик-плательщик = сам
    // кооператив, владелец w.wal.bill.
  },
  postgres: {
    host: envVars.data.POSTGRES_HOST,
    port: envVars.data.POSTGRES_PORT,
    username: envVars.data.POSTGRES_USERNAME,
    password: envVars.data.POSTGRES_PASSWORD,
    database: envVars.data.POSTGRES_DATABASE,
  },
  redis: {
    host: envVars.data.REDIS_HOST,
    port: envVars.data.REDIS_PORT,
    password: envVars.data.REDIS_PASSWORD,
  },
  vapid: {
    public_key: envVars.data.VAPID_PUBLIC_KEY,
    private_key: envVars.data.VAPID_PRIVATE_KEY,
    subject: envVars.data.VAPID_SUBJECT,
  },
  matrix: {
    homeserver_url: envVars.data.MATRIX_HOMESERVER_URL,
    client_url: envVars.data.MATRIX_CLIENT_URL,
    admin_username: envVars.data.MATRIX_ADMIN_USERNAME,
    admin_password: envVars.data.MATRIX_ADMIN_PASSWORD,
    common_room_id: envVars.data.MATRIX_COMMON_ROOM_ID,
  },
  sentry: {
    dsn: envVars.data.SENTRY_DSN,
  },
  github: {
    token: envVars.data.GITHUB_TOKEN,
    api_url: envVars.data.GITHUB_API_URL,
  },
  cardcoop_client: {
    client_id: envVars.data.CARDCOOP_CLIENT_ID,
    client_secret: envVars.data.CARDCOOP_CLIENT_SECRET,
    issuer: envVars.data.CARDCOOP_OIDC_ISSUER,
  },
  livekit: {
    url: envVars.data.LIVEKIT_URL,
    api_key: envVars.data.LIVEKIT_API_KEY,
    api_secret: envVars.data.LIVEKIT_API_SECRET,
  },
  openai: {
    api_key: envVars.data.OPENAI_API_KEY,
    base_url: envVars.data.OPENAI_BASE_URL,
    whisper_model: envVars.data.WHISPER_MODEL,
    whisper_language: envVars.data.WHISPER_LANGUAGE,
  },
  geocoder: {
    provider: envVars.data.GEOCODER_PROVIDER,
    api_key: envVars.data.GEOCODER_API_KEY,
    base_url: envVars.data.GEOCODER_BASE_URL,
    rate_limit_rps: envVars.data.GEOCODER_RATE_LIMIT_RPS,
    timeout_ms: envVars.data.GEOCODER_TIMEOUT_MS,
  },
  file_storage: {
    endpoint: envVars.data.MINIO_ENDPOINT,
    access_key: envVars.data.MINIO_ACCESS_KEY,
    secret_key: envVars.data.MINIO_SECRET_KEY,
    bucket: envVars.data.MINIO_BUCKET || `coop-${envVars.data.COOPNAME}`,
    signing_secret: envVars.data.FILE_STORAGE_SIGNING_SECRET || envVars.data.SERVER_SECRET,
    public_base_url: envVars.data.FILE_STORAGE_PUBLIC_BASE_URL || envVars.data.BACKEND_URL,
  },
  apps_catalog: {
    url: envVars.data.APPS_CATALOG_OPERATOR_URL,
    api_key: envVars.data.APPS_CATALOG_OPERATOR_API_KEY,
  },
  apps_catalog_auth: {
    url: envVars.data.APPS_CATALOG_DELIVERY_URL,
    tenant_jwt: envVars.data.APPS_CATALOG_TENANT_JWT,
  },
  orchestrator: {
    url: envVars.data.ORCHESTRATOR_URL,
  },
  apps_bus: {
    // Шина работает на узле с приложениями каталога: без оркестратора читать её некому.
    enabled: Boolean(envVars.data.ORCHESTRATOR_URL),
    retention_days: envVars.data.APPS_BUS_RETENTION_DAYS,
    max_len: envVars.data.APPS_BUS_MAX_LEN,
  },
  agenda_discussion: {
    notify_interval_ms: envVars.data.AGENDA_DISCUSSION_NOTIFY_INTERVAL_MS,
  },
  intercoop: buildIntercoopConfig(envVars.data, {
    backendUrl: envVars.data.BACKEND_URL,
    blockchainRpc: envVars.data.BLOCKCHAIN_RPC,
  }),
  data_export: {
    storage_dir: envVars.data.DATA_EXPORT_STORAGE_DIR?.trim() || path.join(os.tmpdir(), 'coop-data-exports'),
    file_ttl_seconds: envVars.data.DATA_EXPORT_FILE_TTL_SECONDS,
    download_token_ttl_seconds: envVars.data.DATA_EXPORT_DOWNLOAD_TOKEN_TTL_SECONDS,
    max_active_jobs: envVars.data.DATA_EXPORT_MAX_ACTIVE_JOBS,
    max_archive_bytes: envVars.data.DATA_EXPORT_MAX_ARCHIVE_BYTES,
  },
};
