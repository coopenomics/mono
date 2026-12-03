/**
 * Разбор описателя изолированного фронта приложения каталога (487-18).
 * Чистые функции без Vue: файл фронта составил издатель, каждое поле
 * проверяется до того, как стол покажет страницу приложения.
 */

/** Значение признака `coopenomicsFrontend` у изолированного фронта. */
export const FRAME_FRONTEND_KIND = 'frame';

/** Имя рабочего стола и его маршрута: латиница, цифры, дефис. */
const WORKSPACE_NAME_REGEX = /^[a-z][a-z0-9-]{1,31}$/;
/** Значок Material Icons: имя из строчных букв и подчёркиваний. */
const ICON_REGEX = /^[a-z0-9_]{1,40}$/;
/** Предел длины заголовка рабочего стола. */
const TITLE_MAX = 60;

/** Имя страницы приложения: латиница, цифры, дефис. */
const PAGE_NAME_REGEX = /^[a-z][a-z0-9-]{0,31}$/;
/** Путь страницы: части из латиницы и параметры `:id`, через «/». */
const PAGE_PATH_REGEX = /^[a-z0-9-]+(\/(:[a-z][a-zA-Z0-9]{0,31}|[a-z0-9-]+)){0,3}$/;
/** Предел числа страниц приложения в меню стола. */
const PAGES_MAX = 12;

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

export interface FrameDescriptor {
  workspace: { name: string; title: string; icon: string; pages: FramePage[]; access: FrameAccess };
  html: string | null;
  entry: string | null;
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
  const { name, path, title, icon, hidden, menu, access, branch } = (item ?? {}) as Record<string, unknown>;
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
  };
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
    throw new Error('описатель фронта: workspace.pages — непустой список до 12 страниц');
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
    pages: descriptorPages((value as Record<string, unknown>).pages),
    access: frameAccess((value as Record<string, unknown>).access),
  };
}

/**
 * Разобрать файл фронта как описатель. `null` — файл не описатель (прежний
 * сценарий `install.js`). Ошибка — описатель заявлен, но составлен неверно:
 * такой фронт не подключается.
 */
export function parseFrameDescriptor(code: string): FrameDescriptor | null {
  const data = descriptorData(code);
  if (data === null) return null;
  const workspace = descriptorWorkspace(data.workspace);
  // Сборка по адресу версии: файлы и их хэши сверяет узел, столу нужен входной файл.
  if (data.files !== undefined) {
    const entry = matching(data.entry, ENTRY_REGEX);
    // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
    if (entry === null) throw descriptorError('входной файл сборки вне формата');
    return { workspace, html: null, entry };
  }
  // i18n-ignore: диагностика загрузчика фронтов, пишется в консоль
  if (typeof data.html !== 'string' || data.html.length === 0) throw descriptorError('страница приложения пуста');
  return { workspace, html: data.html, entry: null };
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
