---
tags:
  - Разработчик
---

# Эксплуатация узла Федерации, метрики и стенд `three-coop`

## Переменные окружения `INTERCOOP_*`

Параметры движка федерации валидируются при старте контроллера схемой `intercoopEnvSchema` (`components/controller/src/config/intercoop.config.ts`):

| Переменная | По умолчанию | Описание |
| --- | --- | --- |
| `INTERCOOP_ENABLED` | `false` | Включает фоновые процессы и метрики движка федерации (`true` / `1`) |
| `INTERCOOP_PUBLIC_URL` | `BACKEND_URL` | Публичный HTTPS-адрес узла, объявляемый в `/.well-known/coopenomics-intercoop.json` |
| `INTERCOOP_PUBLIC_RPC_URL` | `BLOCKCHAIN_RPC` | Публичный read-only RPC-адрес подсети COOPOS для проверки подписей и хэшей контрактов партнёрами |
| `INTERCOOP_MANIFEST_URLS` | `""` | Список URL зеркал `compatibility-manifest.json` через запятую (S3 / Gitea / GitHub / IPFS) |
| `INTERCOOP_ANO_PUBKEY` | `""` | Публичный ключ АНО для локальной проверки подписи манифеста совместимости |
| `INTERCOOP_JURISDICTION` | `RU` | Код юрисдикции узла (`ISO-3166-1 alpha-2`, 2..16 символов) |
| `INTERCOOP_PROTOCOL_MIN` | `1` | Минимальная поддерживаемая мажорная версия протокола |
| `INTERCOOP_PROTOCOL_MAX` | `1` | Максимальная поддерживаемая мажорная версия протокола |
| `INTERCOOP_MAX_HOPS` | `10` | Максимальная длина маршрута в графе (`1..32`) |
| `INTERCOOP_HOLD_TTL_SEC` | `600` | Срок жизни `HoldTicket` в секундах (минимум `60`) |
| `INTERCOOP_RESERVE_RATE_LIMIT` | `60` | Лимит запросов `Reserve` в минуту на одно ребро |
| `INTERCOOP_MAX_ACTIVE_HOLDS` | `50` | Максимум одновременных активных `HoldTicket` на одно ребро |
| `INTERCOOP_CHANGELOG_RETENTION_DAYS` | `30` | Горизонт хранения журнала `intercoop_changelog` до компактизации, сутки |
| `INTERCOOP_MANIFEST_CACHE_TTL_SEC` | `21600` | Срок локального кэша манифеста совместимости, секунды (6 часов) |
| `INTERCOOP_CLEARING_HALF_LIFE_DAYS` | `90` | Период полураспада веса клиринга `W_clear`, сутки |
| `INTERCOOP_CLEARING_ALPHA` | `1` | Коэффициент `α` приоритета встречного гашения в `Score(W_clear, Δ_net)` |
| `INTERCOOP_AUTH_WINDOW_SEC` | `300` | Допустимое расхождение часов `±X-Timestamp`, секунды (минимум `30`) |
| `INTERCOOP_REPLAY_TTL_SEC` | `360` | Время хранения слота replay-защиты в Redis, секунды (минимум `300`) |
| `INTERCOOP_KEY_CACHE_TTL_SEC` | `300` | Время кэширования ключей разрешений партнёров в Redis, секунды |
| `INTERCOOP_UNREACHABLE_DEGRADE_SEC` | `300` | Длительность недоступности партнёра до автоперевода в `DEGRADED`, секунды |
| `INTERCOOP_ATTESTATION_CRON` | `0 3 * * *` | Расписание плановой переаттестации контрактов партнёров (cron) |
| `INTERCOOP_RPC_TIMEOUT_MS` | `5000` | Таймаут read-only запросов к RPC чужих подсетей, мс |
| `INTERCOOP_HTTP_TIMEOUT_MS` | `10000` | Таймаут исходящих HTTP-запросов к узлам-партнёрам, мс |

Дополнительно `INTERCOOP_METRICS_INTERVAL_MS` (по умолчанию `60000` мс) задаёт период обновления gauge-метрик Prometheus.

## Конфигурация Nginx узла

Готовый шаблон проксирования находится в `infra/coopid/nginx/intercoop.conf` и подключается в `server`-блок публичного прокси узла. Он обеспечивает три обязательных требования протокола:

1. `location = /.well-known/coopenomics-intercoop.json` — без кэширования (`proxy_cache off`, `Cache-Control: no-store, no-cache, must-revalidate`).
2. `location = /intercoop/changes/stream` — SSE без буферизации (`proxy_buffering off`, `X-Accel-Buffering: no`, `proxy_read_timeout 3600s`, `proxy_http_version 1.1`, `Connection ""`).
3. `location ^~ /intercoop/` — лимит тела запроса `client_max_body_size 25m` под комплекты подписанных документов (`DocumentBundle`).

```nginx
location = /.well-known/coopenomics-intercoop.json {
    set $coopback_host coopback;
    proxy_pass http://$coopback_host:2998/.well-known/coopenomics-intercoop.json;
    proxy_cache off;
    expires off;
    add_header Cache-Control "no-store, no-cache, must-revalidate" always;
    proxy_http_version 1.1;
}

location = /intercoop/changes/stream {
    set $coopback_host coopback;
    proxy_pass http://$coopback_host:2998;
    proxy_buffering off;
    proxy_cache off;
    chunked_transfer_encoding on;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    add_header X-Accel-Buffering no always;
    proxy_set_header Connection "";
    proxy_http_version 1.1;
}

location ^~ /intercoop/ {
    set $coopback_host coopback;
    client_max_body_size 25m;
    proxy_pass http://$coopback_host:2998;
    proxy_read_timeout 120s;
    proxy_send_timeout 120s;
    proxy_http_version 1.1;
}
```

## Prometheus-метрики и структурированный журнал

`IntercoopMetricsService` публикует 7 метрик на общем эндпоинте контроллера `GET /metrics`:

| Метрика | Тип | Метки | Что измеряет |
| --- | --- | --- | --- |
| `intercoop_lag_seconds` | Gauge | `peer`, `app` | Задержка синхронизации журнала репликации по ребру и приложению, секунды |
| `intercoop_log_size` | Gauge | `app` | Количество записей в локальном журнале `intercoop_changelog` по приложению |
| `intercoop_link_state` | Gauge | `peer` | Текущее состояние связи (`0=proposed`, `1=active`, `2=degraded`, `3=paused`, `4=suspended`, `5=closed`) |
| `intercoop_holds_total` | Counter | `peer`, `result` | Счётчик операций двухфазного резерва (`reserved`, `committed`, `released`, `expired`, `compensated`, `rejected`) |
| `intercoop_verify_failed_total` | Counter | `peer`, `kind` | Счётчик отказов проверок (`auth_signature`, `replay`, `attestation`, `manifest`, `envelope_signature`, `ledger_hash`, `document_bundle`, `rate_limit`) |
| `intercoop_edge_balance` | Gauge | `peer`, `unit` | Чистое открытое сальдо по ребру (`outbound - inbound`) в учётной валюте |
| `intercoop_clearing_weight` | Gauge | `peer` | Актуальный затухающий он-чейн вес клиринга `W_clear` по ребру |

Рекомендуемые правила оповещения:

- `intercoop_link_state == 2` более 5 минут — связь перешла в `DEGRADED`, требуется проверка аттестации или доступности партнёра;
- `intercoop_lag_seconds > 60` — отставание репликации каталогов;
- рост `increase(intercoop_verify_failed_total{kind="ledger_hash"}[5m]) > 0` — расхождение контрольного хэша `Hₙ` книги обязательств;
- рост `increase(intercoop_verify_failed_total{kind="rate_limit"}[10m]) >= 5` — угроза DoS и риск автодеградации ребра.

Все значимые отказы и события протокола пишутся в журнал контроллера с префиксом `intercoop_audit` в структурированном JSON (`subsystem`, `code`, `action`, `outcome`, `peer`, `edge_key`, `app`, `details`, `timestamp`).

## Сквозной стенд из трёх кооперативов (`three-coop`)

Для комплексной проверки ядра Федерации в CI (workflow `.github/workflows/three-coop.yaml`, скрипт `components/boot/scripts/three_coop_test.sh`) поднимается автоматизированный стенд из трёх независимых узлов в двух разных блокчейн-подсетях COOPOS:

- **Подсеть 1 COOPOS (`node-subnet1`):** `coopa` и транзитный `coopc` (с подключённым `SOVIET_ROBOT_PORT`);
- **Подсеть 2 COOPOS (`node-subnet2`):** `coopb` с независимым `chain_id`;
- На каждом узле в строго изолированной `internal`-сети Docker без прямого выхода к чужим узлам работает контейнерное приложение `@coopenomics/intercoop-probe`;
- Весь межузловой HTTP/SSE-трафик проходит через перехватчик `traffic-tap` для автоматизированного аудита отсутствия анкетных ПДн.

Сквозной набор (`components/boot/src/tests/intercoop.test.ts` и 4 файла реестра `test-registry/intercoop.*.yaml`) проверяет 10 сценариев и все 20 NFR:

1. Взаимное членство в одной и разных подсетях, аттестацию `ANO_SIGNED` и `PINNED_CUSTOM`, подключение Уровня 2, авто-`DEGRADED` при подмене хэша и автовозврат в `ACTIVE`.
2. Равную репликацию каталога в графе с циклом (`0` петель, `< 1 с` на переход, `< 3 с` на `A → C → B`).
3. Сквозную операцию `A → C → B` с передачей `route_nodes`/`route_length`, автоподписью заявления о трансляции паевого взноса и транзитным оформлением через `SOVIET_ROBOT_PORT` (`< 3 с` p95 на Фазе 1).
4. Гонку `≥ 20` конкурентных заявок на остаток `1` (`0` двойных заказов, `< 200 мс` сериализация).
5. Аварийный `INTERCOOP_HOLD_EXPIRED` с компенсацией вперёд, возвратом паевого взноса и уведомлением пайщика.
6. Паузу `C` решением Совета (`PAUSED`) → мгновенную перестройку на обходное ребро, `0 %` отказов внутренних процессов и возврат потока по весу `W_clear` после возобновления.
7. Разрыв связи старше горизонта компактизации (`410 Gone`) → восстановление по снимку с `0` потерь.
8. Нагрузочную проверку DoS-лимитов `Reserve` (`60/мин`, `50` активных, `5` превышений за `10 мин` → авто-`DEGRADED`).
9. Встречный клиринг, сверку `Hₙ`, искусственное расхождение `INTERCOOP_LEDGER_HASH_MISMATCH`, закрытие периода единым двусторонним Актом сверки, банковское погашение и выход `SUSPENDED` с бессрочным сохранением документов.
10. Аудит перехваченного межузлового трафика (`0` анкетных полей ПДн), проверку сетевой изоляции контейнеров приложений и микробенчмарк `< 50 мс` на локальную проверку подписи, манифеста и маршрута.
