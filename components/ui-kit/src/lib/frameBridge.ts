/**
 * Клиент моста рамки для фронта приложения каталога (487-39).
 *
 * Фронт приложения работает в изолированной рамке стола: сети, токена
 * пайщика и памяти стола у него нет. Со столом он говорит сообщениями, и
 * стол исполняет тринадцать команд:
 *
 *  - `init`       — кто пайщик, кооператив, тема оформления, открытая страница;
 *  - `graphql`    — запрос к бэкенду приложения (токен подставляет стол);
 *  - `sign`       — подпись документа по хэшу (окно подписи рисует стол),
 *                   в том числе встречная подпись;
 *  - `requirePassport` — паспорт пайщика перед действием (диалог стола);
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
 *  - `copy`         — текст в буфер обмена;
 *  - `notify`       — сообщение пайщику об успехе или ошибке: показывает стол
 *                     своими тостами, вид и место одни для всех приложений.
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

type Pending = { resolve: (value: unknown) => void; reject: (reason: Error) => void; timer: ReturnType<typeof setTimeout> | null };
type EventName = 'route' | 'action' | 'changed' | 'theme';

export class FrameBridge {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<EventName, Set<(data: unknown) => void>>();

  constructor(private readonly target: Window = window.parent) {
    window.addEventListener('message', (event) => this.onMessage(event));
  }

  /** Познакомиться со столом. Вызывается первым: до ответа стол рамку не знает. */
  init(): Promise<FrameInit> {
    return this.request('init', {}) as Promise<FrameInit>;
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

  /** Скопировать текст в буфер обмена; стол сообщает пайщику об успехе. */
  async copy(text: string): Promise<void> {
    await this.request('copy', { text });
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

  /** Подписаться на событие стола; возвращает отписку. */
  on(event: 'route', handler: (route: FrameRoute) => void): () => void;
  on(event: 'action', handler: (action: FrameActionPress) => void): () => void;
  on(event: 'changed', handler: (change: { table: string }) => void): () => void;
  on(event: 'theme', handler: (theme: FrameInit['theme']) => void): () => void;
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
    const error = data.error as { message?: string } | undefined;
    if (error) waiting.reject(new Error(error.message ?? 'отказ стола'));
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
}
