import { Injectable } from '@nestjs/common';
import {
  INTERCOOP_HOOKS_APP_PORT_NAME,
  INTERCOOP_HOOK_COMMIT_TIMEOUT_MS,
  INTERCOOP_HOOK_DEFAULT_TIMEOUT_MS,
  INTERCOOP_HOOK_RESERVE_TIMEOUT_MS,
  IntercoopError,
  IntercoopErrorCode,
  assertNoPersonalData,
  type IIntercoopHooksDispatcher,
  type IntercoopClearingEventHookPayload,
  type IntercoopClearingEventHookResult,
  type IntercoopHookMethod,
  type IntercoopRouteHookPayload,
  type IntercoopRouteHookResult,
  type IntercoopSyncHookPayload,
  type IntercoopSyncHookResult,
} from '@coopenomics/intercoop';
import {
  AppPortCallError,
  AppPortNotConnectedError,
  AppsCatalogHttpService,
} from '../../infrastructure/apps-catalog-http.service';
import { AppRegistriesService } from './app-registries.service';

/**
 * Выбирает жёсткий локальный таймаут вызова `onRoute` по виду шага:
 * - `reserve`: `500 мс` (укладывается в бюджет `700 мс`/переход, NFR2);
 * - `transitCommit` / `commit`: `15 000 мс` (с учётом подписи и автоматических решений ядра);
 * - остальные (`release`, `compensate`, `command`): `5 000 мс`.
 */
export function resolveIntercoopRouteTimeoutMs(payload: IntercoopRouteHookPayload): number {
  switch (payload.kind) {
    case 'reserve':
      return INTERCOOP_HOOK_RESERVE_TIMEOUT_MS;
    case 'transitCommit':
    case 'commit':
      return INTERCOOP_HOOK_COMMIT_TIMEOUT_MS;
    default:
      return INTERCOOP_HOOK_DEFAULT_TIMEOUT_MS;
  }
}

const INTERCOOP_ERROR_CODES: ReadonlySet<string> = new Set(Object.values(IntercoopErrorCode));

function toIntercoopHookError(err: unknown): IntercoopError | null {
  if (err instanceof IntercoopError) return err;
  if (!(err instanceof AppPortCallError) || !err.code || !INTERCOOP_ERROR_CODES.has(err.code)) return null;
  return new IntercoopError(err.code as IntercoopErrorCode, err.message, {
    httpStatus: err.status,
    params: err.params,
    retryable: err.retryable,
  });
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: unknown }).code;
  // enum-literal: стандартные коды таймаута сетевых клиентов axios/Node.js
  if (code === 'ECONNABORTED' || code === 'ETIMEDOUT' || code === 'ABORT_ERR') return true;
  return /timeout|timed out|aborted/i.test(err.message);
}

/**
 * Единый диспетчер входящих хуков контейнерных приложений `intercoop-hooks`
 * (ARCH §Communication Patterns, §Gap Analysis 3, 99D-4).
 *
 * Резолвит `app → packageId` через `AppRegistriesService` и вызывает
 * `AppsCatalogHttpService.callAppPort('intercoop-hooks', method, [payload], packageId, timeoutMs)`
 * через существующий посредник портов оркестратора без модификации его протокола.
 */
@Injectable()
export class IntercoopAppHooksDispatcher implements IIntercoopHooksDispatcher {
  constructor(
    private readonly catalog: AppsCatalogHttpService,
    private readonly registries: AppRegistriesService,
  ) {}

  async dispatchSync(app: string, payload: IntercoopSyncHookPayload): Promise<IntercoopSyncHookResult> {
    return this.invoke<IntercoopSyncHookResult>(app, 'onSync', payload, INTERCOOP_HOOK_DEFAULT_TIMEOUT_MS);
  }

  async dispatchRoute(app: string, payload: IntercoopRouteHookPayload): Promise<IntercoopRouteHookResult> {
    return this.invoke<IntercoopRouteHookResult>(app, 'onRoute', payload, resolveIntercoopRouteTimeoutMs(payload));
  }

  async dispatchClearingEvent(
    app: string,
    payload: IntercoopClearingEventHookPayload,
  ): Promise<IntercoopClearingEventHookResult> {
    return this.invoke<IntercoopClearingEventHookResult>(
      app,
      'onClearingEvent',
      payload,
      INTERCOOP_HOOK_DEFAULT_TIMEOUT_MS,
    );
  }

  private async invoke<T>(app: string, method: IntercoopHookMethod, payload: unknown, timeoutMs: number): Promise<T> {
    assertNoPersonalData(payload, `intercoop-hooks.${method}`);
    const packageId = this.registries.resolveFederationPackage(app);
    if (!packageId) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_APP_NOT_REGISTERED,
        // i18n-ignore: диагностический ответ межузлового протокола intercoop, клиент разбирает code
        `Федеративное приложение "${app}" не зарегистрировано на узле`,
        { retryable: false, params: { app, method } },
      );
    }

    try {
      return await this.catalog.callAppPort<T>(
        INTERCOOP_HOOKS_APP_PORT_NAME,
        method,
        [payload],
        packageId,
        timeoutMs,
      );
    } catch (err) {
      if (err instanceof AppPortNotConnectedError) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_HOOK_UNAVAILABLE,
          // i18n-ignore: диагностический ответ межузлового протокола intercoop, клиент разбирает code
          `Порт ${INTERCOOP_HOOKS_APP_PORT_NAME} приложения "${app}" (${packageId}) не подключён`,
          { retryable: true, params: { app, packageId, method } },
        );
      }
      const typed = toIntercoopHookError(err);
      if (typed) throw typed;
      if (isTimeoutError(err)) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_HOOK_TIMEOUT,
          // i18n-ignore: диагностический ответ межузлового протокола intercoop, клиент разбирает code
          `Превышен таймаут ${timeoutMs} мс вызова ${INTERCOOP_HOOKS_APP_PORT_NAME}.${method} приложения "${app}" (${packageId})`,
          { retryable: true, params: { app, packageId, method, timeoutMs } },
        );
      }
      throw err;
    }
  }
}
