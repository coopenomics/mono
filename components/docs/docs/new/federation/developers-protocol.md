---
tags:
  - Разработчик
---

# Протокол `intercoop` v1

Протокол `intercoop` v1 связывает независимые однотенантные узлы цифровых кооперативов в равноправный граф произвольной топологии (без центральной главной подсети и без общих секретов). Движок протокола работает внутри ядра контроллера; контейнерные приложения обращаются к нему через пакет `@coopenomics/intercoop` и шлюз портов ядра.

## Архитектурные границы

```mermaid
flowchart LR
  subgraph Peer["Узел-партнёр (та же или другая подсеть COOPOS)"]
    PeerAPI["HTTPS / SSE: /.well-known, /intercoop/*"]
    PeerRPC["Read-only RPC COOPOS"]
  end

  subgraph Node["Наш узел кооператива"]
    Guard["IntercoopAuthGuard (X-Signature + Redis replay)"]
    Engine["Движок intercoop (Аттестация, Outbox/SSE, Граф, Reserve, Клиринг)"]
    MChain["MultiChainReadClient (get_info / get_code_hash / get_table_rows)"]
    PG[("PostgreSQL: 8 таблиц intercoop_* + PgFactoryStorage")]
    Chain[("Своя подсеть COOPOS: intercoop, ledger2, soviet, registrator")]
    Proxy["apps-catalog-proxy (REMOTE_PORTS)"]
  end

  subgraph App["Изолированный контейнер приложения"]
    AppCode["Приложение (@coopenomics/intercoop)"]
  end

  PeerAPI <-->|"HTTPS + подпись разрешения"| Guard
  Guard <--> Engine
  Engine -->|"Только чтение"| MChain --> PeerRPC
  Engine <--> PG
  Engine -->|"BlockchainService.transact"| Chain
  AppCode -->|"POST /v1/internal/ports/federation.*"| Proxy --> Engine
  Engine -->|"orchestrator/app-ports: intercoop-hooks"| AppCode
```

Ключевые инварианты протокола:

- **Равноправный граф произвольной длины** — предохранитель глубины маршрута `INTERCOOP_MAX_HOPS = 10` (допустимо `1..32`).
- **Независимость подсетей COOPOS** — к чужой подсети узел обращается исключительно через read-only RPC (`get_info`, `get_code_hash`, `get_table_rows`, `get_account`) и никогда не подписывает транзакции в чужую цепь.
- **Автономность узла** — отказ, пауза или деградация партнёра не прерывают локальные операции кооператива (`0 %` отказов внутренних процессов).
- **Совместимость `N-1`** — базовые эндпоинты `/.well-known/coopenomics-intercoop.json`, `/intercoop/manifest` и `/intercoop/documents/:hash` заморожены с v1.

## Идентификация узлов и рёбер

Глобальный идентификатор узла в федерации — пара `(chain_id, account)` без публичного ключа:

- `chain_id` — 64-символьная hex-строка в нижнем регистре (идентификатор подсети COOPOS из `get_info`);
- `account` — имя аккаунта кооператива в его подсети (`eosio::name`, 1..12 символов в нижнем регистре).

Композитный ключ ребра вычисляется детерминированно функцией `edgeKeyOf(chainId, account)` (эквивалентна `Intercoop::compute_edge_key` в C++ контракте):

```text
edge_key = sha256(peer_chain_id_lower + ":" + peer_account_lower)
```

Привязка ключа ребра к `chain_id` исключает коллизии одинаковых имён аккаунтов в разных подсетях COOPOS.

## Аутентификация без общих секретов

Все защищённые маршруты `/intercoop/*` проходят через `IntercoopAuthGuard`. Общие секреты запрещены: подпись проверяется по действующему публичному ключу разрешения аккаунта (`intercoop`, с переходом на `active`) в блокчейне партнёра.

Каждый запрос содержит четыре обязательных заголовка:

| Заголовок | Формат | Назначение |
| --- | --- | --- |
| `X-Coop` | `eosio::name` | Аккаунт кооператива-отправителя |
| `X-Chain` | `64 hex` | Идентификатор подсети COOPOS отправителя |
| `X-Timestamp` | ISO-8601 UTC | Метка времени формирования запроса |
| `X-Signature` | `SIG_K1_…` / `SIG_R1_…` | Подпись канонического дайджеста ключом разрешения |

Канонический дайджест запроса:

```text
canonical = "${METHOD}\n${PATH_WITH_QUERY}\n${sha256(rawBody)}\n${X-Timestamp}"
```

Алгоритм проверки в `IntercoopAuthGuard`:

1. Проверка наличия и формата всех четырёх заголовков.
2. Проверка временного окна `|now - X-Timestamp| <= INTERCOOP_AUTH_WINDOW_SEC` (по умолчанию `±300 с`).
3. Поиск публичных ключей разрешения в Redis-кэше (`INTERCOOP_KEY_CACHE_TTL_SEC = 300 с`). При промахе или несовпадении подписи — ровно одно принудительное обновление из read-only RPC чужой подсети, что обеспечивает прозрачную ротацию ключей без простоя.
4. Для уже существующего ребра RPC-адрес берётся строго из локальных настроек узла (известного RPC подсети или записи `intercoop_links`; подмена RPC через тело запроса невозможна). RPC из тела допускается исключительно на первичном `POST /intercoop/link/propose` с обязательной сверкой `get_info().chain_id === X-Chain`.
5. После подтверждения подписи выполняется атомарная фиксация слота защиты от повтора в Redis (`SET ... NX EX`, `INTERCOOP_REPLAY_TTL_SEC`, по умолчанию `360 с`, минимум `300 с`). При повторном запросе возвращается `401 INTERCOOP_REPLAY_DETECTED`.

## Аттестация стандартов (`ANO_SIGNED` и `PINNED_CUSTOM`)

До активации связи и периодически в фоне (по умолчанию `INTERCOOP_ATTESTATION_CRON = "0 3 * * *"` — ежедневно в 03:00) контроллер проверяет байткод контрактов партнёра через `get_code_hash` на его read-only RPC против манифеста совместимости `compatibility-manifest.json` (`schema_version = "1.0"`).

Два режима аттестации:

- **`ANO_SIGNED` (по умолчанию):** единый манифест, подписанный ключом АНО (`INTERCOOP_ANO_PUBKEY`) по дайджесту `sha256(JCS(manifest))`. Узел загружает его из списка зеркал `INTERCOOP_MANIFEST_URLS` или по `GET /intercoop/manifest` у активных соседей, кэширует в `intercoop_manifest_cache` на `INTERCOOP_MANIFEST_CACHE_TTL_SEC` (`21600 с` = 6 часов) и защищается от отката монотонным номером `version`. Проверка выполняется локально за `< 5 мс`.
- **`PINNED_CUSTOM`:** для кооперативов с модифицированными контрактами. Обе стороны закрепляют одинаковый `manifest_hash = sha256(JCS(custom_manifest))` в решениях своих Советов и в таблице `intercoop::links`.

При расхождении хэшей контрактов (`INTERCOOP_CONTRACT_HASH_NOT_ALLOWED`), несовместимости версий (`INTERCOOP_PROTOCOL_INCOMPATIBLE`) или недоступности партнёра дольше `INTERCOOP_UNREACHABLE_DEGRADE_SEC` (`300 с`) контроллер автоматически вызывает `intercoop::setdegraded(coopname, edge_key, true, reason_code)` и уведомляет председателя. После устранения причины связь возвращается в `ACTIVE` автоматически. Технический перевод `setdegraded` никогда не снимает `PAUSED` и `SUSPENDED` — эти статусы изменяются исключительно решениями Совета.

## Каталог HTTP/SSE-эндпоинтов и OpenAPI 3.1

Полная машиночитаемая спецификация OpenAPI 3.1 генерируется из `.strict()` Zod-схем пакета `@coopenomics/intercoop` (`@coopenomics/intercoop/schemas` → `dist/openapi.json`).

| Метод и путь | Аутентификация | Заморожен с v1 | Назначение |
| --- | --- | --- | --- |
| `GET /.well-known/coopenomics-intercoop.json` | Публичный | Да | Паспорт узла: `chain_id`, `account`, `public_rpc_url`, `api_base_url`, `protocol_min/max`, `manifest_mode/hash`, список `apps[]`, публичные реквизиты юрлица |
| `GET /intercoop/manifest` | Публичный | Да | Ретрансляция актуального подписанного `compatibility-manifest.json` |
| `GET /intercoop/documents/:hash` | `IntercoopAuthGuard` | Да | Content-addressed выдача `DocumentBundle` (форматы Фабрики подписей `1.x` и `2.x`); доступен в `ACTIVE`, `DEGRADED`, `PAUSED` и `SUSPENDED` |
| `GET /intercoop/changes` | `IntercoopAuthGuard` | — | Страничное чтение журнала `intercoop_changelog` (`?since=&apps=&limit=1..500`); `410 INTERCOOP_CURSOR_EXPIRED` при устаревшем курсоре |
| `GET /intercoop/changes/stream` | `IntercoopAuthGuard` | — | SSE-поток событий `event: change` с heartbeat каждые 15 с; проверка курсора выполняется до отправки заголовков SSE |
| `GET /intercoop/snapshot` | `IntercoopAuthGuard` | — | Актуальный снимок сущностей и локального `LinkStateAnnouncement` для восстановления после `410 Gone` |
| `POST /intercoop/link/{propose,accept,app-enable,pause,resume,suspend}` | `IntercoopAuthGuard` | — | Обмен уведомлениями и документами жизненного цикла связи |
| `POST /intercoop/route/{reserve,commit,release,compensate,command}` | `IntercoopAuthGuard` | — | Двухфазный каскадный резерв, транзитная и целевая фиксация, компенсация вперёд и адресные команды |
| `POST /intercoop/clearing/{confirm,reconcile}` | `IntercoopAuthGuard` | — | Межузловое подтверждение записи книги `Hₙ` и передача двустороннего Акта сверки |

Формат JSON-ошибки протокола:

```json
{
  "code": "INTERCOOP_EDGE_LIMIT_EXCEEDED",
  "message": "Превышен лимит открытого сальдо по ребру",
  "params": { "edge_key": "..." },
  "retryable": false
}
```

## Равная репликация (Transactional Outbox + SSE + `410 Gone`)

1. Публикация изменения (`FEDERATION_SYNC_PORT.publishChange`) валидирует конверт `.strict()` Zod-схемой и фильтром `assertNoPersonalData`, вычисляет `payload_hash = sha256(JCS(payload))`, подписывает конверт ключом узла (`origin_sig`) и в одной транзакции PostgreSQL записывает строку в `intercoop_changelog`, после чего отправляет `NOTIFY intercoop_changelog`.
2. Прямые соседи держат SSE-подписку `GET /intercoop/changes/stream` (с поллинг-страховкой по `GET /intercoop/changes`) и сохраняют курсор в `intercoop_peer_cursors` (`last_seq` типа `bigint`).
3. **Защита от петель в графе с циклами:** уникальное ограничение `UNIQUE (origin_chain_id, origin_coop, origin_seq)` и счётчик `hop_count < max_hops`. Повторно полученный конверт отбрасывается идемпотентно и дальше не ретранслируется.
4. **Компактизация и восстановление:** записи старше `INTERCOOP_CHANGELOG_RETENTION_DAYS = 30` дней компактизируются по `(app, entity_type, entity_key)`. Если отключённый партнёр возвращается с курсором ниже горизонта компактизации, сервер отвечает `410 Gone` (`INTERCOOP_CURSOR_EXPIRED`), после чего потребитель загружает полный `GET /intercoop/snapshot`, применяет его через хук `onSync({ kind: 'snapshot' })` и возобновляет SSE с нового курсора без потерь.

## Граф `LinkState` и формула маршрутизации

Каждый узел распространяет по графу подписанное объявление `LinkStateAnnouncement` (со списком активных соседей и подключённых приложений, TTL 24 часа, хранение в `intercoop_graph_state`).

При поиске маршрута к целевому кооперативу `target` для приложения `app` и суммы `A` (`GraphRouterService`):

1. Выполняется поиск в ширину (BFS) по подграфу активных рёбер, поддерживающих `app`, с ограничением глубины `max_hops = 10` и сбором кратчайших путей минимальной длины `hops`.
2. Среди всех путей одинаковой минимальной длины выбирается путь с максимальным баллом первого исходящего ребра $e$:

$$\text{Score}(e, A) = W_{\text{clear}}(e, t) + \alpha \cdot \Delta_{\text{net}}(e, A)$$

где:

- $W_{\text{clear}}(e, t) = \lfloor \text{decayed\_clearing\_vol} \cdot 2^{-\Delta t / T_{1/2}} \rfloor$ — он-чейн вес подтверждённых взаимозачётов с целочисленным полураспадом `Q32` ($T_{1/2} = 90$ дней);
- $\Delta_{\text{net}}(e, A) = \min(\max(0, \text{inbound\_balance} - \text{outbound\_balance}), A)$ — величина мгновенного встречного гашения открытого сальдо на ребре $e$;
- $\alpha = \text{INTERCOOP\_CLEARING\_ALPHA}$ (по умолчанию `1`, целочисленный масштаб `SCORE_ALPHA_SCALE = 10000` для детерминированного сравнения).

При переходе любого ребра в `DEGRADED`, `PAUSED` или `SUSPENDED` либо при отказе на Фазе 1 (`INTERCOOP_EDGE_LIMIT_EXCEEDED`, `INTERCOOP_PEER_UNREACHABLE`, `INTERCOOP_RATE_LIMIT_EXCEEDED` и т. п.) маршрутизатор автоматически исключает недоступное ребро и перестраивает путь (до 8 попыток обхода).

## Двухфазный каскадный резерв (`HoldTicket`) и DoS-защита

Для исключения двойных заказов и рассинхронизации средств между независимыми кооперативами протокол реализует предметно-нейтральный двухфазный резерв (`TwoPhaseReserveService`):

1. **Фаза 1 (`Reserve` → `HoldTicket`):**
   - Инициатор вычисляет маршрут `route_nodes` (длина `route_length`) и каскадно резервирует лимиты на каждом промежуточном ребре (бюджет одного перехода — `700 мс`).
   - На целевом кооперативе вызывается хук приложения `onRoute({ kind: 'reserve' })` с жёстким таймаутом `500 мс` — приложение атомарно бронирует остаток ресурса до списания паевого взноса и подписания документов.
   - Целевой и транзитные узлы возвращают подписанный `HoldTicket` со сроком действия `INTERCOOP_HOLD_TTL_SEC = 600 с` (10 минут). Все операции идемпотентны по `hold_id`.
2. **Фаза 2 (`Commit` / `Release` / `Compensate`):**
   - Инициатор проверяет запас безопасности до истечения билета (`30 с`), фиксирует локальное списание и документы пайщика, после чего каскадно вызывает `transitCommit` на промежуточных узлах (таймаут `15 000 мс`, включая вызов `SOVIET_ROBOT_PORT` и проверку документов) и `commit` на целевом узле.
   - При отказе пользователя до фиксации вызывается `release` для немедленного снятия брони.
   - Если локальная фиксация на инициаторе прошла, но к моменту `commit` билет истёк (`INTERCOOP_HOLD_EXPIRED`) или транзит сорвался, движок запускает детерминированную **компенсацию вперёд** (`onRoute({ kind: 'compensate' })`) с возвратом паевого взноса и уведомлением пайщика.
3. **Защита от DoS на `POST /intercoop/route/reserve`:**
   - не более `INTERCOOP_RESERVE_RATE_LIMIT = 60` запросов `Reserve` в минуту на одно ребро;
   - не более `INTERCOOP_MAX_ACTIVE_HOLDS = 50` одновременных активных `HoldTicket` на одно ребро;
   - при `5` превышениях лимита за скользящие `10 минут` (`INTERCOOP_DOS_ABUSE_THRESHOLD = 5`) ребро автоматически переводится в статус `DEGRADED` с кодом `INTERCOOP_RATE_LIMIT_EXCEEDED`.

## Защита персональных данных и документооборот

- Функция `assertNoPersonalData(payload)` из `@coopenomics/intercoop` рекурсивно проверяет ключи любого конверта (нормализуя `camelCase`, `PascalCase`, `kebab-case` и `snake_case`) против перечня запрещённых анкетных полей физлица (`FORBIDDEN_PII_KEYS`: ФИО, паспорт, СНИЛС, дата и место рождения, телефон, личная почта, адреса, реквизиты счетов физлица и др.). При совпадении запрос немедленно отклоняется с кодом `400 INTERCOOP_PERSONAL_DATA_FORBIDDEN`.
- Подписанные документы передаются строго по хэшу (`GET /intercoop/documents/:hash`) в виде `DocumentBundle`, поддерживающем форматы Фабрики подписей `1.x` и `2.x` (HTML-подлинник, отсоединённый `.sig` CMS/PKCS#7, метаданные, PDF-копия), и сохраняются в хранилище узла бессрочно.
- Передача имущества оформляется строго парами — двусторонним Актом приёма-передачи (Кооператив ↔ Пайщик и Кооператив ↔ Кооператив как пайщик-организация).
