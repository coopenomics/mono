/**
 * Клиент моста рамки для фронта приложения каталога (487-39).
 *
 * Фронт приложения работает в изолированной рамке стола: сети, токена
 * пайщика и памяти стола у него нет. Со столом он говорит сообщениями, и
 * стол исполняет команды:
 *
 *  - `init`       — кто пайщик, кооператив, тема оформления, открытая страница;
 *  - `graphql`    — запрос к бэкенду приложения (токен подставляет стол);
 *  - `sign`       — подпись документа по хэшу (окно подписи рисует стол),
 *                   в том числе встречная подпись;
 *  - `requirePassport` — паспорт пайщика перед действием (диалог стола);
 *  - `managePaymentMethods` — управление реквизитами пайщика в едином окне стола;
 *  - `transact`   — операция с аккаунта пайщика: ядро проверяет действия и
 *                   пишет, с чем пайщик соглашается, стол подписывает его ключом;
 *  - `navigate`   — переход на страницу приложения (стол меняет свой адрес);
 *  - `setActions` — шапка страницы: кнопки действий и заголовок открытого
 *                   объекта;
 *  - `download`   — архив документа на компьютер пайщика: стол собирает его
 *                   из агрегата документа так же, как на своих страницах;
 *  - `watch`      — таблицы приложения для живого обновления экранов;
 *  - `embed`        — клиент внешней службы (Matrix) на месте страницы
 *                     приложения: адрес клиента берёт стол у ядра, приложение
 *                     называет службу и маршрут внутри клиента (487-42);
 *  - `openExternal` — ссылка https в новой вкладке браузера;
 *  - `copy`         — текст в буфер обмена. Буфер браузера в рамке закрыт,
 *                     поэтому клиент подменяет `navigator.clipboard.writeText`
 *                     и `document.execCommand('copy')` командой моста
 *                     (`installFrameClipboard`): кнопки копирования
 *                     приложения и Quasar `copyToClipboard` работают без правок;
 *  - `scan`         — код с камеры: камеру и распознавание открывает стол в
 *                     своём окне по праву рамки `device.camera`, рамка
 *                     получает только код;
 *  - `notify`       — сообщение пайщику об успехе или ошибке: показывает стол
 *                     своими тостами, вид и место одни для всех приложений;
 *  - `backdrop`     — в рамке открыто окно или боковая панель: стол затемняет
 *                     всё вокруг рамки тем же цветом. Клиент сообщает сам
 *                     (`installFrameBackdrop`), приложению ничего писать не надо;
 *  - рамка во весь экран (09.12.2026): клиент сообщает в `init` признак
 *                     `fullFrame`, стол показывает рамку во весь экран,
 *                     обрезанную по месту страницы, и сообщает место событием
 *                     `layout`; клиент держит страницу на этом месте
 *                     (`placeFramePage`). Окно приложения встаёт поверх шапки
 *                     и меню стола без изменения размера рамки;
 *  - `loading`      — в рамке грузится страница: стол показывает свою полосу
 *                     загрузки вдоль верхнего края области приложения, под шапкой
 *                     (`installFramePageLoading`).
 *
 * Стол сообщает рамке события: `route` — открыта другая страница,
 * `action` — нажата кнопка действия в шапке, `changed` — изменилась таблица
 * приложения (бэкенд сообщил ядру портом `liveFeed`), `theme` — пайщик
 * переключил тему стола (рамка применяет её через `applyFrameTheme`).
 *
 * Сторона стола — `widgets/IsolatedAppFrame` в mono; протокол обязан
 * совпадать с ней.
 */

import { Dark } from 'quasar';
import { delegatePageLoading } from './pageLoading';

/** Признак сообщения моста и версия протокола. */
const BRIDGE_MARK = 1;

/** Предел ожидания ответа стола, мс. Подпись ждёт пайщика — у неё предела нет. */
const REPLY_TIMEOUT_MS = 60_000;

/** Открытая страница приложения и параметры её адреса. */
export interface FrameRoute {
  page: string;
  params: Record<string, string>;
  /** Параметры строки запроса адреса стола; стол без их передачи — поле отсутствует. */
  query?: Record<string, string>;
}

/** Ответ `init`. */
export interface FrameInit {
  packageId: string;
  username: string;
  coopname: string;
  theme: { mode: string; tokens: Record<string, string> };
  /** Открытая страница; `null` — приложение одностраничное. */
  route: FrameRoute | null;
  /** Права пайщика на стол пакета (487-46); стол прежней версии их не передаёт. */
  grants?: string[];
  /** Пайщик — председатель. */
  chairman?: boolean;
  /** Пайщик — член совета. */
  council?: boolean;
  /** Символы и точность токенов кооператива (`root_govern_symbol`, `root_govern_precision`…). */
  symbols?: Record<string, string | number>;
  /**
   * Ключ JS API Яндекс Карт кооператива. Стол передаёт его только приложению,
   * объявившему в манифесте право рамки `maps.yandex`; без права поля нет.
   */
  maps?: { yandex_api_key: string };
  /**
   * Реквизиты кооператива для текстов приложения (08.12.2026): название, его
   * родительный падеж и признак системы кооперативных участков. Стол прежней
   * версии поля не передаёт — приложение обязано пережить его отсутствие.
   */
  cooperative?: FrameCooperative;
  /**
   * Место страницы на экране (09.12.2026): стол показывает рамку во весь
   * экран и обрезает её по этому месту. Стол прежней версии поля не передаёт —
   * рамка остаётся размером со страницу.
   */
  layout?: FrameLayout;
}

/** Реквизиты кооператива в ответе `init`. */
export interface FrameCooperative {
  /** Название без формы, например «Восход». */
  name: string;
  /** Краткая форма, например «ПК». */
  short_abbr: string;
  /** Полная форма в родительном падеже, например «потребительского кооператива». */
  full_abbr_genitive: string;
  /** Кооператив перешёл на систему кооперативных участков (3+ участка). */
  is_branched: boolean;
}

/** Вид кнопки действия — из обёрток канона. */
export type FrameActionVariant = 'primary' | 'secondary' | 'danger';

/** Кнопка действия страницы в шапке стола. */
export interface FrameAction {
  id: string;
  label: string;
  icon?: string;
  variant?: FrameActionVariant;
  disabled?: boolean;
  /** Кнопка ждёт ответа: стол показывает загрузку. */
  loading?: boolean;
  /** Счётчик на кнопке (сколько состояний выбрано). */
  badge?: number;
  /** Меню кнопки: нажатие пункта приходит событием `action` с полем `item`. */
  menu?: FrameActionMenuItem[];
}

/** Пункт меню кнопки шапки. `checked` задан — пункт с флажком. */
export interface FrameActionMenuItem {
  id: string;
  label: string;
  icon?: string;
  checked?: boolean;
  /** Черта под пунктом. */
  separator?: boolean;
}

/** Нажатие кнопки шапки: имя кнопки и, у кнопки с меню, имя пункта. */
export interface FrameActionPress {
  id: string;
  item?: string;
}

/** Ответ GraphQL бэкенда приложения. */
interface GraphqlReply<T> {
  data?: T;
  errors?: Array<{ message: string; extensions?: { code?: string } }>;
}

/** Отказ бэкенда приложения: текст и код из ответа GraphQL. */
export class FrameRequestError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'FrameRequestError';
  }
}

/**
 * Код отказа стола «пайщик отказался» (08.12.2026): пайщик закрыл окно подписи
 * или паспорта сам. Сообщать ему об этом нечего — тосты приложения такой отказ
 * пропускают (`isDeclinedByMember`).
 */
export const DECLINED_BY_MEMBER = 'DECLINED_BY_MEMBER';

/** Отказ стола — пайщик сам закрыл окно подписи или паспорта. */
export function isDeclinedByMember(error: unknown): boolean {
  return error instanceof FrameRequestError && error.code === DECLINED_BY_MEMBER;
}

type Pending = { resolve: (value: unknown) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout> | null };
type EventName = 'route' | 'action' | 'changed' | 'theme' | 'backdrop-click' | 'layout';

export interface FrameMenuSubItem {
  key: string;
  label: string;
  page: string;
  params?: Record<string, string>;
  query?: Record<string, string>;
}

export class FrameBridge {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<EventName, Set<(data: unknown) => void>>();

  constructor(private readonly target: Window = window.parent) {
    window.addEventListener('message', (event) => this.onMessage(event));
    // Буфер обмена — только у настоящей рамки стола: мост к другому окну
    // (проверки, вложенные окна) буфер страницы не трогает.
    if (typeof window.parent !== 'undefined' && window.parent !== window && target === window.parent) {
      installFrameClipboard(this);
      installFrameBackdrop(this);
      installFramePageLoading(this);
    }
  }

  /** Познакомиться со столом. Вызывается первым: до ответа стол рамку не знает. */
  async init(): Promise<FrameInit> {
    // Признак `fullFrame`: клиент держит страницу на месте рамки сам.
    const init = (await this.request('init', { fullFrame: true })) as FrameInit;
    if (isFrameLayout(init.layout) && this.target === window.parent) installFullFrame(this, init.layout);
    return init;
  }

  /** Запрос к бэкенду приложения. Ошибка GraphQL — исключение с текстом и кодом отказа. */
  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const reply = (await this.request('graphql', { query, variables })) as GraphqlReply<T>;
    if (reply.errors?.length) {
      const [first] = reply.errors;
      throw new FrameRequestError(first.message, first.extensions?.code ?? null);
    }
    return reply.data as T;
  }

  /**
   * Запрос к ядру (487-46): стол выполняет его токеном пайщика, только
   * операции из перечня `coreOperations` описателя пакета. Права пайщика
   * проверяет ядро. Ошибка GraphQL — исключение с текстом и кодом отказа.
   */
  async core<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const reply = (await this.request('core', { query, variables })) as GraphqlReply<T>;
    if (reply.errors?.length) {
      const [first] = reply.errors;
      throw new FrameRequestError(first.message, first.extensions?.code ?? null);
    }
    return reply.data as T;
  }

  /**
   * Подписать документ по хэшу: стол показывает текст из ядра и спрашивает
   * пайщика. `countersign` — документ с подписями прежних подписантов: стол
   * сверяет его в ядре и добавляет подпись пайщика следующей (встречная
   * подпись, решение владельца 03.12.2026).
   */
  sign(hash: string, countersign?: unknown): Promise<unknown> {
    return this.request('sign', countersign ? { hash, countersign } : { hash }, null);
  }

  /**
   * Паспорт пайщика перед действием, для которого он обязателен (решение владельца
   * 03.12.2026). Паспорт есть — ответ сразу; нет — стол открывает свой диалог
   * ввода. Отказ пайщика — ошибка. Сам паспорт рамке не передаётся.
   */
  async requirePassport(): Promise<void> {
    await this.request('requirePassport', {}, null);
  }

  /**
   * Управление платёжными реквизитами пайщика (СБП и банковские счета) в едином
   * окне стола (решение владельца 21.12.2026). Права изменения реквизитов
   * приложению не передаются — добавление и удаление выполняет только стол
   * ядра. Завершается при закрытии окна: приложение перечитывает список
   * реквизитов через `getPaymentMethods`.
   */
  async managePaymentMethods(): Promise<void> {
    await this.request('managePaymentMethods', {}, null);
  }

  /**
   * Операция с аккаунта пайщика (решение владельца 02.12.2026): действия цепи
   * от имени пайщика с разрешением `active`. Ядро сверяет их с перечнем
   * разрешённых, стол показывает пайщику, с чем он соглашается, и подписывает
   * его ключом. Ожидание без предела: пайщик читает окно. Отказ пайщика или
   * ядра — ошибка с текстом причины.
   */
  async transact(
    actions: Array<{ account: string; name: string; authorization: Array<{ actor: string; permission: string }>; data: Record<string, unknown> }>,
  ): Promise<{ transaction_id: string }> {
    return (await this.request('transact', { actions }, null)) as { transaction_id: string };
  }

  /** Открыть страницу приложения: стол меняет адрес, рамка получает событие `route`. */
  navigate(page: string, params: Record<string, string> = {}, query?: Record<string, string>): Promise<FrameRoute | null> {
    return this.request('navigate', query ? { page, params, query } : { page, params }) as Promise<FrameRoute | null>;
  }

  /**
   * Шапка страницы: кнопки действий и заголовок открытого объекта
   * («Собрание участка „Ромашка“», до 80 знаков, одна строка). Пустой список
   * снимает кнопки; без заголовка шапка показывает название страницы из
   * манифеста. Смена страницы снимает заголовок сама.
   */
  async setActions(actions: FrameAction[], title?: string | null): Promise<void> {
    await this.request('setActions', title ? { actions, title } : { actions });
  }

  /**
   * Подпункты левого меню стола под страницей приложения (например, избранное).
   * Пустой список снимает подпункты.
   */
  async setMenuSubItems(parent: string, items: FrameMenuSubItem[]): Promise<void> {
    await this.request('setMenuSubItems', { parent, items });
  }

  /**
   * Сохранить архив документа на компьютер пайщика (решение владельца
   * 03.12.2026). `document` — агрегат документа, который приложение получило от
   * своего бэкенда: PDF строкой base64 (`rawDocument.binary`) и подписанный
   * документ с подписями. Стол собирает тот же архив, что на своих страницах:
   * PDF и подписи `.coopsig` в zip. Песочница рамки сама файлы не скачивает.
   */
  async download(document: unknown): Promise<void> {
    await this.request('download', { document });
  }

  /**
   * Права пайщика на столы пакета заново (487-46): после подписи оферты права
   * меняются, стол спрашивает их у ядра и обновляет своё меню.
   */
  async grants(): Promise<string[]> {
    const result = (await this.request('grants', {})) as { grants?: unknown } | null;
    return Array.isArray(result?.grants) ? result.grants.filter((grant): grant is string => typeof grant === 'string') : [];
  }

  /**
   * Слушать изменения таблиц приложения: стол передаёт событие `changed`.
   * Пустой список снимает подписку. Видимость сигнала задаёт бэкенд при
   * публикации: пайщик получает только положенные ему сигналы.
   *
   * `chain` — таблицы цепи `контракт::таблица` из перечня `chainTables`
   * описателя пакета (487-46); событие `changed` несёт то же имя.
   */
  async watch(tables: string[], chain?: string[]): Promise<void> {
    await this.request('watch', chain?.length ? { tables, chain } : { tables });
  }

  /**
   * Показать клиент внешней службы на месте страницы приложения. `hash` —
   * маршрут внутри клиента (`/room/!id:server`); `null` вместо службы снимает
   * клиент. Смена страницы приложения снимает клиент сама.
   */
  async embed(service: string | null, hash: string | null = null): Promise<void> {
    await this.request('embed', { service, hash });
  }

  /** Открыть ссылку https в новой вкладке браузера. */
  async openExternal(url: string): Promise<void> {
    await this.request('openExternal', { url });
  }

  /**
   * Скопировать текст в буфер обмена; стол сообщает пайщику об успехе.
   * `silent` — без сообщения стола: о копировании сообщает само приложение.
   */
  async copy(text: string, options: { silent?: boolean } = {}): Promise<void> {
    await this.request('copy', options.silent ? { text, silent: true } : { text });
  }

  /**
   * Код с камеры (04.12.2026): изолированной рамке браузер камеру не даёт,
   * поэтому стол открывает камеру в своём окне поверх рамки и возвращает
   * распознанный код. Команда требует права рамки `device.camera` в манифесте.
   * `formats` — виды кодов `BarcodeDetector` (по умолчанию QR), `hint` —
   * подсказка в окне камеры. Ожидание без предела: пайщик наводит камеру.
   * `null` — пайщик закрыл окно без кода; отказ стола — ошибка с причиной.
   */
  async scan(options: { formats?: string[]; hint?: string } = {}): Promise<string | null> {
    const params: Record<string, unknown> = {};
    if (options.formats?.length) params.formats = options.formats;
    if (options.hint) params.hint = options.hint;
    const result = (await this.request('scan', params, null)) as { code?: unknown } | null;
    return typeof result?.code === 'string' && result.code.length > 0 ? result.code : null;
  }

  /**
   * Сообщить пайщику об успехе или ошибке. Тост показывает стол — тем же
   * видом и в том же месте, что свои сообщения. Только текст, до 300 знаков.
   */
  async notify(kind: 'success' | 'error', message: string): Promise<void> {
    await this.request('notify', { kind, message });
  }

  /**
   * Закрыть окно приложения поверх стола (487-46): страница окна сообщает,
   * что дело сделано. Рамке страницы и вкладки участка команда ничего не делает.
   */
  async close(): Promise<void> {
    await this.request('close', {});
  }

  /**
   * В рамке открыто окно Quasar (диалог, боковая панель) либо закрыто
   * последнее: стол затемняет всё вокруг рамки (04.12.2026). Зовёт сам клиент
   * (`installFrameBackdrop`).
   */
  async backdrop(on: boolean): Promise<void> {
    await this.request('backdrop', { on });
  }

  /**
   * В рамке грузится страница либо загрузка закончилась: стол показывает свою
   * полосу загрузки в области приложения, под шапкой (04.12.2026). Зовёт сам клиент
   * (`installFramePageLoading`).
   */
  async loading(on: boolean): Promise<void> {
    await this.request('loading', { on });
  }

  /** Подписаться на событие стола; возвращает отписку. */
  on(event: 'route', handler: (route: FrameRoute) => void): () => void;
  on(event: 'action', handler: (action: FrameActionPress) => void): () => void;
  on(event: 'changed', handler: (change: { table: string }) => void): () => void;
  on(event: 'theme', handler: (theme: FrameInit['theme']) => void): () => void;
  on(event: 'backdrop-click', handler: () => void): () => void;
  on(event: 'layout', handler: (layout: FrameLayout) => void): () => void;
  on(event: EventName, handler: (data: never) => void): () => void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(handler as (data: unknown) => void);
    this.listeners.set(event, set);
    return () => set.delete(handler as (data: unknown) => void);
  }

  private request(method: string, params: Record<string, unknown>, timeoutMs: number | null = REPLY_TIMEOUT_MS): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs === null
          ? null
          : // timing: timeout — стол не ответил на команду моста
            setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`стол не ответил на команду ${method}`));
            }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      // Параметры — копия обычными данными: реактивный объект Vue (Proxy)
      // postMessage не копирует (DataCloneError), и команда до стола не
      // доходила — так пропадала кнопка «Создать шаблон» (487-42).
      const plain = JSON.parse(JSON.stringify(params)) as Record<string, unknown>;
      // Происхождение стола рамке неизвестно (sandbox без allow-same-origin): адресат — `*`.
      this.target.postMessage({ coopBridge: BRIDGE_MARK, id, method, params: plain }, '*');
    });
  }

  private onMessage(event: MessageEvent): void {
    if (event.source !== this.target) return;
    const data = event.data as Record<string, unknown> | null;
    if (!data || data.coopBridge !== BRIDGE_MARK) return;
    if (typeof data.event === 'string') {
      for (const handler of this.listeners.get(data.event as EventName) ?? []) handler(data.data);
      return;
    }
    const waiting = typeof data.id === 'number' ? this.pending.get(data.id) : undefined;
    if (!waiting) return;
    this.pending.delete(data.id as number);
    if (waiting.timer) clearTimeout(waiting.timer);
    const error = data.error as { message?: string; code?: unknown } | undefined;
    if (error) waiting.reject(new FrameRequestError(error.message ?? 'отказ стола', typeof error.code === 'string' ? error.code : null));
    else waiting.resolve(data.result);
  }
}

/**
 * Тема оформления стола в рамке: признак светлой и тёмной темы на `<html>`
 * и значения токенов `--p-*`. Стол передаёт их в ответе `init`.
 */
export function applyFrameTheme(theme: FrameInit['theme']): void {
  const root = document.documentElement;
  const dark = theme.mode === 'dark';
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
  // Тёмный режим Quasar — как у стола: плагин Dark переключает тёмные
  // варианты компонентов (карточка таблицы, меню, диалоги) и классы body.
  // Одного класса body--dark мало: карточка таблицы оставалась белой, и её
  // фон проступал белой рамкой (487-42). Без Quasar в приложении — классы.
  try {
    Dark.set(dark);
  } catch {
    document.body?.classList.toggle('body--dark', dark);
    document.body?.classList.toggle('body--light', !dark);
  }
  for (const [name, value] of Object.entries(theme.tokens)) {
    if (/^--p-[a-z0-9-]+$/.test(name) && value) root.style.setProperty(name, value);
  }
  // Шапку рисует стол над рамкой, у страницы в рамке своей шапки нет. Полоса
  // табов канона (`.tabbar`) липнет на высоте шапки (`top: var(--p-topbar-h)`)
  // и в рамке вставала ниже верхнего края на 56px: между краем и табами
  // просвечивал прокрученный список (05.12.2026, «Каталог», «Мои заказы»).
  root.style.setProperty('--p-topbar-h', '0px');
}

/** Признак подмены буфера: повторная установка (второй мост, своя копия в приложении) её не множит. */
const FRAME_CLIPBOARD_MARK = '__coopFrameClipboard';

/** Выделенный текст страницы: поле ввода — по выделению в нём, иначе выделение документа. */
function selectedText(doc: Document): string {
  const active = doc.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  if (active && typeof active.value === 'string' && typeof active.selectionStart === 'number') {
    return active.value.slice(active.selectionStart, active.selectionEnd ?? active.value.length);
  }
  return doc.getSelection?.()?.toString() ?? '';
}

/**
 * Буфер обмена рамки через стол. Браузер закрывает буфер изолированной рамке
 * политикой разрешений («The Clipboard API has been blocked because of a
 * permissions policy»), поэтому запись текста идёт командой моста `copy`:
 *  - `navigator.clipboard.writeText` и `write` с текстом — то, что зовут
 *    кнопки копирования и Quasar `copyToClipboard`;
 *  - `document.execCommand('copy')` — запасной путь Quasar и старых библиотек:
 *    копируется выделенный текст.
 * Сообщение о копировании показывает приложение, как на столе, поэтому стол
 * своего тоста не добавляет (`silent`). Чтение буфера рамке не даётся.
 */
export function installFrameClipboard(
  bridge: Pick<FrameBridge, 'copy'>,
  nav: Navigator = navigator,
  doc: Document = document,
): void {
  const current = (nav as unknown as { clipboard?: Record<string, unknown> }).clipboard;
  if (current?.[FRAME_CLIPBOARD_MARK]) return;
  const writeText = (text: string): Promise<void> => bridge.copy(String(text), { silent: true });
  const clipboard = {
    [FRAME_CLIPBOARD_MARK]: true,
    writeText,
    async write(items: ClipboardItem[]): Promise<void> {
      const item = items.find((entry) => entry.types.includes('text/plain'));
      if (!item) throw new DOMException('Рамка копирует только текст', 'NotAllowedError');
      await writeText(await (await item.getType('text/plain')).text());
    },
    readText: (): Promise<string> => Promise.reject(new DOMException('Чтение буфера рамке недоступно', 'NotAllowedError')),
    read: (): Promise<ClipboardItems> => Promise.reject(new DOMException('Чтение буфера рамке недоступно', 'NotAllowedError')),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  };
  Object.defineProperty(nav, 'clipboard', { value: clipboard, configurable: true });
  const execCommand = typeof doc.execCommand === 'function' ? doc.execCommand.bind(doc) : (): boolean => false;
  doc.execCommand = ((command: string, showUI?: boolean, value?: string): boolean => {
    if (String(command).toLowerCase() !== 'copy') return execCommand(command, showUI, value);
    const text = selectedText(doc);
    if (!text) return false;
    // Вызов синхронный, ответ стола поступает позже: вызывающий уже получил
    // «скопировано», поэтому отказ стола здесь только глушится.
    writeText(text).catch(() => undefined);
    return true;
  }) as Document['execCommand'];
}

/**
 * Класс, который Quasar ставит на body только у развёрнутого на весь экран
 * окна (QDialog maximized). Обычное окно его не ставит (08.12.2026).
 */
export const QUASAR_DIALOG_BODY_CLASS = 'q-body--dialog';

/**
 * Затемнение обычного окна Quasar (QDialog, QDrawer поверх страницы). Пока
 * хоть одно окно открыто, его затемнение лежит в документе рамки.
 */
export const QUASAR_DIALOG_BACKDROP_SELECTOR = '.q-dialog__backdrop';

/** В документе рамки открыто окно: обычное (по затемнению) или развёрнутое (по классу body). */
export function frameDialogOpen(doc: Document): boolean {
  // Закрытое окно Quasar ещё 300 мс гасит своё затемнение (класс *-leave-*):
  // оно уже считается закрытым — стол гасит своё затемнение одновременно.
  const backdrops = Array.from(doc.querySelectorAll(QUASAR_DIALOG_BACKDROP_SELECTOR));
  const showing = backdrops.some((el) => !/-leave-/.test(el.className));
  return showing || doc.body.classList.contains(QUASAR_DIALOG_BODY_CLASS);
}

/**
 * Затемнение вокруг рамки (04.12.2026). Окно Quasar в рамке затемняет только
 * рамку: на столе выходила «зебра» — серая страница приложения среди светлых
 * шапки и меню стола. Клиент следит за классом окна на body и сообщает столу
 * командой `backdrop`; стол затемняет всё вокруг рамки тем же цветом
 * (`--p-overlay`) и поднимает рамку над затемнением. Сообщается только смена
 * состояния; отказ стола (старый стол без команды) глушится.
 */
/** Класс корня документа рамки: затемнение Quasar прозрачно, темнеет по ответу стола. */
export const FRAME_DIM_ROOT_CLASS = 'coop-frame-dim-sync';
/** Класс корня документа рамки: стол затемнение показал — рамка темнеет вместе с ним. */
export const FRAME_DIM_ON_CLASS = 'coop-frame-dim-on';

/*
 * Затемнение рамки ведёт стол (08.12.2026, слово владельца): своё затемнение
 * Quasar в рамке прозрачно и темнеет тем же цветом и за то же время, что и
 * затемнение стола, — только после ответа стола. Иначе область приложения
 * темнела раньше остального экрана, а при закрытии светлела раньше.
 */
const FRAME_DIM_STYLE = `
html.${FRAME_DIM_ROOT_CLASS} .q-dialog__backdrop { background: transparent !important; opacity: 1 !important; transition: background-color 0.3s !important; }
html.${FRAME_DIM_ROOT_CLASS}.${FRAME_DIM_ON_CLASS} .q-dialog__backdrop { background: var(--p-overlay) !important; }
`;

/** Место страницы на экране и размер экрана — ответ `init` и событие `layout`. */
export interface FrameLayout {
  top: number;
  left: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

/** Место страницы от стола: все поля — конечные числа. */
export function isFrameLayout(value: unknown): value is FrameLayout {
  if (!value || typeof value !== 'object') return false;
  const box = value as Record<string, unknown>;
  return ['top', 'left', 'width', 'height', 'viewportWidth', 'viewportHeight'].every(
    (key) => typeof box[key] === 'number' && Number.isFinite(box[key]),
  );
}

/** Отметка корня страницы приложения: его располагает рамка во весь экран. */
export const FRAME_PAGE_ATTR = 'data-coop-frame-page';
const FRAME_PLACE_STYLE_ID = 'coop-frame-place';
/** Затемнение диалога Quasar гаснет 300 мс: обрезка рамки возвращается после этого. */
const FRAME_COLLAPSE_MS = 300;
/** Рамка во весь экран включена: окна закрываются с возвратом обрезки после затемнения. */
let fullFrameOn = false;

/** Корень страницы приложения: `#app`, иначе первый узел body, кроме узлов Quasar и сценариев. */
function framePageRoot(doc: Document): Element | null {
  const byId = doc.getElementById('app') ?? doc.getElementById('q-app');
  if (byId) return byId;
  return (
    Array.from(doc.body.children).find(
      (el) => el.tagName !== 'SCRIPT' && !/^q-(portal|notify|loading)/.test(el.id) && !el.classList.contains('q-dialog'),
    ) ?? null
  );
}

/**
 * Страница приложения на месте рамки (09.12.2026). Рамка во весь экран, стол
 * обрезает её по месту страницы. Корень страницы встаёт на это место и сам
 * прокручивается: документ не прокручивается, закреплённые блоки (`sticky`)
 * и бесконечная подгрузка Quasar (класс `scroll-y`) работают от корня. Фон
 * документа прозрачен: под открытым окном видны шапка и меню стола. Высота
 * корня приложения и макета Quasar — высота места страницы, а не экрана
 * (`100vh` в рамке во весь экран — весь экран).
 */
export function placeFramePage(doc: Document, layout: FrameLayout): boolean {
  const root = framePageRoot(doc);
  if (!root || !doc.head) return false;
  root.setAttribute(FRAME_PAGE_ATTR, '');
  root.classList.add('scroll-y');
  // Отступы справа и снизу — от своего окна: рамка бывает уже экрана стола.
  const view = doc.defaultView;
  const right = Math.max(0, (view?.innerWidth || layout.viewportWidth) - layout.left - layout.width);
  const bottom = Math.max(0, (view?.innerHeight || layout.viewportHeight) - layout.top - layout.height);
  let style = doc.getElementById(FRAME_PLACE_STYLE_ID);
  if (!style) {
    style = doc.createElement('style');
    style.id = FRAME_PLACE_STYLE_ID;
    doc.head.appendChild(style);
  }
  style.textContent = `html, html[class], body { background: transparent !important; overflow: hidden !important; scrollbar-gutter: auto !important; }
:root { --coop-frame-top: ${layout.top}px; --coop-frame-left: ${layout.left}px; --coop-frame-right: ${right}px; --coop-frame-bottom: ${bottom}px; --coop-frame-height: ${layout.height}px; }
[${FRAME_PAGE_ATTR}] { position: fixed !important; top: ${layout.top}px; left: ${layout.left}px; width: ${layout.width}px; height: ${layout.height}px; margin: 0 !important; overflow-x: hidden; overflow-y: auto; scrollbar-gutter: auto; background: var(--p-canvas); --p-topbar-h: calc(100vh - ${layout.height}px); }
[${FRAME_PAGE_ATTR}] > *, [${FRAME_PAGE_ATTR}] .q-layout, [${FRAME_PAGE_ATTR}] .q-page { min-height: ${layout.height}px !important; }
[${FRAME_PAGE_ATTR}] .page-shell { height: ${layout.height}px; max-height: ${layout.height}px; }
[${FRAME_PAGE_ATTR}] .page-fill { height: auto; min-height: ${layout.height}px; }
[${FRAME_PAGE_ATTR}] .tabbar { top: 0; }`;
  return true;
}

/** Рамка во весь экран: страница на месте, перестановка по событию `layout`. */
export function installFullFrame(
  bridge: Pick<FrameBridge, 'on'>,
  layout: FrameLayout,
  doc: Document = document,
): void {
  if (!placeFramePage(doc, layout)) return;
  fullFrameOn = true;
  bridge.on('layout', (next) => {
    if (isFrameLayout(next)) placeFramePage(doc, next);
  });
}

/**
 * Элемент прокрутки страницы приложения: корень страницы в рамке во весь
 * экран, иначе документ. Запоминание и возврат прокрутки — через него.
 */
export function frameScrollElement(doc: Document = document): Element | null {
  return doc.querySelector(`[${FRAME_PAGE_ATTR}]`) ?? doc.scrollingElement;
}

export function installFrameBackdrop(
  bridge: Pick<FrameBridge, 'backdrop'> & Partial<Pick<FrameBridge, 'on'>>,
  doc: Document = document,
): () => void {
  if (typeof MutationObserver === 'undefined' || !doc.body) return () => undefined;
  const root = doc.documentElement as HTMLElement | null | undefined;
  if (root?.classList && doc.head && typeof doc.createElement === 'function') {
    const style = doc.createElement('style');
    style.textContent = FRAME_DIM_STYLE;
    doc.head.appendChild(style);
    root.classList.add(FRAME_DIM_ROOT_CLASS);
  }
  const dim = (on: boolean): void => {
    root?.classList?.toggle(FRAME_DIM_ON_CLASS, on);
  };
  let shown = false;
  let collapseTimer: ReturnType<typeof setTimeout> | null = null;
  const release = (): void => {
    bridge.backdrop(false).catch(() => undefined);
  };
  // Рамка темнеет по ответу стола: стол к этому моменту уже начал своё
  // затемнение или снял обрезку рамки во весь экран. Старый стол команды не
  // знает — рамка темнеет сама.
  const follow = (): void => {
    if (shown) dim(true);
  };
  const sync = (): void => {
    const open = frameDialogOpen(doc);
    if (open === shown) return;
    shown = open;
    if (!open) {
      dim(false);
      if (!fullFrameOn) return release();
      // timing: animation — обрезка рамки во весь экран возвращается, когда затемнение окна погасло
      collapseTimer = setTimeout(() => {
        collapseTimer = null;
        release();
      }, FRAME_COLLAPSE_MS);
      return;
    }
    // Новое окно, пока затемнение прежнего гаснет: обрезка ещё снята.
    if (collapseTimer) {
      clearTimeout(collapseTimer);
      collapseTimer = null;
      dim(true);
      return;
    }
    bridge.backdrop(true).then(follow, follow);
  };
  const observer = new MutationObserver(sync);
  // Окно Quasar приходит в body отдельным узлом (портал), класс body меняет
  // только развёрнутое окно: следим за деревом и за классом.
  observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  // Нажатие на затемнение стола закрывает верхнее окно приложения, как нажатие
  // на затемнение внутри рамки.
  const off = bridge.on?.('backdrop-click', () => {
    const backdrops = Array.from(doc.querySelectorAll(QUASAR_DIALOG_BACKDROP_SELECTOR)).filter((el) => !/-leave-/.test(el.className));
    (backdrops[backdrops.length - 1] as HTMLElement | undefined)?.click?.();
  });
  sync();
  return () => {
    observer.disconnect();
    off?.();
    if (collapseTimer) clearTimeout(collapseTimer);
  };
}

/** Следующий кадр отрисовки; без requestAnimationFrame (проверки) — следующий такт. */
function nextPaint(run: () => void): void {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => run());
  // timing: ui — окружение без отрисовки: следующий такт вместо кадра
  else setTimeout(run, 0);
}

/**
 * Полоса загрузки страницы в области приложения, под шапкой стола (04.12.2026). При
 * переходе стол сообщает рамке страницу, а код страницы приложение грузит
 * само: рамка стояла пустой около секунды, полоса рамки шла под шапкой стола,
 * полоса стола не включалась. Клиент сообщает столу «идёт загрузка» командой
 * `loading`:
 *  - с события `route` до второго кадра после него — за это время приложение
 *    отрисовывает новую страницу либо начинает грузить её код (`lazyPage`);
 *  - пока грузится код страницы (`pageLoading` рамки передан столу).
 * Конец загрузки сообщается через кадр, когда страница уже отрисована.
 * Сообщается только смена состояния; отказ стола (старый стол) глушится.
 */
export function installFramePageLoading(bridge: Pick<FrameBridge, 'loading' | 'on'>): void {
  let routeBusy = false;
  let codeBusy = false;
  let shown = false;
  let route = 0;
  const send = (on: boolean): void => {
    if (on === shown) return;
    shown = on;
    bridge.loading(on).catch(() => undefined);
  };
  const sync = (): void => {
    if (routeBusy || codeBusy) send(true);
    // Конец — через кадр: новая страница успевает отрисоваться.
    else nextPaint(() => (routeBusy || codeBusy ? undefined : send(false)));
  };
  delegatePageLoading((busy) => {
    codeBusy = busy;
    sync();
  });
  bridge.on('route', () => {
    const current = ++route;
    routeBusy = true;
    sync();
    nextPaint(() =>
      nextPaint(() => {
        if (current !== route) return;
        routeBusy = false;
        sync();
      }),
    );
  });
}
