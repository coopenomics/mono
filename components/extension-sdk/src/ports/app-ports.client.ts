/**
 * Клиент портов приложений (01.12.2026): приложение вызывает порт другого
 * приложения через посредника оркестратора (`POST /v1/app-ports/:port/:method`
 * на входе core-ports). Формат — как у портов ядра: тело `{ args }`, ответ
 * `{ result }`, отказ `{ code, message, params }`.
 *
 * Порт должен стоять в манифесте приложения (`coopenomics.uses`), иначе
 * посредник отказывает с кодом `APP_PORT_NOT_DECLARED`. Поставщика нет или
 * он выключен — `APP_PORT_NOT_CONNECTED`: приложение работает без этой связи.
 *
 * ```ts
 * const client = new AppPortsClient({ baseUrl: cfg.appPortsUrl, token: cfg.appPortsToken, packageId: cfg.packageId });
 * const rooms = appPort<IMatrixRoomMessagingPort>(client, 'matrix-room-messaging', ['send', 'ensureRoom']);
 * await rooms.send(roomId, text);
 * ```
 */

/** Отказ порта приложения: статус и код посредника либо поставщика. */
export class AppPortError extends Error {
  constructor(
    /** HTTP-статус; 0 — посредник не ответил. */
    readonly status: number,
    /** Код отказа (`APP_PORT_NOT_CONNECTED`, `APP_PORT_NOT_DECLARED`, код поставщика). */
    readonly code: string,
    message: string,
    readonly params: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'AppPortError';
  }

  /** Поставщика порта на узле нет или он выключен — связь недоступна, это не сбой. */
  get notConnected(): boolean {
    return this.code === 'APP_PORT_NOT_CONNECTED';
  }
}

export interface AppPortsClientOptions {
  /** Вход посредника (`APP_PORTS_URL`), например `http://core-ports:8090`. */
  baseUrl: string;
  /** Исходящий токен приложения (`APP_PORTS_TOKEN`). */
  token: string;
  /** Имя пакета приложения (`APP_PACKAGE_ID`). */
  packageId: string;
  /** Предел ожидания вызова, мс; по умолчанию 30 с. */
  timeoutMs?: number;
  /** Подмена fetch в тестах. */
  fetchFn?: typeof fetch;
}

export class AppPortsClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly options: AppPortsClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  /**
   * Вызвать метод порта другого приложения. Повторов нет: метод может менять
   * состояние поставщика, а повтор хуже отказа.
   *
   * @throws AppPortError
   */
  async call<T = unknown>(port: string, method: string, args: unknown[]): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}/v1/app-ports/${port}/${method}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.options.token}`,
          'x-app-package': this.options.packageId,
        },
        body: JSON.stringify({ args }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new AppPortError(0, 'APP_PORTS_UNREACHABLE', `посредник портов не ответил на ${port}.${method}: ${e instanceof Error ? e.message : String(e)}`);
    }
    const text = await res.text();
    let body: any = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      throw new AppPortError(
        res.status,
        typeof body?.code === 'string' ? body.code : 'APP_PORT_FAILED',
        typeof body?.message === 'string' ? body.message : `посредник ответил ${res.status} на ${port}.${method}`,
        body?.params && typeof body.params === 'object' ? body.params : {},
      );
    }
    return (body?.result ?? null) as T;
  }
}

/**
 * Объект порта другого приложения: каждый метод из списка — вызов через
 * посредника. Список методов явный: Nest и `JSON.stringify` спрашивают у
 * объекта служебные свойства (`then`, `toJSON`), и сетевой вызов на них
 * ронял бы приложение.
 */
export function appPort<T extends object>(client: AppPortsClient, port: string, methods: readonly string[]): T {
  const target: Record<string, (...args: unknown[]) => unknown> = {};
  for (const method of methods) {
    target[method] = (...args: unknown[]) => client.call(port, method, args);
  }
  return Object.freeze(target) as T;
}
