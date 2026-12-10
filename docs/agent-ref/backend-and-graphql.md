# mono — расширения, Backend (controller) и GraphQL каноны

## Пакеты расширений: innercoop и extension-kit

Расширение готовится к выносу из монолита, поэтому **из `src/extensions/` нельзя импортировать пути `~/...`** — за пределами контроллера их нет. Всё общее живёт в двух пакетах.

| Пакет | Что там | Зависимости |
|---|---|---|
| `@coopenomics/innercoop` | **контракты**: порты ядра (`core-ports/`), межрасширенческие порты (`cross-plugin-ports/`), DI-токены `Symbol.for('Innercoop.CorePort.<Name>')` | только peer `@nestjs/common` (INV-014) |
| `@coopenomics/extension-kit` | **каркас**: `BaseExtensionModule`, guard'ы и декораторы авторизации, сущности реестра, пагинация, документные типы GraphQL, политика конфига | nest, graphql, kysely, cooptypes, class-validator |
| `@coopenomics/extension-kit/sync` | каркас блокчейн-синхронизации: `ChainRecord`, `BaseDomainEntity`, `AbstractEntitySyncService`, `BaseChainRepository`, версии и архив форка (`ChainVersioningService`) | то же |

**Пакеты не зависят друг от друга (INV-007).** Ни в одну сторону.

### Правила, нарушение которых ломает сборку или рантайм

- **`implements` контракта из `innercoop` в каркасе не ставится.** Пакеты ортогональны, поэтому совместимость только структурная: набор полей/методов тот же, номинальной связи нет. Так сделаны `ISyncLogger`↔`ILoggerPort`, `SignedDigitalDocumentInputDTO`↔`ISignedDocumentDomainInterface`, `WinstonLoggerService`↔`ILoggerPort`.
- **Порт заменяется инъекцией, базовый класс — нет.** Если расширение делает `extends`, класс обязан физически лежать в пакете. Проверять замером `extends`, а не чтением каталога портов.
- **В пакетах нет `emitDecoratorMetadata`** — они собираются unbuild/esbuild. Значит: у полей GraphQL всегда явный thunk `@Field(() => String)`, у недекорированных параметров `@Injectable` явный `@Inject(Token)`. `@Field({ description })` без thunk'а в пакете даёт поле без типа и падение сборки схемы.
- **База в пакете — только Kysely.** Токен `KYSELY`, шлюз таблицы `TableStore`, условия отбора, `inTransaction`, `sqlBuilder` и `rawQuery` живут в каркасе; TypeORM удалён из монорепы (C28-81), гейт `pnpm check` его запрещает.
- **Скаляры и метаданные проверять на единственность экземпляра.** `GraphQLJSON` — объект, две копии дадут два скаляра `JSON` и падение схемы. Перед добавлением зависимости в пакет: `realpath components/<pkg>/node_modules/<m> components/controller/node_modules/<m>` — пути обязаны совпасть.
- **`@nestjs/common` у пакета и контроллера обязан быть одним экземпляром.** pnpm вшивает в путь хэш peer-зависимостей, поэтому один и тот же `@nestjs/common@10.4.22` раздваивается, если пакет не пинит `reflect-metadata` так же, как контроллер (`^0.1.13`). Симптом: `The intersection 'HttpException & X' was reduced to 'never'` при `instanceof` через границу — типы разные номинально. Рантайм сломался бы молча: `instanceof` вернул бы false. Проверять тем же `realpath`, что и скаляры.
- **Подпуть пакета требует `typesVersions`.** У контроллера классическая схема резолвинга (`module: commonjs` без `moduleResolution`), она игнорирует `exports`. Без `typesVersions` подпуть виден рантайму и не виден TypeScript.
- **Секреты через настройки контура не передаются.** `platformSettings()` из каркаса — только несекретное и общее (`coopname`, адреса, зона, символ токена). Ключи интеграций получают явный порт под capability-гейтом.
- **Таблицы расширение объявляет шлюзами.** Запись — обычный класс, шлюз (`infrastructure/database/<имя>-stores.ts`) задаёт таблицу, ключ, json-колонки и перечень полей; схему создают миграции расширения (`<имя>.database-migrations.ts`).
- **Утилита переезжает целиком, копия в ядре не остаётся.** Общий helper, которым пользуются и расширения, и ядро, живёт в каркасе в одном экземпляре; ядро импортирует его оттуда наравне с расширениями. Оставить в `~/shared/utils` «версию для ядра» — значит завести две реализации, которые разойдутся. Так перенесены `PaginationUtils`, `RequireFields`, `DomainToBlockchainUtils`.

### Регистрация порта

Контракт и токен — в `innercoop/core-ports/`. Адаптер — в ядре (`infrastructure/innercoop/` или рядом с сервисом-владельцем). Биндинг — только в `src/extensions/innercoop-bridge.module.ts`, он же composition root и единственное место, которому позволено знать обе стороны. По умолчанию `useExisting`; `useClass` со `scope` — если у реализации нестандартная область видимости (так у `LOGGER_PORT`: `setContext` мутирует инстанс, нужен `Scope.TRANSIENT`).

## Backend (controller) каноны

### 3 базовые роли — User / Member / Chairman

- **User** — обычный пайщик. Базовые потребительские права (заказывать, публиковать оферту, видеть свои данные).
- **Member** — **член совета** (не «член кооператива»!). User-права + read-only admin (видит склад, поток заказов, повестку — но не модерирует и не подписывает финальные действия).
- **Chairman** — председатель. User + admin (модерация, KU/whitelist/витрины, closing signature АПП-приёмки/выдачи, повестка совета на write).

Маппинг core-роли на extension-роль явно: User → orderer + опционально offerer/operator; Chairman → admin (полный write); Member → read-only admin (board_readonly). Пайщик может быть одновременно в нескольких extension-ролях — массив, не enum. Guard'ы в расширениях — локальные сейчас, в Phase 2 переключатся на платформенный CASL.

### `agreements` ссылается на существующий document registry_id

Когда расширение controller'а (marketplace, blagorost, любое следующее) хранит факт подписи документа пайщиком в глобальной on-chain таблице `agreements`, ссылка идёт через **существующий `registry_id` из платформенного реестра документов**, не через отдельный type-string типа `marketplace.cpp.stol-zakazov-v1`.

Поле `document_id` в `agreements` — FK на существующий platform registry. Extension-таблицы `*_onboarding_requirement` — `document_registry_id` ссылается на существующий ID. API запросов вида «какие документы подписаны member'ом» — `agreementsByMember(member_id, document_id_filter=[...])`.

**Технический долг платформы:** «Договор УХД сейчас не проходит через `agreements`» — отдельная задача core controller'а, вне scope конкретных расширений.

### Трёхуровневый онбординг расширений

Платформенный паттерн, обязателен для всех новых расширений controller'а.

**L1 — Кооператив (one-time):** председатель/совет принимает решение совета о подключении ЦПП, принимается положение ЦПП (статический документ из platform registry, через document factory с подстановкой параметров кооператива), оферта регистрируется в `coop_registration_offers_registry`.

**L2 — Пайщик при вступлении (per-membership):** в registration-flow появляется **выбор** ЦПП. Пайщик отмечает интересующие, document factory рендерит оферту с `{cooperative_params, member_params, agreement_date}`. Подпись пишется в глобальную on-chain `agreements`. Эта подпись **нивелирует** gate на столе расширения.

**L3 — Пайщик на рабочем столе (per-extension first visit):** backend проверяет через `agreementsByMember` — подписана ли оферта ЦПП. ДА → gate не показывается. НЕТ → gate показывается как explicit consent.

При проектировании любого нового расширения — обязательно три истории под три уровня. На MVP допустимо упростить: одинаковый `document_registry_id` для положения и оферты (физически разные документы могут быть в Phase 2).

### Marketplace asset через DI

В сервисах `components/controller/src/extensions/marketplace/**/*.service.ts` запрещён хардкод вида `const ASSET_DECIMALS = 4` / `const ASSET_SYMBOL = 'RUB'`. Decimals и symbol — через DI `MARKETPLACE_ASSET_CONFIG`:

```ts
@Inject(MARKETPLACE_ASSET_CONFIG) private readonly assetConfig: MarketplaceAssetConfig
// assetConfig.symbol, assetConfig.decimals
```

Канон-пример: `marketplace-order-create.service.ts`. См. `marketplace-asset.config.provider.ts` — мапит `config.blockchain.root_govern_symbol` / `root_govern_precision`. Разные среды (mainnet/testnet/dev) имеют разный symbol+precision.

### registry_id=800 (ReturnByAssetStatement) — клиринг, не членские взносы

Marketplace в монорепе живёт в **двух контурах**:
1. **Система клиринга** (старый, не используется) — registry_id=800. Не использовать в новых фичах.
2. **Система членских взносов** (текущий MVP) — документы лежат **рядом** с актами приёма-передачи и ТТН; другая группа registry_id.

Для нового документа Marketplace-членские-взносы: завести новый registry_id рядом с актами/ТТН и проложить цепочку `cooptypes → factory → controller → desktop`:
1. `@coopenomics/docs-templates` (репозиторий C9S/docs-factory, `packages/docs-templates`): шаблон документа в `src/registry/` и строка в его `index.ts`.
2. `@coopenomics/docs-factory` (тот же репозиторий): сборщик документа и реестр; оба пакета выходят одной версией и приходят в монорепу PR-ом робота.
3. `@coopenomics/controller`: signed-document DTO + verify в сервисе.
4. `@coopenomics/desktop`: подпись через `Classes.Document` с новым registry_id.

## GraphQL каноны (controller + desktop)

### Описания @Field — бизнес-языком

В `@Field({ description })`, `@InputType`, `@ObjectType` нельзя писать «Story 4.1», «Эпик 3», «FR11a», «composite-entity», «dispatch pipeline», «tx_snapshot», «backend deterministic order_hash». Только пользовательский язык: «Идентификатор заказа», «ПВЗ получения», «Кол-во единиц товара». Story-ссылки и инвариант-комменты — только в inline-комментариях внутри сервиса.

### Enum вместо строковых литералов

Запрещены `if (offer.cycle_type === 'volume_based')`, `status: 'ACTIVE'`, `'PENDING_MODERATION'`. Любое поле с фиксированным набором (cycle_type, status, type, kind, role) — TypeScript `enum`, при необходимости `registerEnumType` для GraphQL. В тестах константы — тоже из enum, не дублирующие строки. Перед добавлением сравнения по строке — `enum MarketplaceOfferCycleType` / `MarketplaceOrderStatus` в `domain/entities/*.types.ts`.

### Пагинация — единый паттерн

В controller-resolver'ах пагинация делается единым каноническим паттерном:
- Вход: `@Args('options', { nullable: true }) options?: PaginationInputDTO` (импорт из `@coopenomics/extension-kit`, поля page/limit/sortBy/sortOrder).
- Выход: `createPaginationResult(ItemDTO, 'PaginatedXxx')` + сигнатура `Promise<PaginationResult<T>>` (items / totalCount / totalPages / currentPage).
- Repository принимает `PaginationInputDTO`, сам считает offset/limit/sort через `findAndCount` шлюза таблицы.

Канон: `time-tracker.resolver.ts`, `expenses-management.resolver.ts`, `generation.resolver.ts`. Никаких локальных `{ limit, offset }`.

### Никаких raw GraphQL-строк в desktop

В `components/desktop/src/pages/**/api/index.ts` и аналогах запрещены конструкции:
```ts
const QUERY = `query Foo { ... }`;
await sendPOST('/v1/graphql', { query: QUERY, variables });
```
Даже с комментарием «техдолг до Zeus regen».

Обязательная процедура перед UI-кодом под новую GraphQL-операцию:
1. Добавить/изменить DTO/resolver в `components/controller/src/...` (code-first).
2. `pnpm run generate-schema` в `components/controller/` → пересоздать `controller/schema.gql`.
3. `pnpm run generate-client` в `components/controller/` → graphql-zeus кладёт клиент в `components/sdk/src/zeus/`.
4. `pnpm run build` в `components/sdk/` → unbuild собирает `dist/`.
5. В desktop импортировать `Mutations.<Domain>.<Name>` / `Queries.<Domain>.<Name>` из `@coopenomics/sdk` — типизировано end-to-end.

Если на шаге 1 не хватает поля — добавить и запустить весь цикл; не оставлять заглушку «пока».

### Строгая типизация desktop API из SDK через IInput['data']

Каждый вызов `client.Mutation` / `client.Query` в `components/desktop/src/**/api/index.ts`:
1. Принимает аргументом объект `data: IXxxInput`, где `IXxxInput = Mutations.<Domain>.<Action>.IInput['data']` (или `Queries...`) — тип берётся **прямо из @coopenomics/sdk**, не переописывается.
2. Передаёт в `variables` объект `data` целиком: `{ variables: { data } }`. Запрещено разворачивать поля: `{ variables: { data: { a, b, c } } }`.

Канон — `features/Branch/CreateBranch/{api,model}/index.ts`: тип в model `export type IXxxInput = Mutations.X.Y.IInput['data']`; функция в api `function (data: IXxxInput) { ... variables: { data } }`. Не делать `as` cast'ов.
