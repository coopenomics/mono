/**
 * Разбор сбоя опроса состояния узла: чей это сбой — пайщика или наш.
 *
 * Сервер сам сообщает `DISCONNECTED`, когда не отвечает цепь или остановлено
 * чтение. Если же запрос не дошёл вовсе, это ещё не значит, что узел кооператива
 * лежит: у пайщика мог пропасть интернет. Такой сбой нельзя выдавать за
 * «Техническое обслуживание» — человеку нужно сказать, что проверить у себя.
 */

/** Почему рабочий стол не получил состояние узла. */
export type ConnectionFailure =
  /** Запрос не дошёл, и наш сайт тоже недоступен — проверять подключение пайщику. */
  | 'offline'
  /** Сайт отвечает, а бэкенд или узел нет — это наша сторона. */
  | 'server-unavailable';

export type NodeSyncFailureKind = 'aborted' | 'server' | 'network';

export type NodeSyncFailureOutcome = 'ignore' | ConnectionFailure;

export const SITE_PROBE_TIMEOUT_MS = 4000;

/**
 * Прерванный запрос — таймер SDK при возврате вкладки из фона, состояние узла
 * он не характеризует. Ответ сервера (в том числе ошибка GraphQL) доказывает,
 * что связь есть, — значит, сбой на нашей стороне. Всё остальное — сетевой
 * сбой до получения ответа.
 */
export function classifyNodeSyncError(error: unknown): NodeSyncFailureKind {
  if (error && typeof error === 'object') {
    const { name, status, code, abortRequest } = error as {
      name?: unknown;
      status?: unknown;
      code?: unknown;
      abortRequest?: unknown;
    };
    if (name === 'AbortError') return 'aborted';
    // Провайдер токена остановил запрос из-за истёкшей сессии CoopID — узел
    // при этом здоров, и показывать «Техническое обслуживание» поверх входа
    // нельзя. Сетевой сбой обновления токена (network_error) диагностируется
    // как обычный сетевой отказ.
    if (abortRequest === true && code !== 'network_error') return 'aborted';
    if (name === 'GraphQLResponseError' || typeof status === 'number') return 'server';
  }
  return 'network';
}

export interface NodeSyncFailureDeps {
  browserOnline: boolean;
  probeSite: () => Promise<boolean>;
}

export async function diagnoseNodeSyncFailure(
  error: unknown,
  deps: NodeSyncFailureDeps,
): Promise<NodeSyncFailureOutcome> {
  const kind = classifyNodeSyncError(error);
  if (kind === 'aborted') return 'ignore';
  if (kind === 'server') return 'server-unavailable';
  if (!deps.browserOnline) return 'offline';
  return (await deps.probeSite()) ? 'server-unavailable' : 'offline';
}

/**
 * Проверяет, отвечает ли наш сайт (`/version` живёт в SSR-ноде, отдельно от
 * бэкенда). Ответил хоть как-то — связь у пайщика есть, значит, недоступен
 * бэкенд или узел; не ответил — проблема в подключении.
 */
export async function probeSiteReachable(
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<boolean> {
  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) return false;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  // timing: timeout — предел ожидания /version, чтобы не держать пайщика без экрана при зависшем соединении
  const timeoutId = controller ? setTimeout(() => controller.abort(), options.timeoutMs ?? SITE_PROBE_TIMEOUT_MS) : null;

  try {
    await fetchImpl('/version', {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller?.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
