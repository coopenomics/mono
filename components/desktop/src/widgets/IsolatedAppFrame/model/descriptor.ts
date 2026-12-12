/**
 * Разбор описателя изолированного фронта приложения каталога (487-18).
 * Чистые функции без Vue: файл фронта составил издатель, каждое поле
 * проверяется до того, как стол покажет страницу приложения.
 */
import { CHAIN_TABLE_REGEX, LIVE_TABLE_REGEX } from './bridge';

/** Значение признака `coopenomicsFrontend` у изолированного фронта. */
export const FRAME_FRONTEND_KIND = 'frame';

/** Имя рабочего стола и его маршрута: латиница, цифры, дефис. */
const WORKSPACE_NAME_REGEX = /^[a-z][a-z0-9-]{1,31}$/;
/** Значок Material Icons: имя из строчных букв и подчёркиваний. */
const ICON_REGEX = /^[a-z0-9_]{1,40}$/;
/** Предел длины заголовка рабочего стола. */
const TITLE_MAX = 60;

/** Имя страницы приложения: латиница, цифры, дефис. */
const PAGE_NAME_REGEX = /^[a-z][a-z0-9-]{0,47}$/;
/**
 * Путь страницы: части из латиницы и параметры `:id`, через «/». Последний
 * параметр бывает необязательным (`warehouse/:section?`, 487-46).
 * До 6 сегментов и подчёркивания в именах параметров (`:project_hash`, 487-45).
 */
const PAGE_PATH_REGEX = /^[a-z0-9-]+(\/(:[a-z][a-zA-Z0-9_]{0,31}|[a-z0-9-]+)){0,4}(\/(:[a-z][a-zA-Z0-9_]{0,31}\??|[a-z0-9-]+))?$/;
/**
 * Предел числа страниц одного рабочего стола приложения. 120 — стол
 * «Благороста» с деревом проект → компонент → задача (487-45) с запасом.
 */
const PAGES_MAX = 120;
/**
 * Предел числа рабочих столов одного приложения. «Стол заказов» несёт четыре
 * стола (заказчик, поставщик, пункт выдачи, администратор), как в монолите.
 */
const WORKSPACES_MAX = 6;
/**
 * Право страницы вида «Ресурс:действие[:охват]» (`Order:create`,
 * `Warehouse:read:own-KU`): тот же образец, что у прав столов встроенных
 * расширений. Права пайщика ядро получает у приложения (487-46).
 */
const GRANT_REGEX = /^[A-Z][A-Za-z]{0,39}:[a-z][a-zA-Z-]{0,39}(:[a-zA-Z-]{1,40})?$/;

/** Страница приложения: пункт меню стола и адрес. Рамка одна на все страницы. */
export interface FramePage {
  /** Имя страницы: по нему рамка запрашивает переход (`navigate`). */
  name: string;
  /** Путь внутри рабочего стола: `templates`, `templates/:id`. */
  path: string;
  title: string;
  icon: string;
  /** Страница без пункта меню (карточка, редактор). */
  hidden: boolean;
  /** Пункт меню, который подсвечивается на скрытой странице. */
  menu: string | null;
  /**
   * Кому стол показывает страницу; `null` — как весь рабочий стол
   * (`workspace.access`). Страница совета внутри приложения для пайщиков
   * (комнаты секретаря, ключи совета) скрыта из меню и маршрута, как у
   * встроенных расширений с правом страницы.
   */
  access: FrameAccess | null;
  /**
   * Страница кооперативного участка (вариант А, решение владельца 03.12.2026):
   * стол рисует над рамкой строку роли и вкладки приложений, вовлечённых в
   * участок; рамка приложения — вкладка «Участок». `null` — обычная страница.
   */
  branch: FrameBranchPage | null;
  /**
   * Право пайщика на страницу из таблицы прав приложения (`Order:create`);
   * задано — стол показывает страницу по нему, а не по уровню доступа.
   * Права пайщика ядро получает у приложения вместе со списком фронтов.
   */
  requires: string | null;
  /**
   * Страница открыта без входа (09.12.2026): приложение объявляет её гостевой,
   * председатель может выбрать её стартовой для гостей. Вошедшему пайщику
   * стол показывает её по `requires` и уровню доступа, как прежде.
   */
  guest: boolean;
  /** Страница-шлюз стола: навигационный гард уводит на неё при отсутствии прав на рабочую страницу. */
  gate: boolean;
  /**
   * Страница-шлюз рабочего стола (подключение к программе, выбор участка):
   * страж навигации ведёт на неё вместо «Недостаточно прав доступа», когда
   * у пайщика нет рабочего права, но есть право на сам шлюз (`meta.gate`).
   */
  gate: boolean;
  /**
   * Число у пункта меню страницы (487-46): сколько дел ждёт пайщика. Стол
   * спрашивает его у бэкенда приложения запросом и перечитывает по ленте
   * изменений; `null` — числа нет.
   */
  badge: FrameSurfaceQuery | null;
  /** Рабочий стол, которому принадлежит страница: из его имени стол строит имя маршрута. */
  workspace: string;
}

/**
 * Запрос стола к бэкенду приложения для места вне рамки (487-46): корневое
 * поле схемы приложения и таблицы ленты, по сигналу которых ответ
 * перечитывается. Таблица — таблица базы приложения либо таблица ядра из
 * перечня `chainTables`.
 */
export interface FrameSurfaceQuery {
  query: string;
  tables: string[];
}

/**
 * Вкладка приложения на странице кооперативного участка (487-46): страница
 * приложения с параметром `:braname` в пути. Стол показывает вкладку
 * участку, для которого запрос `involved(braname)` ответил `true`.
 */
export interface FrameBranchTab {
  id: string;
  title: string;
  icon: string;
  /** Страница приложения, которую рамка вкладки показывает. */
  page: string;
  /** Запрос вовлечённости участка: поле с аргументом `braname`, ответ — признак. */
  involved: FrameSurfaceQuery;
}

/**
 * Окно приложения поверх стола (487-46): стол спрашивает запрос-проверку при
 * входе и по ленте изменений и при ответе `true` открывает рамку страницы
 * приложения диалогом поверх любого экрана. Рамка закрывает окно командой
 * моста `close`.
 */
export interface FrameOverlay {
  id: string;
  /** Страница приложения, которую показывает окно. */
  page: string;
  /** Запрос-проверка: поле без аргументов, ответ — признак. */
  check: FrameSurfaceQuery;
}

/**
 * Откуда стол берёт участок страницы участка: из параметра `:braname` адреса
 * (страница участка из реестра) либо участок самого пайщика («Мой участок»).
 */
export enum FrameBranchPage {
  ROUTE = 'route',
  OWN = 'own',
}

const FRAME_BRANCH_PAGE: ReadonlySet<string> = new Set(Object.values(FrameBranchPage));

/** Параметр адреса страницы участка из реестра. */
export const FRAME_BRANCH_PARAM = 'braname';

/**
 * Изолированный фронт: рабочий стол, его страницы и сам фронт — либо страница
 * HTML строкой (`html`), либо входной файл сборки (`entry`), которую узел
 * отдаёт по адресу версии (487-39).
 */
/**
 * Кому стол показывает рабочий стол приложения в меню: всем принятым
 * пайщикам, совету либо только председателю. Это видимость, не защита:
 * запросы чужого пайщика отклоняет бэкенд приложения.
 */
export enum FrameAccess {
  MEMBERS = 'members',
  COUNCIL = 'council',
  CHAIRMAN = 'chairman',
}

const FRAME_ACCESS: ReadonlySet<string> = new Set(Object.values(FrameAccess));

/** Рабочий стол приложения в меню стола. */
export interface FrameWorkspace {
  name: string;
  title: string;
  icon: string;
  pages: FramePage[];
  access: FrameAccess;
}

/**
 * Карточка кошелька приложения на странице кошелька пайщика (487-51,
 * `coopenomics.frontend.walletCards`). Остаток кошелька стол берёт у ядра
 * сам: приложение называет кошелёк и подпись, данных пайщика не получает.
 */
export interface FrameWalletCard {
  /** Имя кошелька в цепи (`w.mkt.share`). */
  wallet: string;
  title: string;
  description: string | null;
  /** Значок Material; не задан — `account_balance_wallet`. */
  icon: string;
  /** Карточка видна, только когда на кошельке есть средства. */
  hideWhenEmpty: boolean;
}

export interface FrameDescriptor {
  /**
   * Название приложения (`coopenomics.title`): заголовок группы столов
   * приложения в переключателе. Описатель, собранный до 04.12.2026, его не
   * несёт — тогда заголовком служит название стола.
   */
  appTitle?: string | null;
  /** Таблицы цепи `контракт::таблица`, которые рамка слушает командой `watch` (487-46). */
  chainTables: string[];
  /**
   * Операции ядра, которые рамка выполняет через стол токеном пайщика
   * (команда моста `core`, 487-46): имена корневых полей схемы ядра.
   */
  coreOperations: string[];
  /** Первый рабочий стол приложения: его заголовок — название приложения в столе. */
  workspace: FrameWorkspace;
  /**
   * Все рабочие столы приложения (`workspaces` описателя; один стол —
   * `workspace`). Рамка одна на приложение и переходит между его столами.
   */
  workspaces: FrameWorkspace[];
  /** Вкладки приложения на странице кооперативного участка (487-46). */
  branchTabs: FrameBranchTab[];
  /** Окна приложения поверх стола (487-46). */
  overlays: FrameOverlay[];
  /** Кошельки приложения на странице кошелька пайщика (487-51). */
  walletCards: FrameWalletCard[];
  html: string | null;
  entry: string | null;
}

/** Имя операции ядра — корневое поле схемы. */
const CORE_OPERATION_REGEX = /^[a-zA-Z][a-zA-Z0-9]{0,63}$/;
/** Предел числа операций ядра в перечне пакета. */
const CORE_OPERATIONS_MAX = 200;

/** Перечень операций ядра; не задан — пусто, ошибка формата — отказ. */
function descriptorCoreOperations(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > CORE_OPERATIONS_MAX || value.some((name) => typeof name !== 'string' || !CORE_OPERATION_REGEX.test(name))) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw descriptorError(`coreOperations — список имён операций ядра до ${CORE_OPERATIONS_MAX}`);
  }
  return [...new Set(value as string[])];
}

/** Имя кошелька в цепи: `eosio::name` с точками (`w.mkt.share`). */
const WALLET_NAME_REGEX = /^[a-z1-5.]{1,12}$/;
/** Предел карточек кошельков одного приложения. */
const WALLET_CARDS_MAX = 12;
/** Предел длины подписи карточки кошелька. */
const WALLET_TEXT_MAX = 80;

function walletText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length > 0 && text.length <= WALLET_TEXT_MAX ? text : null;
}

/** Необязательное поле карточки: не задано — значение по умолчанию, иначе проверка. */
function optional<T>(value: unknown, fallback: T, parse: (value: unknown) => T | null): T | null {
  return value === undefined ? fallback : parse(value);
}

/** Одна карточка кошелька; `null` — карточка вне формата. */
function walletCardOf(item: unknown): FrameWalletCard | null {
  const card = (item ?? {}) as Record<string, unknown>;
  const wallet = matching(card.wallet, WALLET_NAME_REGEX);
  const title = walletText(card.title);
  const description = optional<string | null>(card.description, null, walletText);
  const icon = optional(card.icon, 'account_balance_wallet', (value) => matching(value, ICON_REGEX));
  const hideWhenEmpty = optional(card.hideWhenEmpty, false, (value) => (typeof value === 'boolean' ? value : null));
  if (wallet === null || title === null || icon === null || hideWhenEmpty === null) return null;
  // Пояснение задано, но вне формата — карточка отклоняется, а не теряет пояснение.
  if (card.description !== undefined && description === null) return null;
  return { wallet, title, description, icon, hideWhenEmpty };
}

/** Карточки кошельков приложения; не заданы — пусто, ошибка формата — отказ. */
function descriptorWalletCards(value: unknown): FrameWalletCard[] {
  if (value === undefined) return [];
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  const invalid = () => descriptorError(`walletCards — до ${WALLET_CARDS_MAX} карточек { wallet, title, description?, icon?, hideWhenEmpty? }`);
  if (!Array.isArray(value) || value.length > WALLET_CARDS_MAX) throw invalid();
  const cards = value.map(walletCardOf);
  const wallets = new Set(cards.map((card) => card?.wallet));
  if (cards.some((card) => card === null) || wallets.size !== cards.length) throw invalid();
  return cards as FrameWalletCard[];
}

/** Предел таблиц цепи в перечне пакета. */
const CHAIN_TABLES_MAX = 40;

/** Перечень таблиц цепи; не задан — пусто, ошибка формата — отказ. */
function descriptorChainTables(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > CHAIN_TABLES_MAX || value.some((name) => typeof name !== 'string' || !CHAIN_TABLE_REGEX.test(name))) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw descriptorError(`chainTables — список таблиц «контракт::таблица» либо «код ядра::таблица базы» до ${CHAIN_TABLES_MAX}`);
  }
  return [...new Set(value as string[])];
}

/** Входной файл сборки: путь без выхода наверх. */
const ENTRY_REGEX = /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9._@-]+(\/[A-Za-z0-9._@-]+){0,7}$/;

/** Уровень доступа; не задан — все принятые пайщики, неизвестный — отказ. */
function frameAccess(value: unknown): FrameAccess {
  if (value === undefined) return FrameAccess.MEMBERS;
  if (typeof value === 'string' && FRAME_ACCESS.has(value)) return value as FrameAccess;
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  throw descriptorError('уровень доступа workspace.access вне перечня');
}

/** Отказ разбора описателя: текст для журнала стола. */
function descriptorError(message: string): Error {
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  return new Error(`описатель фронта: ${message}`);
}

/** Одна страница приложения; отказ — имя, путь или заголовок вне формата. */
function framePage(item: unknown): FramePage {
  const { name, path, title, icon, hidden, menu, access, branch, requires, badge, guest, gate } = (item ?? {}) as Record<string, unknown>;
  const pageName = matching(name, PAGE_NAME_REGEX);
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (pageName === null) throw descriptorError('имя страницы вне формата');
  const pagePath = matching(path, PAGE_PATH_REGEX);
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (pagePath === null) throw descriptorError(`путь страницы ${pageName} вне формата`);
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (!isTitle(title)) throw descriptorError(`заголовок страницы ${pageName} пуст или длиннее предела`);
  return {
    name: pageName,
    path: pagePath,
    title,
    icon: matching(icon, ICON_REGEX) ?? 'extension',
    hidden: hidden === true,
    menu: matching(menu, PAGE_NAME_REGEX),
    access: access === undefined ? null : frameAccess(access),
    branch: branch === undefined ? null : frameBranchPage(branch, pageName, pagePath),
    requires: requires === undefined ? null : pageGrant(requires, pageName),
    guest: guest === true,
    gate: gate === true,
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    badge: badge === undefined ? null : surfaceQuery(badge, `число страницы ${pageName}`),
    workspace: '',
  };
}

/** Право страницы; не по образцу «Ресурс:действие» — отказ. */
function pageGrant(value: unknown, pageName: string): string {
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (typeof value !== 'string' || !GRANT_REGEX.test(value)) throw descriptorError(`право страницы ${pageName} вне формата`);
  return value;
}

/** Пометка страницы участка; страница участка из реестра обязана нести `:braname` в пути. */
function frameBranchPage(value: unknown, pageName: string, pagePath: string): FrameBranchPage {
  if (typeof value !== 'string' || !FRAME_BRANCH_PAGE.has(value)) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw descriptorError(`пометка участка страницы ${pageName} вне перечня`);
  }
  if (value === FrameBranchPage.ROUTE && !pagePath.split('/').includes(`:${FRAME_BRANCH_PARAM}`)) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw descriptorError(`страница участка ${pageName} без параметра :${FRAME_BRANCH_PARAM} в пути`);
  }
  return value as FrameBranchPage;
}

/** Строка, подходящая под образец; иначе `null`. */
function matching(value: unknown, pattern: RegExp): string | null {
  return typeof value === 'string' && pattern.test(value) ? value : null;
}

/** Заголовок: непустая строка не длиннее предела. */
function isTitle(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= TITLE_MAX;
}

/** Страницы рабочего стола; пусто — приложение одностраничное. */
function descriptorPages(value: unknown): FramePage[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length === 0 || value.length > PAGES_MAX) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw new Error(`описатель фронта: workspace.pages — непустой список до ${PAGES_MAX} страниц`);
  }
  const pages = value.map(framePage);
  const names = new Set(pages.map((page) => page.name));
  if (names.size !== pages.length) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw new Error('описатель фронта: имена страниц повторяются');
  }
  if (pages.every((page) => page.hidden)) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw new Error('описатель фронта: у приложения нет ни одной страницы в меню');
  }
  return pages;
}

/** Описатель из файла фронта; `null` — файл не описатель. */
function descriptorData(code: string): Record<string, unknown> | null {
  const trimmed = code.trimStart();
  if (!trimmed.startsWith('{')) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const data = raw as Record<string, unknown>;
  return data.coopenomicsFrontend === FRAME_FRONTEND_KIND ? data : null;
}

/** Рабочий стол из описателя; отказ — имя или заголовок вне формата. */
function descriptorWorkspace(value: unknown): FrameDescriptor['workspace'] {
  const { name, title, icon } = (value ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string' || !WORKSPACE_NAME_REGEX.test(name)) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw new Error('описатель фронта: workspace.name вне формата');
  }
  if (typeof title !== 'string' || title.length === 0 || title.length > TITLE_MAX) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw new Error('описатель фронта: workspace.title пуст или длиннее предела');
  }
  return {
    name,
    title,
    icon: typeof icon === 'string' && ICON_REGEX.test(icon) ? icon : 'extension',
    pages: descriptorPages((value as Record<string, unknown>).pages).map((page) => ({ ...page, workspace: name })),
    access: frameAccess((value as Record<string, unknown>).access),
  };
}

/**
 * Рабочие столы описателя: список `workspaces` либо один `workspace`. Имена
 * столов и имена страниц всех столов не повторяются: рамка одна на
 * приложение и запрашивает переход по имени страницы.
 */
function descriptorWorkspaces(data: Record<string, unknown>): FrameWorkspace[] {
  if (data.workspaces === undefined) return [descriptorWorkspace(data.workspace)];
  if (!Array.isArray(data.workspaces) || data.workspaces.length === 0 || data.workspaces.length > WORKSPACES_MAX) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw descriptorError(`workspaces — непустой список до ${WORKSPACES_MAX} рабочих столов`);
  }
  const workspaces = data.workspaces.map(descriptorWorkspace);
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (new Set(workspaces.map((ws) => ws.name)).size !== workspaces.length) throw descriptorError('имена рабочих столов повторяются');
  const pages = workspaces.flatMap((ws) => ws.pages.map((page) => page.name));
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (new Set(pages).size !== pages.length) throw descriptorError('имена страниц разных рабочих столов повторяются');
  return workspaces;
}

/** Корневое поле схемы приложения для запроса стола. */
const SURFACE_QUERY_REGEX = /^[a-z][a-zA-Z0-9]{0,63}$/;
/** Предел таблиц ленты одного запроса стола. */
const SURFACE_TABLES_MAX = 12;
/** Предел вкладок участка и окон одного приложения. */
const SURFACES_MAX = 4;

/** Запрос стола к приложению; таблицы ядра сверяются с перечнем пакета позже. */
function surfaceQuery(value: unknown, where: string): FrameSurfaceQuery {
  const { query, tables } = (value ?? {}) as Record<string, unknown>;
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (typeof query !== 'string' || !SURFACE_QUERY_REGEX.test(query)) throw descriptorError(`${where}: запрос вне формата`);
  const list = tables === undefined ? [] : tables;
  const valid =
    Array.isArray(list) &&
    list.length <= SURFACE_TABLES_MAX &&
    list.every((table) => typeof table === 'string' && (LIVE_TABLE_REGEX.test(table) || CHAIN_TABLE_REGEX.test(table)));
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (!valid) throw descriptorError(`${where}: таблицы ленты — список до ${SURFACE_TABLES_MAX} имён`);
  return { query, tables: [...new Set(list as string[])] };
}

/** Список мест приложения вне рамки; не задан — пусто. */
function surfaceList<T>(value: unknown, key: string, parse: (item: Record<string, unknown>) => T & { id: string }): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > SURFACES_MAX) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw descriptorError(`${key} — список до ${SURFACES_MAX} записей`);
  }
  const items = value.map((item) => parse((item ?? {}) as Record<string, unknown>));
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (new Set(items.map((item) => item.id)).size !== items.length) throw descriptorError(`${key}: имена повторяются`);
  return items;
}

/** Имя места вне рамки: тот же образец, что у имени страницы. */
function surfaceId(value: unknown, key: string): string {
  const id = matching(value, PAGE_NAME_REGEX);
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (id === null) throw descriptorError(`${key}: имя вне формата`);
  return id;
}

/** Страница места вне рамки — страница одного из столов приложения. */
function surfacePage(value: unknown, pages: FramePage[], where: string): FramePage {
  const page = pages.find((item) => item.name === value);
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (!page) throw descriptorError(`${where}: страница ${String(value)} не объявлена`);
  return page;
}

function branchTabs(value: unknown, pages: FramePage[]): FrameBranchTab[] {
  return surfaceList(value, 'branchTabs', (item) => {
    const id = surfaceId(item.id, 'branchTabs');
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    const page = surfacePage(item.page, pages, `вкладка участка ${id}`);
    if (!page.path.split('/').includes(`:${FRAME_BRANCH_PARAM}`)) {
      // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
      throw descriptorError(`вкладка участка ${id}: путь страницы ${page.name} без параметра :${FRAME_BRANCH_PARAM}`);
    }
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    if (!isTitle(item.title)) throw descriptorError(`вкладка участка ${id}: заголовок пуст или длиннее предела`);
    return {
      id,
      title: item.title,
      icon: matching(item.icon, ICON_REGEX) ?? 'extension',
      page: page.name,
      // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
      involved: surfaceQuery(item.involved, `вкладка участка ${id}`),
    };
  });
}

function overlays(value: unknown, pages: FramePage[]): FrameOverlay[] {
  return surfaceList(value, 'overlays', (item) => {
    const id = surfaceId(item.id, 'overlays');
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    const page = surfacePage(item.page, pages, `окно ${id}`);
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    return { id, page: page.name, check: surfaceQuery(item.check, `окно ${id}`) };
  });
}

/**
 * Таблицы ядра в запросах стола — только из перечня пакета: стол не сигналит
 * приложению таблицы ядра, которых пакет не объявил.
 */
function requireDeclaredTables(queries: FrameSurfaceQuery[], chainTables: string[]): void {
  const declared = new Set(chainTables);
  const foreign = queries.flatMap((q) => q.tables).filter((table) => CHAIN_TABLE_REGEX.test(table) && !declared.has(table));
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (foreign.length) throw descriptorError(`таблицы ядра вне перечня chainTables: ${foreign.join(', ')}`);
}

/** Название приложения: непустая строка до 80 знаков, иначе нет. */
function descriptorAppTitle(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const title = value.trim();
  return title.length > 0 && title.length <= 80 ? title : null;
}

/**
 * Разобрать файл фронта как описатель. `null` — файл не описатель (прежний
 * сценарий `install.js`). Ошибка — описатель заявлен, но составлен неверно:
 * такой фронт не подключается.
 */
export function parseFrameDescriptor(code: string): FrameDescriptor | null {
  const data = descriptorData(code);
  if (data === null) return null;
  const workspaces = descriptorWorkspaces(data);
  const workspace = workspaces[0];
  const coreOperations = descriptorCoreOperations(data.coreOperations);
  const chainTables = descriptorChainTables(data.chainTables);
  const pages = workspaces.flatMap((ws) => ws.pages);
  const tabs = branchTabs(data.branchTabs, pages);
  const windows = overlays(data.overlays, pages);
  requireDeclaredTables(
    [...pages.flatMap((page) => (page.badge ? [page.badge] : [])), ...tabs.map((tab) => tab.involved), ...windows.map((w) => w.check)],
    chainTables,
  );
  const surfaces = {
    branchTabs: tabs,
    overlays: windows,
    walletCards: descriptorWalletCards(data.walletCards),
    appTitle: descriptorAppTitle(data.appTitle),
  };
  // Сборка по адресу версии: файлы и их хэши сверяет узел, столу нужен входной файл.
  // Описатель режима разработки (`app-kit dev`) перечня файлов не несёт — фронт
  // отдаёт dev-сервер, — поэтому признак сборки — входной файл либо перечень.
  if (data.files !== undefined || data.entry !== undefined) {
    const entry = matching(data.entry, ENTRY_REGEX);
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    if (entry === null) throw descriptorError('входной файл сборки вне формата');
    return { workspace, workspaces, coreOperations, chainTables, ...surfaces, html: null, entry };
  }
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (typeof data.html !== 'string' || data.html.length === 0) throw descriptorError('страница приложения пуста');
  return { workspace, workspaces, coreOperations, chainTables, ...surfaces, html: data.html, entry: null };
}

/**
 * Фронт пакета каталога — только изолированная рамка (решение владельца
 * 29.11.2026). Прежний сценарий `install.js` стол выполнял в своём окне, и
 * код издателя получал всё, что доступно столу, включая ключ пайщика. Такой
 * файл стол не выполняет: пакет не подключается, причина пишется в журнал.
 */
export function requireFrameDescriptor(code: string, packageId: string): FrameDescriptor {
  const descriptor = parseFrameDescriptor(code);
  if (descriptor === null) {
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    throw new Error(`пакет ${packageId}: фронт выпущен сценарием — стол подключает только изолированную рамку (coopenomics.frontend.frame)`);
  }
  return descriptor;
}
