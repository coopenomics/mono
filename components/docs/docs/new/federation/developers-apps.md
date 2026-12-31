---
tags:
  - Разработчик
---

# Разработка приложений для Федерации (`@coopenomics/intercoop`)

Пакет `@coopenomics/intercoop` предоставляет предметно-нейтральные порты и контракты, позволяющие любому контейнерному приложению каталога работать поверх графа федерации без прямого выхода контейнера к чужим узлам и без доступа к приватным ключам кооператива.

## 1. Декларация в манифесте `package.json`

Чтобы оркестратор и шлюз `apps-catalog-proxy` подключили приложение к движку федерации, объявите секцию `coopenomics.federation` и входящий порт `intercoop-hooks` в `package.json` приложения:

```json
{
  "name": "@coopenomics/my-federated-app",
  "coopenomics": {
    "ports": [
      "document"
    ],
    "provides": [
      "intercoop-hooks"
    ],
    "uses": [
      "soviet-robot"
    ],
    "federation": {
      "app": "myfedapp",
      "dtoVersions": ["1.0"],
      "ports": [
        "federation.sync",
        "federation.route",
        "federation.clearing"
      ],
      "hooks": [
        "onSync",
        "onRoute",
        "onClearingEvent"
      ]
    }
  }
}
```

Правила валидации манифеста (`parseFederationManifest`):

- `app` — валидное `eosio::name` (`/^[a-z][a-z1-5.]{0,11}$/`), по которому шлюз связывает `app → packageId`;
- `dtoVersions` — непустой список версий DTO формата `major.minor` или `major.minor.patch`;
- `ports` — подмножество `["federation.sync", "federation.route", "federation.clearing"]`; председатель подтверждает каждый порт в согласии при установке приложения (`apps_rights_consents`);
- `hooks` — подмножество `["onSync", "onRoute", "onClearingEvent"]`.

Приложения без секции `coopenomics.federation` продолжают работать полностью обратно совместимо.

## 2. Три исходящих порта ядра

Контейнерное приложение вызывает исходящие порты через `POST /v1/internal/ports/<порт>/<метод>` с токеном `apt_…`. В `@coopenomics/extension-sdk/federation` доступен готовый модуль `IntercoopPortsModule`:

```typescript
import { Module } from '@nestjs/common';
import { IntercoopPortsModule } from '@coopenomics/extension-sdk/federation';

@Module({
  imports: [
    IntercoopPortsModule.forRoot({
      coreUrl: process.env.CORE_PORTS_URL!,
      token: process.env.CORE_PORTS_TOKEN!,
    }),
  ],
})
export class AppModule {}
```

### `FEDERATION_SYNC_PORT` (`federation.sync`)

Токен: `Symbol.for('Intercoop.Port.Sync')`.

| Метод | Назначение | Ключевые поля |
| --- | --- | --- |
| `publishChange(input)` | Записать обезличенное изменение каталога или статуса в локальный `intercoop_changelog` | `app`, `entity_type`, `entity_key`, `op` (`upsert`/`delete`), `dto_version`, `payload` (без ПДн), `proof?` → `{ seq, payload_hash, created_at }` |
| `listPeers(input?)` | Прочитать список известных прямых соседей федерации | `app?`, `statuses?` → массив `{ edge_key, peer, status, enabled_apps, protocol_min, protocol_max, lag_seconds? }` |

### `FEDERATION_ROUTE_PORT` (`federation.route`)

Токен: `Symbol.for('Intercoop.Port.Route')`.

| Метод | Назначение | Ключевые поля |
| --- | --- | --- |
| `reserve(input)` | Фаза 1: синхронный каскадный резерв ресурса и лимитов сальдо по вычисленному маршруту | `hold_id`, `target`, `app`, `resource_key`, `qty`, `amount: { amount, unit }`, `metadata?` → `HoldTicket` |
| `commit(input)` | Фаза 2: транзитная и целевая фиксация операции после локальной фиксации инициатора | `hold_id`, `app`, `proof`, `document_hash?` → `{ hold_id, committed, route_nodes, route_length, target_result? }` |
| `release(input)` | Досрочное освобождение резерва до фиксации | `hold_id`, `app`, `reason?` → `{ hold_id, released }` |
| `sendCommand(input)` | Адресная предметная команда целевому кооперативу по графу | `command_id`, `target`, `app`, `command_type`, `payload` → `{ command_id, accepted, route_nodes, route_length, response? }` |

### `FEDERATION_CLEARING_PORT` (`federation.clearing`)

Токен: `Symbol.for('Intercoop.Port.Clearing')`.

| Метод | Назначение | Ключевые поля |
| --- | --- | --- |
| `recordObligation(input)` | Зафиксировать обязательство в он-чейн книге ребра (`intercoop::recordoblg`) с проверкой `Hₙ` | `peer`, `direction` (`outbound`/`inbound`), `app`, `amount`, `op_ref` (64 hex), `doc_hash` (64 hex) → `{ edge_key, seq, ledger_chain_hash }` |
| `getEdgeBalance(input)` | Получить остатки, доступный лимит, вес `W_clear` и контрольный хэш ребра | `peer` → `EdgeBalanceInfo` |
| `getConversionRate(input)` | Получить котировку валют `FxQuote` (в Фазе 1 — `1:1` с `oracle_source: 'identity'` для `from_unit === to_unit`) | `from_unit`, `to_unit` → `FxQuote` |

## 3. Три входящих хука приложения (`intercoop-hooks`)

Ядро вызывает входящие хуки приложения через посредника портов оркестратора `orchestrator/app-ports` (`POST /app-ports/intercoop-hooks/:method`).

| Метод | Виды `payload.kind` | Таймаут вызова | Обязанность приложения |
| --- | --- | --- | --- |
| `onSync` | `change`, `snapshot` | `5 000 мс` | Идемпотентно обновить локальную реплику каталога по конверту или применить полный снимок после `410 Gone`; локальная фильтрация витрины остаётся внутри приложения |
| `onRoute` | `reserve`, `transitCommit`, `commit`, `release`, `compensate`, `command` | `reserve`: **`500 мс`**; `transitCommit` / `commit`: **`15 000 мс`**; остальные: `5 000 мс` | На `reserve` — атомарный `UPDATE` остатка (`< 200 мс`, при нехватке бросить `INTERCOOP_RESOURCE_UNAVAILABLE`). На `transitCommit` — локальное оформление транзита (в том числе через `SOVIET_ROBOT_PORT`). На `compensate` — возврат паевого взноса и уведомление пайщика |
| `onClearingEvent` | `linkStateChanged`, `periodClosed` | `5 000 мс` | Обновить локальные фильтры доступности предложений при смене статуса ребра и отметить закрытие расчётного периода |

## 4. Расширение `DOCUMENT_PORT` (`@coopenomics/innercoop`)

В `IDocumentPort` добавлены два строго необязательных метода (ранее выпущенные приложения пересобирать не требуется):

- `fetchFromPeer?(peer: InnerDocumentPeerRef, docHash: string): Promise<InnerPeerDocumentBundle>` — запрашивает подписанный комплект документа у партнёра по `GET /intercoop/documents/:hash`, сверяет хэш и подписи и бессрочно сохраняет комплект в хранилище узла;
- `countersignAsCoop?(docHash: string, options?: InnerCountersignOptions): Promise<InnerCountersignedDocument>` — дописывает серверную подпись кооператива ключом узла без передачи приватного ключа в контейнер приложения.

## 5. Пример реализации (по образцу `@coopenomics/intercoop-probe`)

Регистрация провайдера хуков через декоратор `@IntercoopHooks` и модуль `IntercoopHooksModule`:

```typescript
import { Inject, Injectable, Optional } from '@nestjs/common';
import { DOCUMENT_PORT, type IDocumentPort } from '@coopenomics/innercoop';
import {
  IntercoopError,
  IntercoopErrorCode,
  type IIntercoopHooksProvider,
  type IntercoopClearingEventHookPayload,
  type IntercoopRouteHookPayload,
  type IntercoopSyncHookPayload,
} from '@coopenomics/intercoop';
import { IntercoopHooks } from '@coopenomics/extension-sdk/federation';

@Injectable()
@IntercoopHooks({ app: 'interprobe', dtoVersions: ['1.0'] })
export class ProbeHooksService implements IIntercoopHooksProvider {
  constructor(
    @Optional() @Inject(DOCUMENT_PORT) private readonly documents?: IDocumentPort,
  ) {}

  async onSync(payload: IntercoopSyncHookPayload) {
    if (payload.kind === 'change') {
      // Идемпотентно применить payload.envelope (upsert / delete)
      return { applied: true, applied_count: 1 };
    }
    // Применить payload.items целиком при восстановлении после 410 Gone
    return { applied: true, applied_count: payload.items.length };
  }

  async onRoute(payload: IntercoopRouteHookPayload) {
    if (payload.kind === 'reserve') {
      const ok = await this.atomicDecrementStock(payload.hold_id, payload.resource_key, payload.qty);
      if (!ok) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_RESOURCE_UNAVAILABLE,
          `Недостаточно остатка по ресурсу ${payload.resource_key}`,
        );
      }
      return { ok: true, data: { resource_key: payload.resource_key } };
    }
    if (payload.kind === 'transitCommit' && payload.document_hash && this.documents?.fetchFromPeer) {
      await this.documents.fetchFromPeer(payload.from_peer, payload.document_hash);
      return { ok: true };
    }
    if (payload.kind === 'compensate') {
      // Компенсация вперёд: возврат паевого взноса и уведомление пайщика
      return { ok: true, data: { share_contribution_refunded: true } };
    }
    return { ok: true };
  }

  async onClearingEvent(_payload: IntercoopClearingEventHookPayload) {
    return { acknowledged: true };
  }

  private async atomicDecrementStock(
    _holdId: string,
    _key: string,
    _qty: string,
  ): Promise<boolean> {
    return true;
  }
}
```

Подключение в корневом `AppModule` приложения (класс провайдера также регистрируется в `providers`):

```typescript
@Module({
  imports: [
    IntercoopHooksModule.forRoot({
      inboundToken: process.env.APP_PORTS_INBOUND_TOKEN,
      provider: ProbeHooksService,
    }),
  ],
  providers: [ProbeHooksService],
})
export class AppModule {}
```

Эталонная полная реализация контейнерного приложения с транзакционным резервом, `SOVIET_ROBOT_PORT` и двусторонними документами находится в `components/boot/fixtures/intercoop-probe/`.

## 6. Справочник кодов отказов `INTERCOOP_*`

Сравнение отказов выполняется строго по коду перечисления `IntercoopErrorCode` (для отказов смарт-контракта используйте `chainErrorCode(err)` из `@coopenomics/extension-kit`), а не по русскому тексту сообщения.

### Маршрутизация и двухфазный резерв

| Код | HTTP | Назначение |
| --- | --- | --- |
| `INTERCOOP_RESOURCE_UNAVAILABLE` | `409` | Недостаточно остатка ресурса на целевом узле |
| `INTERCOOP_EDGE_LIMIT_EXCEEDED` | `409` | Превышен лимит открытого сальдо по ребру |
| `INTERCOOP_NO_ACTIVE_ROUTE` | `503` | Нет активного маршрута до целевого кооператива |
| `INTERCOOP_MAX_HOPS_EXCEEDED` | `400` | Превышена максимальная длина маршрута (`max_hops`) |
| `INTERCOOP_HOLD_EXPIRED` | `409` | Истёк срок действия `HoldTicket` |
| `INTERCOOP_HOLD_NOT_FOUND` | `404` | Запись резерва `hold_id` не найдена |
| `INTERCOOP_HOLD_ALREADY_FINALIZED` | `409` | Резерв уже зафиксирован, освобождён или компенсирован |
| `INTERCOOP_TRANSIT_COMMIT_FAILED` | `502` | Отказ транзитного узла на шаге `transitCommit` |
| `INTERCOOP_RATE_LIMIT_EXCEEDED` | `429` | Превышен лимит частоты `Reserve` или активных резервов |

### Аттестация, членство и жизненный цикл связи

| Код | HTTP | Назначение |
| --- | --- | --- |
| `INTERCOOP_CONTRACT_HASH_NOT_ALLOWED` | `403` | Хэш байткода контракта партнёра отсутствует в манифесте |
| `INTERCOOP_MANIFEST_MISMATCH` | `403` | Расхождение хэша или подписи манифеста совместимости |
| `INTERCOOP_PROTOCOL_INCOMPATIBLE` | `403` | Непересекающиеся диапазоны версий протокола |
| `INTERCOOP_PEER_PAUSED` | `503` | Связь находится на паузе по решению Совета |
| `INTERCOOP_PEER_SUSPENDED` | `503` | Связь находится в режиме выхода |
| `INTERCOOP_PEER_UNREACHABLE` | `503` | Узел партнёра недоступен |
| `INTERCOOP_MEMBERSHIP_REQUIRED` | `403` | Отсутствует взаимное членство кооперативов |
| `INTERCOOP_APP_NOT_ATTESTED` | `403` | Приложение не аттестовано или не включено на ребре |
| `INTERCOOP_APP_ALREADY_ENABLED` | `409` | Приложение уже подключено на ребре |
| `INTERCOOP_APP_INVALID` | `400` | Некорректное имя приложения |
| `INTERCOOP_APPS_LIMIT_EXCEEDED` | `409` | Достигнут предел `MAX_ENABLED_APPS = 16` на ребре |
| `INTERCOOP_COOP_NOT_ACTIVE` | `403` | Кооператив не найден или не активен в реестре |
| `INTERCOOP_LINK_NOT_FOUND` | `404` | Связь с указанным `edge_key` не найдена |
| `INTERCOOP_LINK_ALREADY_EXISTS` | `409` | Связь с этим партнёром уже существует |
| `INTERCOOP_LINK_NOT_ACTIVE` | `409` | Действие требует активного статуса связи |
| `INTERCOOP_INVALID_LINK_STATUS` | `409` | Недопустимый переход из текущего статуса связи |
| `INTERCOOP_INVALID_MANIFEST_HASH` | `400` | Нулевой или некорректный хэш манифеста |
| `INTERCOOP_INVALID_MANIFEST_MODE` | `400` | Неизвестный режим манифеста |
| `INTERCOOP_INVALID_PEER` | `400` | Некорректный идентификатор партнёра (в том числе ссылка на себя) |
| `INTERCOOP_INVALID_PROTOCOL_RANGE` | `400` | Некорректный диапазон `protocol_min..protocol_max` |
| `INTERCOOP_EDGE_ID_COLLISION` | `409` | Коллизия 64-битного первичного ключа `edge_id_of` |
| `INTERCOOP_OPEN_BALANCE_NONZERO` | `409` | Нельзя закрыть связь при ненулевом сальдо или остатке `w.ico.clear` |
| `INTERCOOP_REASON_REQUIRED` | `400` | Не указан код причины деградации |

### Клиринг, книга обязательств, подписи и документы

| Код | HTTP | Назначение |
| --- | --- | --- |
| `INTERCOOP_LEDGER_HASH_MISMATCH` | `409` | Расхождение контрольного хэша `Hₙ` книги обязательств |
| `INTERCOOP_LEDGER_SEQ_MISMATCH` | `409` | Нарушение последовательности порядкового номера `seq` |
| `INTERCOOP_INVALID_SIGNATURE` | `401` | Отсутствуют заголовки или не прошла проверка подписи разрешения |
| `INTERCOOP_SIGNATURE_EXPIRED` | `401` | Метка `X-Timestamp` вышла за окно `±INTERCOOP_AUTH_WINDOW_SEC` |
| `INTERCOOP_REPLAY_DETECTED` | `401` | Повторная отправка подписанного запроса |
| `INTERCOOP_DOCUMENT_HASH_MISMATCH` | `400` | Хэш полученного комплекта не совпадает с запрошенным |
| `INTERCOOP_DOCUMENT_REQUIRED` | `400` | Отсутствует обязательный подписанный документ |
| `INTERCOOP_FX_RATE_STALE` | `409` | Устаревшая котировка конвертации валют |
| `INTERCOOP_CURRENCY_MISMATCH` | `400` | Валюта операции не совпадает с учётной валютой ребра |
| `INTERCOOP_INVALID_AMOUNT` | `400` | Некорректная или неположительная сумма операции |
| `INTERCOOP_INVALID_DIRECTION` | `400` | Некорректное направление обязательства или платежа |
| `INTERCOOP_INVALID_LIMIT` | `400` | Отрицательный или некорректный лимит открытого сальдо |
| `INTERCOOP_INVALID_OP_REF` | `400` | Нулевая или некорректная ссылка на операцию `op_ref` |
| `INTERCOOP_RECONCILE_HASH_REQUIRED` | `400` | Не указан хэш подписанного Акта сверки |
| `INTERCOOP_RECONCILE_REQUIRED` | `409` | Требуется подписанный Акт сверки перед закрытием связи |
| `INTERCOOP_SETTLE_AMOUNT_EXCEEDS_BALANCE` | `409` | Сумма банковского погашения превышает остаток по направлению |

### Приватность, репликация и шлюз приложений

| Код | HTTP | Назначение |
| --- | --- | --- |
| `INTERCOOP_PERSONAL_DATA_FORBIDDEN` | `400` | В конверте обнаружены запрещённые анкетные поля физлица |
| `INTERCOOP_INVALID_PAYLOAD` | `400` | Нарушена `.strict()` Zod-схема или формат параметров запроса |
| `INTERCOOP_CURSOR_EXPIRED` | `410` | Курсор репликации старше горизонта компактизации — требуется `GET /intercoop/snapshot` |
| `INTERCOOP_ENGINE_UNAVAILABLE` | `503` | Движок федерации временно недоступен |
| `INTERCOOP_HOOK_UNAVAILABLE` | `503` | Контейнер приложения не отвечает на `intercoop-hooks` |
| `INTERCOOP_HOOK_TIMEOUT` | `504` | Превышен таймаут исполнения хука приложения |
| `INTERCOOP_APP_NOT_REGISTERED` | `404` | Приложение с указанным кодом не зарегистрировано на узле |
