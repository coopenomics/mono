/**
 * Мост между столом и изолированной рамкой приложения каталога (487-18).
 *
 * Фронт приложения работает в рамке с отдельным происхождением: браузер не
 * даёт ему памяти стола, хранилища ключей, IndexedDB и токена пайщика. Со
 * столом рамка говорит сообщениями, и стол исполняет только команды из
 * {@link BRIDGE_METHODS}:
 *
 *  - `init`    — кто пайщик, какой кооператив, какая тема оформления;
 *  - `graphql` — запрос к бэкенду приложения. Стол сам подставляет токен
 *                приложения: ядро принимает его только для этого приложения,
 *                запросы ядра от имени пайщика им не выполнить;
 *  - `core`    — запрос к ядру (03.12.2026, 487-46). Стол выполняет его
 *                токеном пайщика, только операции из перечня
 *                `coreOperations` описателя пакета (`core-operations.ts`);
 *                права пайщика проверяет ядро. Токен рамка не получает.
 *  - `grants`  — перечитать права пайщика на столы пакета (487-46): после
 *                подписи оферты права меняются, стол спрашивает их у ядра
 *                заново, обновляет меню и отдаёт рамке новый набор.
 *  - `sign`    — подпись документа по хэшу. Текст для показа стол берёт у
 *                ядра, окно подписи рисует стол, ключ рамку не покидает.
 *                Встречная подпись: рамка прикладывает документ с подписями
 *                прежних подписантов, ядро их сверяет, стол добавляет следующую подпись.
 *  - `requirePassport` — паспорт пайщика перед действием, которому он нужен
 *                (решение владельца 03.12.2026, 487-43). Стол проверяет паспорт
 *                в ядре и при его отсутствии открывает свой диалог ввода.
 *                Рамка получает только «готово» либо отказ: паспорт её не
 *                достигает.
 *  - `managePaymentMethods` — управление реквизитами пайщика (СБП и банковские
 *                счета) в едином окне стола (решение владельца 21.12.2026).
 *                Права изменения реквизитов приложению не передаются; закрытие
 *                окна завершает вызов, чтобы приложение перечитало список.
 *  - `transact` — операция с аккаунта пайщика (решение владельца 02.12.2026,
 *                «Робот совета»). Стол присылает действия ядру: ядро сверяет
 *                их с перечнем разрешённых и отвечает, с чем пайщик
 *                соглашается, человеческим языком. Окно рисует стол,
 *                подписывает его ключом пайщика только после подтверждения.
 *
 *  - `navigate`   — переход на страницу приложения: стол меняет свой адрес,
 *                   работают «Назад» и ссылки, рамка не перезагружается;
 *  - `setActions` — шапка страницы: кнопки действий (канон: главные
 *                   действия — справа вверху) и, по желанию, заголовок
 *                   страницы — имя открытого объекта («Собрание участка
 *                   „Ромашка“»). Без заголовка стол показывает название
 *                   страницы из манифеста. Нажатие кнопки стол передаёт рамке;
 *  - `watch`      — таблицы приложения для живого обновления: стол слушает
 *                   ленту изменений и передаёт рамке событие `changed`.
 *
 *  - `embed`        — клиент внешней службы (Matrix) на месте страницы
 *                     приложения (решение владельца 02.12.2026). Чужое
 *                     веб-приложение в рамке не работает: нет хранилища,
 *                     камеры и микрофона. Адрес клиента стол берёт у ядра,
 *                     рамка называет только службу и маршрут внутри клиента;
 *                     `service: null` снимает клиент. Смена страницы
 *                     приложения тоже снимает клиент;
 *  - `openExternal` — ссылка https в новой вкладке браузера: у рамки нет
 *                     права открывать окна;
 *  - `copy`         — текст в буфер обмена: у рамки нет доступа к буферу.
 *                     `silent` — без тоста стола: сообщение о копировании
 *                     показывает само приложение (подмена буфера в рамке);
 *  - `scan`         — код с камеры (04.12.2026, 487-46): изолированной рамке
 *                     браузер камеру не даёт, поэтому камеру и распознавание
 *                     открывает стол в своём окне поверх рамки и возвращает
 *                     рамке только распознанный код. Право рамки `device.camera`;
 *  - `download`     — архив документа на компьютер пайщика (решение владельца
 *                     03.12.2026): рамка передаёт агрегат документа, стол
 *                     собирает тот же архив, что на своих страницах (PDF и
 *                     подписи `.coopsig`), и сохраняет его. Песочница рамки
 *                     сама файлы не скачивает;
 *  - `notify`       — сообщение пайщику об успехе или ошибке. Показывает стол
 *                     своими тостами: у всех приложений и у стола один вид
 *                     сообщений и одно место на экране (слово владельца
 *                     02.12.2026). Только текст, без разметки и ссылок;
 *  - `close`        — закрыть окно приложения поверх стола (487-46): рамка
 *                     окна сообщает, что дело сделано. Рамке страницы и
 *                     вкладки команда ничего не делает.
 *
 * Сам стол сообщает рамке события (сообщение без `id`, с полем `event`):
 * `route` — открыта другая страница приложения, `action` — нажата кнопка
 * действия, `changed` — изменилась таблица приложения.
 *
 * Токен пайщика, токен приложения и ключ в рамку не передаются.
 */

/** Признак сообщения моста и версия протокола. */
export const BRIDGE_MARK = 1;

/** Команды, которые стол исполняет для рамки. */
export const BRIDGE_METHODS = [
  'init',
  'graphql',
  'core',
  'grants',
  'sign',
  'transact',
  'requirePassport',
  'managePaymentMethods',
  'navigate',
  'setActions',
  'setMenuSubItems',
  'watch',
  'embed',
  'openExternal',
  'copy',
  // Камера и распознавание кода — окном стола по праву рамки `device.camera` (04.12.2026).
  'scan',
  'download',
  'notify',
  // Окно приложения поверх стола (487-46): рамка закрывает своё окно, когда дело сделано.
  'close',
  // В рамке открыто окно или панель: стол затемняет всё вокруг рамки (04.12.2026).
  'backdrop',
  // В рамке грузится страница: стол показывает свою полосу загрузки (04.12.2026).
  'loading',
] as const;
export type BridgeMethod = (typeof BRIDGE_METHODS)[number];

/** Предел длины запроса GraphQL от приложения, символов. */
const GRAPHQL_QUERY_MAX = 20_000;

/** Хэш документа: sha256 в шестнадцатеричной записи. */
const DOCUMENT_HASH_REGEX = /^[a-fA-F0-9]{64}$/;

/** Запрос рамки к столу. */
export interface BridgeRequest {
  id: string | number;
  method: BridgeMethod;
  params: Record<string, unknown>;
}

/** Причина, по которой сообщение рамки не исполняется. */
export type BridgeRefusal = 'notBridge' | 'unknownMethod' | 'badRequest';

/** Итог разбора сообщения рамки: запрос к исполнению либо причина отказа. */
export type BridgeParseResult = BridgeRequest | { refusal: BridgeRefusal; id?: string | number; method?: string };

/** Параметры `graphql`: запрос и переменные; `null` — составлены неверно. */
function graphqlParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { query, variables } = params;
  if (typeof query !== 'string' || query.length === 0 || query.length > GRAPHQL_QUERY_MAX) return null;
  if (variables === undefined) return { query, variables: {} };
  return typeof variables === 'object' && variables !== null ? { query, variables } : null;
}

/** Предел объёма документа с подписями для встречной подписи, символов JSON. */
const COUNTERSIGN_JSON_MAX = 64_000;

/**
 * Параметры `sign`: хэш документа и, для встречной подписи, документ с
 * подписями прежних подписантов (решение владельца 03.12.2026, 487-43).
 * Подписанный документ стол не принимает на веру: подписи и совпадение с
 * оригиналом сверяет ядро. `null` — хэша нет, он вне формата либо документ
 * с подписями составлен неверно.
 */
function signParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { hash, countersign } = params;
  if (typeof hash !== 'string' || !DOCUMENT_HASH_REGEX.test(hash)) return null;
  if (countersign === undefined || countersign === null) return { hash: hash.toUpperCase() };
  if (typeof countersign !== 'object' || Array.isArray(countersign)) return null;
  const signatures = (countersign as Record<string, unknown>).signatures;
  if (!Array.isArray(signatures) || signatures.length === 0) return null;
  return JSON.stringify(countersign).length <= COUNTERSIGN_JSON_MAX ? { hash: hash.toUpperCase(), countersign } : null;
}

/** Больше действий в одной подписи пайщик не прочтёт; столько же принимает ядро. */
export const TRANSACT_ACTIONS_MAX = 20;
/** Предел объёма действий одной подписи, символов JSON. */
const TRANSACT_JSON_MAX = 16_000;

/** Действие цепи из рамки: контракт, имя, подписи и данные-объект. */
function isChainAction(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const { account, name, authorization, data } = value as Record<string, unknown>;
  return (
    typeof account === 'string' &&
    typeof name === 'string' &&
    Array.isArray(authorization) &&
    typeof data === 'object' &&
    data !== null &&
    !Array.isArray(data)
  );
}

/**
 * Параметры `transact`: от 1 до 20 действий цепи. Смысл действий стол не
 * проверяет — это делает ядро и отвечает текстом окна подписи.
 */
function transactParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { actions } = params;
  if (!Array.isArray(actions) || actions.length === 0 || actions.length > TRANSACT_ACTIONS_MAX) return null;
  if (!actions.every(isChainAction)) return null;
  return JSON.stringify(actions).length <= TRANSACT_JSON_MAX ? { actions } : null;
}

/** Имя страницы и кнопки действия: латиница, цифры, дефис. */
const BRIDGE_NAME_REGEX = /^[a-z][a-z0-9-]{0,31}$/;
/** Значение параметра адреса страницы: идентификатор без разделителей пути. */
const ROUTE_PARAM_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
/** Имя параметра адреса страницы. */
const ROUTE_PARAM_NAME_REGEX = /^[a-z][a-zA-Z0-9_]{0,31}$/;
/** Значок Material Icons. */
const ACTION_ICON_REGEX = /^[a-z0-9_]{1,40}$/;
/** Предел числа кнопок действий в шапке и длины подписи. */
const ACTIONS_MAX = 4;
const ACTION_LABEL_MAX = 40;

/** Вид кнопки действия в шапке — из обёрток канона. */
export enum BridgeActionVariant {
  PRIMARY = 'primary',
  SECONDARY = 'secondary',
  DANGER = 'danger',
}

/** Предел пунктов меню кнопки, длины подписи пункта и значения счётчика. */
const ACTION_MENU_MAX = 20;
const ACTION_MENU_LABEL_MAX = 60;
const ACTION_BADGE_MAX = 999;
/** Имя пункта меню: ключ, который приложение получит обратно (статус, фильтр). */
const ACTION_MENU_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Пункт меню кнопки шапки (фильтр по состоянию и подобные). `checked` —
 * галочка пункта: `true`/`false` — пункт с флажком, `null` — простой пункт.
 */
export interface BridgeActionMenuItem {
  id: string;
  label: string;
  icon: string | null;
  checked: boolean | null;
  /** Черта под пунктом: отделяет «Показать все» от списка состояний. */
  separator: boolean;
}

/** Кнопка действия страницы приложения в шапке стола. */
export interface BridgeAction {
  id: string;
  label: string;
  icon: string | null;
  variant: BridgeActionVariant;
  disabled: boolean;
  /** Кнопка ждёт ответа (обновление списка): стол показывает загрузку. */
  loading: boolean;
  /** Счётчик на кнопке (сколько состояний выбрано); `null` — без счётчика. */
  badge: number | null;
  /** Меню кнопки: нажатие пункта стол передаёт рамке с именем пункта; `null` — простая кнопка. */
  menu: BridgeActionMenuItem[] | null;
}

/** Параметры адреса страницы: до четырёх строк-идентификаторов; `null` — составлены неверно. */
function routeParams(value: unknown): Record<string, string> | null {
  const given = value === undefined ? {} : value;
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return null;
  const entries = Object.entries(given as Record<string, unknown>);
  if (entries.length > 4) return null;
  const valid = entries.every(([key, item]) => ROUTE_PARAM_NAME_REGEX.test(key) && typeof item === 'string' && ROUTE_PARAM_REGEX.test(item));
  return valid ? (Object.fromEntries(entries) as Record<string, string>) : null;
}

/**
 * Страницы стола ядра, на которые рамка переходит по имени маршрута (487-46):
 * «Стол заказов» ведёт поставщика к его реквизитам, а заказчика из окна
 * кошелька — ко всем кошелькам на столе пайщика (08.12.2026), гостя — ко
 * входу и регистрации (09.12.2026). Параметр адреса
 * один — кооператив, его подставляет стол.
 */
export const DESKTOP_PAGES: ReadonlySet<string> = new Set(['payment-methods', 'wallet', 'signin', 'signup', 'cashier-payments']);

/**
 * Цель перехода `navigate`: страница пакета по имени, иначе страница стола
 * ядра из перечня `DESKTOP_PAGES`; `null` — страницы нет.
 */
export function navigateTarget<P extends { name: string }>(
  pages: readonly P[],
  name: string,
): { page: P } | { desktop: string } | null {
  const page = pages.find((item) => item.name === name);
  if (page) return { page };
  return DESKTOP_PAGES.has(name) ? { desktop: name } : null;
}

/** Предел ключей строки запроса страницы — тот же, что стол передаёт рамке. */
export const ROUTE_QUERY_KEYS_MAX = 8;
/** Предел длины значения строки запроса, знаков. */
export const ROUTE_QUERY_VALUE_MAX = 512;
/** Имя параметра строки запроса: `tab`, `from`, `item`. */
const ROUTE_QUERY_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/;

/** Строка запроса страницы (`?tab=archive`, 487-46); `null` — составлена неверно. */
function routeQuery(value: unknown): Record<string, string> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > ROUTE_QUERY_KEYS_MAX) return null;
  const valid = entries.every(([key, item]) => ROUTE_QUERY_NAME_REGEX.test(key) && typeof item === 'string' && item.length <= ROUTE_QUERY_VALUE_MAX);
  return valid ? (Object.fromEntries(entries) as Record<string, string>) : null;
}

/** Подпункт левого меню стола под страницей приложения (например, избранное). */
export interface BridgeMenuSubItem {
  key: string;
  label: string;
  page: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
}

const MENU_SUB_ITEMS_MAX = 30;
const MENU_SUB_ITEM_LABEL_MAX = 80;
const MENU_SUB_ITEM_KEY_MAX = 120;

function menuSubItemsParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { parent, items } = params;
  if (typeof parent !== 'string' || !BRIDGE_NAME_REGEX.test(parent)) return null;
  if (!Array.isArray(items) || items.length > MENU_SUB_ITEMS_MAX) return null;
  const clean: BridgeMenuSubItem[] = [];
  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const item = raw as Record<string, unknown>;
    if (typeof item.key !== 'string' || !item.key.trim() || item.key.length > MENU_SUB_ITEM_KEY_MAX) return null;
    if (typeof item.label !== 'string' || !item.label.trim() || item.label.length > MENU_SUB_ITEM_LABEL_MAX) return null;
    if (typeof item.page !== 'string' || !BRIDGE_NAME_REGEX.test(item.page)) return null;
    const itemParams = routeParams(item.params);
    if (itemParams === null) return null;
    const itemQuery = item.query === undefined ? undefined : routeQuery(item.query);
    if (itemQuery === null) return null;
    clean.push({
      key: item.key,
      label: item.label.trim(),
      page: item.page,
      ...(Object.keys(itemParams).length ? { params: itemParams } : {}),
      ...(itemQuery && Object.keys(itemQuery).length ? { query: itemQuery } : {}),
    });
  }
  return { parent, items: clean };
}

/**
 * Параметры `navigate`: имя страницы, параметры её адреса и, по желанию,
 * строка запроса; `null` — составлены неверно.
 */
function navigateParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { page } = params;
  if (typeof page !== 'string' || !BRIDGE_NAME_REGEX.test(page)) return null;
  const clean = routeParams(params.params);
  if (clean === null) return null;
  if (params.query === undefined) return { page, params: clean };
  const query = routeQuery(params.query);
  return query === null ? null : { page, params: clean, query };
}

const ACTION_VARIANTS: ReadonlySet<string> = new Set(Object.values(BridgeActionVariant));

/** Одна кнопка действия; `null` — имя или подпись вне формата. */
function bridgeAction(item: unknown): BridgeAction | null {
  const { id, label, icon, variant, disabled, loading, badge, menu } = (item ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !BRIDGE_NAME_REGEX.test(id)) return null;
  if (typeof label !== 'string' || label.trim().length === 0 || label.length > ACTION_LABEL_MAX) return null;
  const items = actionMenu(menu);
  if (items === false) return null;
  return {
    id,
    label: label.trim(),
    icon: actionIcon(icon),
    variant: actionVariant(variant),
    disabled: disabled === true,
    loading: loading === true,
    badge: actionBadge(badge),
    menu: items,
  };
}

/** Счётчик на кнопке: целое от 1 до 999; ноль и прочее — без счётчика. */
function actionBadge(badge: unknown): number | null {
  return Number.isInteger(badge) && (badge as number) > 0 && (badge as number) <= ACTION_BADGE_MAX ? (badge as number) : null;
}

/**
 * Меню кнопки: `null` — нет меню, `false` — составлено неверно (не список,
 * больше двадцати пунктов, пункт без имени или подписи, повтор имени).
 */
function actionMenu(menu: unknown): BridgeActionMenuItem[] | null | false {
  if (menu === undefined || menu === null) return null;
  if (!Array.isArray(menu) || menu.length === 0 || menu.length > ACTION_MENU_MAX) return false;
  const items = menu.map(actionMenuItem);
  if (items.some((entry) => entry === null)) return false;
  const ids = new Set(items.map((entry) => (entry as BridgeActionMenuItem).id));
  return ids.size === items.length ? (items as BridgeActionMenuItem[]) : false;
}

function actionMenuItem(item: unknown): BridgeActionMenuItem | null {
  const { id, label, icon, checked, separator } = (item ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !ACTION_MENU_ID_REGEX.test(id)) return null;
  if (typeof label !== 'string' || label.trim().length === 0 || label.length > ACTION_MENU_LABEL_MAX) return null;
  if (CONTROL_CHARS_REGEX.test(label)) return null;
  return {
    id,
    label: label.trim(),
    icon: actionIcon(icon),
    checked: typeof checked === 'boolean' ? checked : null,
    separator: separator === true,
  };
}

/** Значок кнопки; вне формата — без значка. */
function actionIcon(icon: unknown): string | null {
  return typeof icon === 'string' && ACTION_ICON_REGEX.test(icon) ? icon : null;
}

/** Вид кнопки из обёрток канона; неизвестный вид — второстепенная кнопка. */
function actionVariant(variant: unknown): BridgeActionVariant {
  return typeof variant === 'string' && ACTION_VARIANTS.has(variant) ? (variant as BridgeActionVariant) : BridgeActionVariant.SECONDARY;
}

/** Предел длины заголовка страницы в шапке. */
const PAGE_TITLE_MAX = 80;
/** Управляющие символы и переводы строки: заголовок — одна строка текста. */
const CONTROL_CHARS_REGEX = /[\u0000-\u001f\u007f]/;

/**
 * Заголовок страницы: `null` — нет поля (стол показывает название страницы из
 * манифеста), `false` — составлен неверно. Только текст: шапка выводит его
 * интерполяцией, разметка не исполняется.
 */
function pageTitle(value: unknown): string | null | false {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return false;
  const title = value.trim();
  if (title.length === 0 || title.length > PAGE_TITLE_MAX || CONTROL_CHARS_REGEX.test(title)) return false;
  return title;
}

/**
 * Параметры `setActions`: до четырёх кнопок и заголовок страницы. Пустой
 * список снимает кнопки, отсутствие заголовка возвращает название страницы.
 */
function actionsParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { actions } = params;
  if (!Array.isArray(actions) || actions.length > ACTIONS_MAX) return null;
  const clean = actions.map(bridgeAction);
  if (clean.some((action) => action === null)) return null;
  const ids = new Set(clean.map((action) => (action as BridgeAction).id));
  const title = pageTitle(params.title);
  if (title === false) return null;
  return ids.size === clean.length ? { actions: clean, title } : null;
}

/** Имя таблицы базы приложения для ленты изменений. */
export const LIVE_TABLE_REGEX = /^[a-z][a-z0-9_]{0,62}$/;
/**
 * Таблица ядра для ленты (487-46): таблица цепи `контракт::таблица`
 * (`marketplace::config`), таблица базы ядра `core::таблица`
 * (`core::payments`) либо таблица базы расширения ядра `код::таблица`
 * (`expenses::expense_proposals`) — под тем кодом, которым ядро её сигналит.
 * Рамка слушает только таблицы из перечня `chainTables` описателя пакета;
 * лента передаёт лишь сигнал «таблица изменилась», личные таблицы ядро
 * сигналит только владельцу строки и совету.
 */
export const CHAIN_TABLE_REGEX = /^(?:[a-z1-5.]{1,12}::[a-z1-5.]{1,12}|[a-z][a-z0-9_-]{0,31}::[a-z][a-z0-9_]{0,62})$/;
/** Предел таблиц каждого вида, которые рамка слушает: экраны «Стола заказов» слушают до трёх десятков. */
const WATCH_MAX = 40;

/** Таблица ленты: таблица цепи `контракт::таблица` либо таблица базы пакета. */
export function liveTableRef(table: string, packageId: string): { code: string; table: string } {
  const [code, name] = CHAIN_TABLE_REGEX.test(table) ? table.split('::') : [packageId, table];
  return { code, table: name };
}

/** Список имён по образцу и в пределе; `null` — не список либо имя вне образца. */
function liveList(value: unknown, pattern: RegExp): string[] | null {
  if (!Array.isArray(value) || value.length > WATCH_MAX) return null;
  if (!value.every((item) => typeof item === 'string' && pattern.test(item))) return null;
  return [...new Set(value as string[])];
}

/**
 * Параметры `watch`: таблицы приложения и, по желанию, таблицы цепи `chain`;
 * пустые списки снимают подписку.
 */
function watchParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const tables = liveList(params.tables, LIVE_TABLE_REGEX);
  if (tables === null) return null;
  if (params.chain === undefined) return { tables };
  const chain = liveList(params.chain, CHAIN_TABLE_REGEX);
  return chain === null ? null : { tables, chain };
}

/** Имя внешней службы для `embed`: перечень служб с клиентом ведёт ядро. */
const EMBED_SERVICE_REGEX = /^[a-z][a-z0-9_]{0,31}$/;
/**
 * Маршрут внутри клиента службы — часть адреса после `#`: `/room/!id:server`.
 * Без пробелов, кавычек и угловых скобок; стол приклеивает его к адресу от ядра.
 */
const EMBED_HASH_REGEX = /^\/[A-Za-z0-9._~:@!$&'()*+,;=%/?-]{0,300}$/;

/** Параметры `embed`: служба и маршрут внутри клиента; `service: null` снимает клиент. */
function embedParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { service, hash } = params;
  if (service === null) return { service: null, hash: null };
  if (typeof service !== 'string' || !EMBED_SERVICE_REGEX.test(service)) return null;
  if (hash === undefined || hash === null) return { service, hash: null };
  return typeof hash === 'string' && EMBED_HASH_REGEX.test(hash) ? { service, hash } : null;
}

/** Предел длины внешней ссылки. */
const EXTERNAL_URL_MAX = 2_000;

/** Параметры `openExternal`: только https, без учётных данных в адресе. */
function externalParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { url } = params;
  if (typeof url !== 'string' || url.length > EXTERNAL_URL_MAX) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
  return { url: parsed.toString() };
}

/** Предел длины текста для буфера обмена. */
const COPY_TEXT_MAX = 4_000;

/**
 * Параметры `copy`: непустой текст в пределе длины и признак «без тоста
 * стола» — приложение само сообщает пайщику о копировании.
 */
function copyParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { text } = params;
  if (typeof text !== 'string' || text.length === 0 || text.length > COPY_TEXT_MAX) return null;
  return { text, silent: params.silent === true };
}

/** Виды кодов, которые распознаёт браузер (`BarcodeDetector`): QR и штрих-коды. */
export const SCAN_FORMATS: ReadonlySet<string> = new Set([
  'aztec',
  'codabar',
  'code_128',
  'code_39',
  'code_93',
  'data_matrix',
  'ean_13',
  'ean_8',
  'itf',
  'pdf417',
  'qr_code',
  'upc_a',
  'upc_e',
]);
/** Без указания видов стол распознаёт QR. */
export const SCAN_DEFAULT_FORMATS: readonly string[] = ['qr_code'];
/** Предел длины подсказки в окне камеры: одна фраза. */
const SCAN_HINT_MAX = 120;

/** Виды кодов для `scan`: без указания — QR, повторы схлопываются; `null` — вне перечня браузера. */
function scanFormats(formats: unknown): string[] | null {
  if (formats === undefined) return [...SCAN_DEFAULT_FORMATS];
  if (!Array.isArray(formats) || formats.length === 0 || formats.length > SCAN_FORMATS.size) return null;
  const known = formats.every((item) => typeof item === 'string' && SCAN_FORMATS.has(item));
  return known ? [...new Set(formats as string[])] : null;
}

/** Подсказка окна камеры: одна строка текста; `null` — нет подсказки, `false` — вне формата. */
function scanHint(hint: unknown): string | null | false {
  if (hint === undefined || hint === null) return null;
  if (typeof hint !== 'string') return false;
  const text = hint.trim();
  return text.length > 0 && text.length <= SCAN_HINT_MAX && !CONTROL_CHARS_REGEX.test(text) ? text : false;
}

/**
 * Параметры `scan`: виды кодов из перечня браузера и подсказка в окне камеры
 * («Наведите камеру на штрих-код имущества»); `null` — составлены неверно.
 */
function scanParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const formats = scanFormats(params.formats);
  const hint = scanHint(params.hint);
  return formats === null || hint === false ? null : { formats, hint };
}

/**
 * Предел PDF документа в агрегате для `download`, символов base64 (около 15 МБ
 * файла): больше документ кооператива не бывает, а сообщение рамки держит
 * память стола.
 */
const DOWNLOAD_BINARY_MAX = 20_000_000;
/** Предел остальной части агрегата (мета, подписи, сертификаты), символов JSON. */
const DOWNLOAD_META_MAX = 200_000;
/** Строка base64 без переводов строк. */
const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

/** Поле-объект: не массив и не `null`. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Параметры `download`: агрегат документа — PDF строкой base64 и подписанный
 * документ с подписями. Архив стол собирает сам; имя файла он строит из
 * названия документа и очищает, поэтому рамка не задаёт ни имя, ни вид файла.
 * Подписи стол не проверяет: архив повторяет то, что пайщик видит на
 * странице, а проверку подписи выполняет тот, кто получил архив.
 */
/** PDF документа строкой base64 в пределе объёма. */
function isPdfBase64(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= DOWNLOAD_BINARY_MAX && BASE64_REGEX.test(value);
}

/** Подписанный документ: нет поля либо объект, подписи — нет либо список. */
function isSignedPart(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (!isRecord(value)) return false;
  const { signatures } = value;
  return signatures === undefined || signatures === null || Array.isArray(signatures);
}

function downloadParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { document } = params;
  if (!isRecord(document) || !isRecord(document.rawDocument)) return null;
  const { binary, ...rawRest } = document.rawDocument;
  if (!isPdfBase64(binary) || !isSignedPart(document.document)) return null;
  const rest = { ...document, rawDocument: rawRest };
  if (JSON.stringify(rest).length > DOWNLOAD_META_MAX) return null;
  return { document };
}

/** Вид сообщения пайщику от приложения. */
export enum BridgeNotifyKind {
  SUCCESS = 'success',
  ERROR = 'error',
}

/** Предел длины сообщения пайщику: тост — одна-две фразы, а не текст. */
const NOTIFY_TEXT_MAX = 300;

/** Параметры `notify`: вид сообщения и непустой текст в пределе длины. */
function notifyParams(params: Record<string, unknown>): Record<string, unknown> | null {
  const { kind, message } = params;
  if (!Object.values(BridgeNotifyKind).includes(kind as BridgeNotifyKind)) return null;
  if (typeof message !== 'string') return null;
  const text = message.trim();
  return text.length > 0 && text.length <= NOTIFY_TEXT_MAX ? { kind, message: text } : null;
}

/** Адрес клиента службы с маршрутом внутри клиента: прежняя часть после `#` заменяется. */
export function embedSource(base: string, hash: string | null): string {
  if (!hash) return base;
  return `${base.split('#')[0]}#${hash}`;
}

/** Проверка параметров по командам; команда без параметров получает пустой объект. */
const PARAMS_OF: Record<BridgeMethod, (params: Record<string, unknown>) => Record<string, unknown> | null> = {
  // Признак `fullFrame`: приложение держит страницу на месте рамки само,
  // стол показывает рамку во весь экран (09.12.2026). Другие поля — нет.
  init: (params) => (params.fullFrame === true ? { fullFrame: true } : {}),
  graphql: graphqlParams,
  core: graphqlParams,
  grants: () => ({}),
  sign: signParams,
  navigate: navigateParams,
  setActions: actionsParams,
  setMenuSubItems: menuSubItemsParams,
  watch: watchParams,
  embed: embedParams,
  openExternal: externalParams,
  copy: copyParams,
  scan: scanParams,
  download: downloadParams,
  notify: notifyParams,
  transact: transactParams,
  requirePassport: () => ({}),
  managePaymentMethods: () => ({}),
  close: () => ({}),
  backdrop: (params) => (typeof params.on === 'boolean' ? { on: params.on } : null),
  loading: (params) => (typeof params.on === 'boolean' ? { on: params.on } : null),
};

/** События стола для рамки. */
export enum BridgeEvent {
  /** Открыта другая страница приложения. */
  ROUTE = 'route',
  /** Нажата кнопка действия в шапке. */
  ACTION = 'action',
  /** Изменилась таблица приложения (лента изменений ядра). */
  CHANGED = 'changed',
  /** Пайщик переключил тему стола: рамка применяет новые токены оформления. */
  THEME = 'theme',
  /** Пайщик нажал на затемнение стола: рамка закрывает своё верхнее окно. */
  BACKDROP_CLICK = 'backdrop-click',
  /** Место страницы на экране изменилось: рамка во весь экран переставляет страницу. */
  LAYOUT = 'layout',
}

/** Сообщение стола рамке о событии. */
export function bridgeEvent(event: BridgeEvent, data: unknown): Record<string, unknown> {
  return { coopBridge: BRIDGE_MARK, event, data };
}

/**
 * Нажатие кнопки шапки для рамки: имя кнопки, у кнопки с меню — ещё имя
 * пункта (фильтр по состоянию «Стола заказов», 487-46).
 */
export function actionPressEvent(id: string, item?: string): Record<string, unknown> {
  return bridgeEvent(BridgeEvent.ACTION, item ? { id, item } : { id });
}

/** Идентификатор запроса рамки; `null` — сообщение не от моста. */
function bridgeId(data: unknown): { id: string | number; raw: Record<string, unknown> } | null {
  if (typeof data !== 'object' || data === null) return null;
  const raw = data as Record<string, unknown>;
  const id = raw.id;
  const marked = raw.coopBridge === BRIDGE_MARK && (typeof id === 'string' || typeof id === 'number');
  return marked ? { id: id as string | number, raw } : null;
}

/**
 * Разобрать сообщение рамки. Данные составил недоверенный код: каждое поле
 * проверяется, лишние поля отбрасываются.
 */
export function parseBridgeRequest(data: unknown): BridgeParseResult {
  const envelope = bridgeId(data);
  if (envelope === null) return { refusal: 'notBridge' };
  const { id, raw } = envelope;
  const method = raw.method;
  if (typeof method !== 'string' || !(BRIDGE_METHODS as readonly string[]).includes(method)) {
    return { refusal: 'unknownMethod', id, method: String(method) };
  }
  const given = typeof raw.params === 'object' && raw.params !== null ? (raw.params as Record<string, unknown>) : {};
  const params = PARAMS_OF[method as BridgeMethod](given);
  return params === null ? { refusal: 'badRequest', id } : { id, method: method as BridgeMethod, params };
}

/** Координаты пакета `@scope/name`; `null` — имя вне формата. */
export function packageCoords(packageId: string): { scope: string; name: string } | null {
  const match = /^@([a-z0-9][a-z0-9-]{0,63})\/([a-z0-9][a-z0-9-]{0,63})$/.exec(packageId);
  return match ? { scope: match[1], name: match[2] } : null;
}

/**
 * Изоляция рамки приложения (`sandbox`). Своего происхождения у рамки нет
 * (`allow-same-origin` не дан): хранилище, куки и токен стола ей недоступны.
 *
 * `allow-forms` (05.12.2026): без него браузер запрещает отправку формы ещё до
 * события `submit`, и формы приложений (`BaseForm`, `q-form`) молча не
 * срабатывали — кнопка «Подписать и объявить» собрания участка не делала
 * ничего. Настоящую отправку формы по адресу по-прежнему закрывает политика
 * содержимого: `form-action 'none'` здесь и в ответе ядра для режима адреса.
 */
export const FRAME_SANDBOX = 'allow-scripts allow-forms';

/**
 * Политика содержимого рамки: сценарии и стили — только из самой страницы,
 * картинки — встроенные, сеть закрыта целиком. Запросы приложения идут
 * командой моста `graphql`, поэтому своя сеть рамке не требуется; без неё
 * страница не отправит наружу то, что показал ей пайщик.
 */
const FRAME_POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'";

/** Имя токена оформления стола и значение, годное для вставки в таблицу стилей. */
const THEME_TOKEN_NAME = /^--p-[a-z0-9-]+$/;
const THEME_TOKEN_VALUE = /^[#\w\s.,()%-]+$/;

/**
 * Таблица стилей с токенами оформления стола. Удвоенный `:root` сильнее
 * значений по умолчанию из самой страницы, поэтому страница с первого кадра
 * нарисована в теме стола, без смены цветов после ответа `init`.
 */
function themeStyle(tokens: Record<string, string>): string {
  const rules = Object.entries(tokens)
    .filter(([name, value]) => THEME_TOKEN_NAME.test(name) && THEME_TOKEN_VALUE.test(value))
    .map(([name, value]) => `${name}:${value}`);
  return rules.length ? `<style>:root:root{${rules.join(';')}}</style>` : '';
}

/**
 * Поставить политику первой в страницу приложения. Политика, объявленная
 * раньше содержимого, действует на всё, что идёт после неё: страница
 * может только ужесточить её, но не снять. Следом идут токены оформления
 * стола, если они переданы.
 */
export function withFramePolicy(html: string, tokens: Record<string, string> = {}): string {
  const head = `<meta http-equiv="Content-Security-Policy" content="${FRAME_POLICY}">${themeStyle(tokens)}`;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? `${doctype[0]}${head}${html.slice(doctype[0].length)}` : `${head}${html}`;
}
