/**
 * Посредник портов приложений (01.12.2026, слово владельца: «ядро → приложение»
 * и «приложение → приложение» работают сразу).
 *
 * Контейнеры приложений друг друга не видят, контроллер ядра в сеть
 * приложений не входит. Вызов порта другого приложения идёт через
 * оркестратор: он проверяет, что вызывающий объявил порт (`uses` манифеста),
 * находит включённого поставщика (`provides`) и передаёт вызов ему с
 * входящим токеном поставщика. Ядро — такой же вызывающий, по секрету узла.
 *
 * Формат тот же, что у портов ядра: тело `{ args }`, ответ `{ result }`,
 * отказ — `{ code, message, params }`. Код расширения переезжает без правок.
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { APP_PORT_NAME_RE } from '../watcher/catalog-delivery-release-metadata.impl';
import { STOPPED_APPS, type StoppedAppsPort } from '../orchestrator/stopped-apps.store';
import { APP_PORTS_STORE, type AppPortsRecord, type AppPortsStorePort } from './app-ports.store';
import { inboundToken } from './app-port-credentials';

/** Кто вызывает порт: ядро узла либо приложение. */
export type AppPortCaller = { kind: 'core' } | { kind: 'app'; packageId: string };

/** Отказ посредника или поставщика — со статусом и кодом, как отказ порта ядра. */
export class AppPortError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly params: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'AppPortError';
  }
}

/** Имя метода порта: латиница и цифры, с буквы. */
const METHOD_RE = /^[a-zA-Z][a-zA-Z0-9]{0,63}$/;

/** Предел ожидания поставщика, мс. */
export const APP_PORT_TIMEOUT_MS = 30_000;

@Injectable()
export class AppPortsBroker {
  private readonly logger = new Logger(AppPortsBroker.name);

  constructor(
    @Inject(APP_PORTS_STORE) private readonly store: AppPortsStorePort,
    @Optional() @Inject(STOPPED_APPS) private readonly stopped?: StoppedAppsPort,
    @Optional() @Inject('APP_PORTS_FETCH') private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** Есть ли включённый поставщик порта. */
  async connected(port: string): Promise<boolean> {
    return (await this.provider(port)) !== null;
  }

  /**
   * Вызвать метод порта у поставщика.
   *
   * `target` — адресный вызов ядра конкретному пакету: служебные порты, которые
   * дают многие приложения (настройки приложения `app-settings`), иначе посредник
   * передал бы первому попавшемуся поставщику.
   *
   * @throws AppPortError — 403 порт не объявлен вызывающим, 503 поставщика нет
   *   или он выключен, 502 поставщик не ответил; отказ поставщика — его статус и код.
   */
  async call(caller: AppPortCaller, port: string, method: string, args: unknown[], target?: string): Promise<unknown> {
    if (!APP_PORT_NAME_RE.test(port) || !METHOD_RE.test(method)) {
      throw new AppPortError(400, 'APP_PORT_BAD_NAME', `недопустимое имя порта или метода: ${port}.${method}`);
    }
    if (caller.kind === 'app') {
      const own = await this.store.get(caller.packageId);
      if (!own?.uses.includes(port)) {
        throw new AppPortError(403, 'APP_PORT_NOT_DECLARED', `приложение ${caller.packageId} не объявило порт ${port} в манифесте (coopenomics.uses)`, { port });
      }
    }
    const provider = target ? await this.targeted(port, target) : await this.provider(port, caller.kind === 'app' ? caller.packageId : undefined);
    if (!provider) {
      throw new AppPortError(503, 'APP_PORT_NOT_CONNECTED', `порт ${port} не подключён: приложение-поставщик не установлено или выключено`, { port });
    }
    return this.forward(provider, caller, port, method, args);
  }

  /** Названный пакет как поставщик: объявил порт и не выключен. */
  private async targeted(port: string, packageId: string): Promise<AppPortsRecord | null> {
    const record = await this.store.get(packageId);
    if (!record?.provides.includes(port)) return null;
    const stopped = new Set((await this.stopped?.list()) ?? []);
    return stopped.has(packageId) ? null : record;
  }

  /** Поставщик порта: первое установленное и не выключенное приложение, кроме самого вызывающего. */
  private async provider(port: string, except?: string): Promise<AppPortsRecord | null> {
    const stopped = new Set((await this.stopped?.list()) ?? []);
    const candidates = (await this.store.providersOf(port)).filter((p) => p.packageId !== except && !stopped.has(p.packageId));
    return candidates[0] ?? null;
  }

  private async forward(provider: AppPortsRecord, caller: AppPortCaller, port: string, method: string, args: unknown[]): Promise<unknown> {
    const secret = process.env.SERVER_SECRET ?? '';
    let res: Response;
    try {
      res = await this.fetchFn(`${provider.baseUrl}/app-ports/${port}/${method}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${inboundToken(secret, provider.packageId)}`,
          'x-app-caller': caller.kind === 'core' ? 'core' : caller.packageId,
        },
        body: JSON.stringify({ args }),
        signal: AbortSignal.timeout(APP_PORT_TIMEOUT_MS),
      });
    } catch (e) {
      this.logger.warn(`поставщик ${provider.packageId} не ответил на ${port}.${method}: ${e instanceof Error ? e.message : String(e)}`);
      throw new AppPortError(502, 'APP_PORT_PROVIDER_UNREACHABLE', `приложение ${provider.packageId} не ответило на ${port}.${method}`, { port });
    }
    const text = await res.text();
    let body: { result?: unknown; code?: unknown; message?: unknown; params?: unknown } | null = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!res.ok) {
      throw new AppPortError(
        res.status,
        typeof body?.code === 'string' ? body.code : 'APP_PORT_FAILED',
        typeof body?.message === 'string' ? body.message : `приложение ${provider.packageId} ответило ${res.status} на ${port}.${method}`,
        body?.params && typeof body.params === 'object' ? (body.params as Record<string, unknown>) : {},
      );
    }
    return body?.result ?? null;
  }
}
