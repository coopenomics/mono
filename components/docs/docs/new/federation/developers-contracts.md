---
tags:
  - Разработчик
---

# Смарт-контракт `intercoop`, `ledger2` и `registrator`

Он-чейн слой Федерации v4.0 сосредоточен в смарт-контракте `intercoop`, интеграции с бухгалтерской книгой `ledger2`, повестками `soviet` и правке повторного вступления организаций в `registrator`. Все изменения остатков, лимитов, затухания веса и контрольного хэша выполняются непосредственно смарт-контрактом; сервер читает результат из таблиц цепи и повторяет формулу `W_clear` только для показа и маршрутизации.

## Смарт-контракт `intercoop`: таблица `links` и бюджет RAM

Контракт `intercoop` содержит единственную рабочую таблицу `links` (`scope = coopname`) без таблиц-журналов прошлого и без циклов по таблице:

| Поле | Тип | Назначение |
| --- | --- | --- |
| `id` | `uint64_t` | Первичный ключ `edge_id_of(edge_key)` — первые 8 байт `edge_key` (little-endian) |
| `edge_key` | `checksum256` | `sha256(peer_chain_id_lower + ":" + peer_account)` |
| `peer_chain_id` | `checksum256` | Идентификатор подсети COOPOS партнёра |
| `peer_account` | `eosio::name` | Аккаунт кооператива-партнёра |
| `status` | `uint8_t` | `0=PROPOSED`, `1=ACTIVE`, `2=DEGRADED`, `3=PAUSED`, `4=SUSPENDED`, `5=CLOSED` |
| `manifest_mode` | `uint8_t` | `0=ANO_SIGNED`, `1=PINNED_CUSTOM` |
| `manifest_hash` | `checksum256` | SHA-256 манифеста совместимости |
| `protocol_min`, `protocol_max` | `uint16_t` | Диапазон мажорных версий протокола |
| `outbound_balance` | `eosio::asset` | Накопленные обязательства в пользу партнёра |
| `inbound_balance` | `eosio::asset` | Накопленные обязательства партнёра в нашу пользу |
| `open_balance_limit` | `eosio::asset` | Лимит открытого нетто-сальдо (`0` = предоплата) |
| `decayed_clearing_vol` | `uint64_t` | Затухающий вес клиринга `W_clear` в минорных единицах |
| `decay_updated_at` | `time_point_sec` | Время последнего пересчёта затухания |
| `ledger_chain_hash` | `checksum256` | Бегущий контрольный хэш `Hₙ` двусторонней книги |
| `ledger_seq` | `uint64_t` | Порядковый номер последней записи `n` |
| `last_reconcile_hash` | `checksum256` | Хэш последнего подписанного Акта сверки |
| `last_reconcile_at` | `time_point_sec` | Время фиксации последнего Акта сверки |
| `enabled_apps` | `vector<name>` | Подключённые приложения Уровня 2 (`MAX_ENABLED_APPS = 16`) |

**Гарантия бюджета `≤ 500 байт RAM` на активное ребро:**

- Использование `primary_key = edge_id_of(edge_key)` даёт поиск за `O(1)` по первичному индексу без вторичных индексов (дополнительный `index256` расходовал бы `+152 Б`, `index64` — `+128 Б`). При каждом доступе `find_link_or_fail` сверяет все 256 бит `row.edge_key == edge_key`.
- Переменные строки URL (`endpoint_url`, `peer_rpc_url`) в RAM цепи не хранятся: они передаются аргументами `proposelink`, сохраняются в `action trace` и индексируются `parser2` в PostgreSQL.
- Фактический расход `billable_size_v<key_value_object>`: `108 Б` (метаданные первичного индекса) + `255 Б` (фиксированные поля) + `8 × K Б` (`enabled_apps`). При `K = 0` — `363 Б`, при `K = 1` — `371 Б`, при максимуме `K = 16` — `491 Б ≤ 500 Б`.
- При `closelink` строка полностью удаляется из RAM цепи.

## Действия контракта и интеграция с `soviet`

Кооперативные стандарты контракта описаны в манифестах `p.ico.link.standard.yaml` и `p.ico.clear.standard.yaml`. Все отказы контракта имеют структурированный префикс `INTERCOOP_<ПРИЧИНА>: <текст>`.

### Процесс `p.ico.link` (управление связью)

| Действие | Авторизация | Повестка `soviet` | Назначение |
| --- | --- | --- | --- |
| `proposelink` | `coopname` | `iclink` | Создать черновик связи (`PROPOSED`) с параметрами валюты/лимита и направить в Совет |
| `cfmlink` / `declink` | `_soviet` | `iclink` | Утвердить связь (`PROPOSED → ACTIVE`) либо удалить отклонённый черновик |
| `enableapp` | `coopname` | — | Подключить аттестованное приложение Уровня 2 на активном ребре |
| `setdegraded` | `coopname` | — | Технический перевод `ACTIVE ↔ DEGRADED` с кодом причины (не затрагивает `PAUSED`/`SUSPENDED`) |
| `proposepause` / `cfmpause` | `coopname` / `_soviet` | `icpause` | Временная пауза связи строго по протоколу Совета (`ACTIVE \| DEGRADED → PAUSED`) |
| `proposeresume` / `cfmresume` | `coopname` / `_soviet` | `icresume` | Возобновление связи после паузы (`PAUSED → ACTIVE`) |
| `proposesusp` / `cfmsusp` | `coopname` / `_soviet` | `icsuspend` | Окончательный выход из связи (`ACTIVE \| DEGRADED \| PAUSED → SUSPENDED`) |
| `declgov` | `_soviet` | `icpause` / `icresume` / `icsuspend` | Отклонение смены режима Советом с сохранением текущего статуса |
| `closelink` | `coopname` | — | Окончательное закрытие связи `SUSPENDED` и освобождение RAM (требует нулевых сальдо, нулевого `w.ico.clear` и подписанного Акта сверки) |

### Процесс `p.ico.clear` (клиринг и сверка)

| Действие | Авторизация | Назначение |
| --- | --- | --- |
| `fundclearing` | `coopname` | Пополнение главного паевого кошелька партнёра `w.wal.share` в пределах лимита с отражением обязательства на `w.ico.clear` |
| `recordoblg` | `coopname` | Запись обязательства (`OUTBOUND = 0` / `INBOUND = 1`), проверка лимита нетто-сальдо, ленивый пересчёт `W_clear`, расчёт и проверка бегущего хэша `Hₙ` |
| `tickdecay` | `coopname` | Поштучный пересчёт затухания `W_clear` ровно для одного ребра за вызов |
| `reconcile` | `coopname` | Сверка `expected_ledger_hash == link.ledger_chain_hash`, фиксация подписанного двустороннего Акта сверки, взаимозачёт `min(outbound, inbound)` и пополнение `W_clear` на сумму зачёта |
| `settle` | `coopname` | Подтверждение банковского погашения нетто-остатка по выбранному направлению (`OUTBOUND` / `INBOUND`) |

## Целочисленное Q32-затухание `W_clear` (`decay.hpp`)

Чтобы исключить платформенные расхождения чисел с плавающей точкой в WASM, экспоненциальное затухание веса клиринга реализовано чистой целочисленной арифметикой `uint64_t` / `__uint128_t` в формате fixed-point `Q32`:

$$V' = \left\lfloor V \cdot 2^{-\Delta t / T_{1/2}} \right\rfloor, \quad T_{1/2} = 90 \text{ суток } (7\,776\,000 \text{ с})$$

Алгоритм `Intercoop::decay_apply(value, dt_sec, half_life_sec)`:

1. Число полных периодов `full_periods = dt_sec / half_life_sec` применяется точным побитовым сдвигом `>> full_periods` (при `full_periods >= 64` возвращается `0`).
2. Дробная часть периода `f ∈ [0, 1)` переводится в `f_q32 = (rem_sec << 32) / half_life_sec`.
3. Старшие 4 бита `k = f_q32 >> 28` выбирают опорный множитель $2^{-k/16}$ из предвычисленной таблицы `POW2_NEG_SIXTEENTH_Q32[16]`.
4. Остаток `r ∈ [0, 1/16)` переводится в `x = r · ln(2)` в формате `Q60` и вычисляется рядом Тейлора $e^{-x}$ до 6-го порядка (погрешность `< 1 ULP` в `Q32`).

Эквивалентная реализация на `BigInt` в контроллере (`intercoop-clearing-math.util.ts`) побитово совпадает с C++ контрактом, что позволяет вычислять актуальный вес для маршрутизации и отображения без обращения в цепь.

## Симметричный JCS и бегущий хэш книги `Hₙ` (`ledger_hash.hpp`)

Чтобы оба кооператива-партнёра получали побайтно одинаковый контрольный хэш двусторонней книги без парсера JSON в WASM, `build_obligation_jcs` собирает каноническую ASCII-строку JCS (RFC 8785) с лексикографически отсортированными ключами и абсолютными ролями `creditor` и `debtor`:

```json
{"amount":"1500.0000 RUB","app":"marketplace","creditor":"<chain_hex>:<account>","debtor":"<chain_hex>:<account>","doc_hash":"<hex64>","op_ref":"<hex64>","seq":1}
```

Бегущий контрольный хэш книги вычисляется рекуррентно от нулевого начального значения `H₀ = "0".repeat(64)`:

```text
H_n = sha256(raw32(H_{n-1}) || utf8(JCS(entry_n)))
```

При вызове `recordoblg` контракт проверяет строгое возрастание `seq == link.ledger_seq + 1` и совпадение вычисленного хэша с переданным `expected_chain_hash`. Расхождение немедленно возвращает `INTERCOOP_LEDGER_HASH_MISMATCH` и блокирует закрытие периода до разбора.

## Интеграция с `ledger2` и политика выхода

В клиринговом режиме (`open_balance_limit > 0`) контракт `intercoop` вызывает `ledger2::apply` (с разрешением `intercoop@eosio.code`) по процессу `p.ico.clear`:

- **Кошелёк `w.ico.clear`** (`USER_SHARED`, счёт `76` `OTHER_SETTLEMENTS`, разрез по `peer_account`) хранит непогашенное клиринговое обязательство партнёра.
- **Политика выхода `ExitWalletPolicy::BLOCKER`:** в `exit_policy.hpp` (с compile-time проверкой `static_assert`) для `w.ico.clear` закреплён запрет выхода организации-партнёра из кооператива до обнуления клирингового сальдо и подписания финального Акта сверки.

Операции `ledger2` процесса `p.ico.clear`:

| Код операции | Действие `intercoop` | Операция кошелька | Дт / Кт | Смысл |
| --- | --- | --- | --- | --- |
| `o.ico.fund` | `fundclearing` | `ISSUE` → `w.wal.share` | `76 / 80` | Пополнение главного паевого кошелька партнёра в пределах лимита |
| `o.ico.debt` | `fundclearing` | `ISSUE` → `w.ico.clear` | — | Фиксация клирингового обязательства партнёра (включает блокер выхода) |
| `o.ico.offset` | `reconcile` | `BURN` ← `w.ico.clear` | — | Списание зачтённой по Акту сверки части обязательства |
| `o.ico.settle` | `settle` (INBOUND) | `BURN` ← `w.ico.clear` | `51 / 76` | Закрытие обязательства банковским поступлением на расчётный счёт |
| `o.ico.recv` | `settle` (INBOUND) | `NONE` | `51 / 76` | Отражение банковского поступления сверх остатка `w.ico.clear` |
| `o.ico.pay` | `settle` (OUTBOUND) | `NONE` | `76 / 51` | Отражение исходящего банковского платежа партнёру |

## Правка `registrator::reguser` для взаимного членства в одной подсети

Когда два кооператива работают в одной подсети COOPOS и вступают друг в друга как пайщики-организации, их аккаунты уже имеют карточку участника с `type == "organization"_n`.

В `registrator::reguser` (без изменения сигнатуры действия):

- для `type == "organization"_n` при существующей карточке `new_user->type == "organization"_n` снята блокировка повторной регистрации (`is_org_rejoin`);
- вместо перезаписи вектора `accounts.storages` кооператив `coopname` добавляется в `storages` без дубликатов;
- для `individual` и `entrepreneur` прежняя блокировка повторного получения карточки сохранена без изменений.

## Индексация `parser2` и проекции PostgreSQL

Контракт `intercoop` (таблица `links` и действия) подключён в `parser2.config.yaml`. Контроллер поддерживает 8 таблиц PostgreSQL (Kysely, SQL-миграция `1798700000000-create-intercoop-tables.ts`):

- `intercoop_links` — форкоустойчивая проекция `intercoop::links` (`BaseChainRepository` + `ForkRegistry`) и off-chain поля (`endpoint_url`, `peer_rpc_url`, `degraded_reason`, `peer_org_meta`);
- `intercoop_changelog` — transactional outbox репликации;
- `intercoop_peer_cursors` — курсоры прямых соседей по `(edge_key, app)`;
- `intercoop_graph_state` — актуальные `LinkStateAnnouncement`;
- `intercoop_holds` — активные и недавние `HoldTicket`;
- `intercoop_ledger_entries` — построчная детализация книги из `action trace` (`recordoblg`/`reconcile`/`settle`);
- `intercoop_reconciliations` — расчётные периоды, Акты сверки и реквизиты банковских погашений;
- `intercoop_manifest_cache` — кэш манифестов совместимости.
