import type { StorageAdapter } from '../wallet/storage-adapter'
import { lt } from '@coopenomics/i18n'
/**
 * Lifecycle платформенных токенов сессии CoopID (Эпик 7). Источник истины токена —
 * этот модуль `@coopenomics/auth`; `@coopenomics/sdk` копирует access в свои
 * GraphQL-заголовки (D1: bearer не покидает слой SDK, приложение его не трогает).
 *
 * Хранение — in-memory (как keystore ключа): по умолчанию живёт только в RAM
 * вкладки. Персистентность между перезагрузками подключается приложением через
 * `StorageAdapter` (frontend — IndexedDB), чтобы крипто-/токен-логика не зависела
 * от среды и тестировалась без браузера.
 */
import { decodeJwt } from 'jose'
import { AuthV2Error, AuthV2ErrorCode } from '../errors'

export interface SessionTokens {
  accessToken: string
  refreshToken: string
}

/** Запас до фактического exp, при котором access считаем «пора обновлять». */
const REFRESH_SKEW_SEC = 30

let tokens: SessionTokens | null = null
let apiBase: string | null = null

/**
 * Опциональная персистентность токенов между перезагрузками (паритет с легаси,
 * у которого токены лежат в IndexedDB). По умолчанию контур RAM-only; приложение
 * подключает `StorageAdapter` (frontend — IndexedDB) через `configureTokenStorage`.
 * Без этого CoopID-сессия не переживала бы F5 (ключ поднимается из PIN-кэша, а
 * токен терялся бы), т.е. была бы СЛАБЕЕ легаси.
 */
const TOKEN_STORAGE_KEY = 'coopid.session.tokens'
let storage: StorageAdapter | null = null

interface PersistedSession {
  apiBase: string
  tokens: SessionTokens
}

/** Подключает (или снимает — `null`) персистентность токенов сессии. */
export function configureTokenStorage(adapter: StorageAdapter | null): void {
  storage = adapter
}

const REFRESH_LOCK_NAME = 'coopid:token-refresh'

interface NavigatorLocksLike {
  request: <T>(name: string, callback: () => Promise<T>) => Promise<T>
}

/** Читает и валидирует сохранённую пару токенов из storage. */
async function readPersistedSession(): Promise<PersistedSession | null> {
  if (!storage)
    return null
  const raw = await storage.get(TOKEN_STORAGE_KEY).catch(() => null)
  if (!raw)
    return null
  try {
    const parsed = JSON.parse(raw) as PersistedSession
    if (!parsed?.apiBase || !parsed?.tokens?.accessToken || !parsed?.tokens?.refreshToken)
      return null
    return parsed
  }
  catch {
    return null
  }
}

/**
 * Сериализует ротацию refresh-токена между вкладками одного origin через Web Locks API.
 * В средах без `navigator.locks` (Node, старые WebView) выполняется напрямую — там
 * страхует повторное чтение storage при 401.
 */
async function withCrossTabRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const nav = typeof navigator !== 'undefined' ? (navigator as { locks?: NavigatorLocksLike }) : undefined
  if (nav?.locks && typeof nav.locks.request === 'function')
    return nav.locks.request(REFRESH_LOCK_NAME, fn)
  return fn()
}

/**
 * Кладёт токены текущей сессии (вызывается из handshake/login/refresh). `apiUrl` — база controller'а для refresh.
 *
 * Поля в памяти обновляются синхронно, возвращаемый промис завершается после
 * записи в персистентное хранилище. Точки входа и refresh обязаны его ждать,
 * чтобы перезагрузка или соседняя вкладка не увидели старую пару токенов.
 */
export function setSession(apiUrl: string, next: SessionTokens): Promise<void> {
  apiBase = apiUrl.replace(/\/$/, '')
  tokens = next
  if (!storage)
    return Promise.resolve()
  // best-effort персист: сбой записи не должен ронять вход (токены уже в RAM).
  return storage.set(TOKEN_STORAGE_KEY, JSON.stringify({ apiBase, tokens: next } satisfies PersistedSession)).catch(() => undefined)
}

/**
 * Восстанавливает токены сессии из персистентного хранилища на старте приложения
 * (после reload). `true` — сессия поднята в RAM. Уже активная RAM-сессия не
 * перетирается. Без подключённого storage или записи — `false`.
 */
export async function restoreSession(): Promise<boolean> {
  if (tokens && apiBase)
    return true
  const parsed = await readPersistedSession()
  if (!parsed)
    return false
  apiBase = parsed.apiBase
  tokens = parsed.tokens
  return true
}

/**
 * Затирает токены сессии (logout). Идемпотентно. Стирает и персистентную копию.
 *
 * Промис завершается, когда копия стёрта. Ждать его обязан тот, кто следом
 * перезагружает страницу: иначе запись переживёт перезагрузку и сессия, которую
 * сервер уже не признаёт, поднимется снова — по кругу.
 */
export function clearSession(): Promise<void> {
  tokens = null
  apiBase = null
  if (!storage)
    return Promise.resolve()
  return storage.remove(TOKEN_STORAGE_KEY).catch(() => undefined)
}

/** Снимок текущих токенов (или null, если сессии нет). */
export function currentTokens(): SessionTokens | null {
  return tokens ? { ...tokens } : null
}

/** Истёк ли (или вот-вот истечёт) access-токен. Невалидный/без exp → считаем истёкшим. */
function accessExpired(token: string): boolean {
  try {
    const { exp } = decodeJwt(token)
    if (typeof exp !== 'number')
      return true
    return exp - REFRESH_SKEW_SEC <= Math.floor(Date.now() / 1000)
  }
  catch {
    return true
  }
}

/**
 * Обновляет пару токенов через REST `/coop/refresh` (то же зеркало платформенной
 * токен-машинерии, что и legacy GraphQL-refresh). 401 → сессия истекла/отозвана.
 */
export async function refreshSession(base: string, refreshToken: string): Promise<SessionTokens> {
  let res: Response
  try {
    res = await fetch(`${base}/coop/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
    })
  }
  catch (e) {
    throw new AuthV2Error(AuthV2ErrorCode.NetworkError, lt('authClient.tokens.refreshNetworkError', { error: e instanceof Error ? e.message : String(e) }))
  }
  if (res.status === 401 || res.status === 403)
    throw new AuthV2Error(AuthV2ErrorCode.SessionBindingExpired, lt('authClient.tokens.sessionExpired'))
  if (!res.ok)
    throw new AuthV2Error(AuthV2ErrorCode.NetworkError, lt('authClient.tokens.refreshFailed', { status: res.status }))

  const body = (await res.json()) as { access_token: string, refresh_token: string }
  return { accessToken: body.access_token, refreshToken: body.refresh_token }
}

let refreshInFlight: Promise<SessionTokens> | null = null

/**
 * Текущий access_token с авто-обновлением через refresh (Story 1.7). Бросает, если
 * активной сессии нет (нужно войти). Обновлённую пару кладёт обратно в сессию.
 */
export async function getAccessToken(): Promise<string> {
  if (!tokens || !apiBase)
    throw new AuthV2Error(AuthV2ErrorCode.WalletLocked, lt('authClient.tokens.noActiveSession'))
  if (!accessExpired(tokens.accessToken))
    return tokens.accessToken

  // Параллельные запросы при истёкшем access не должны дёргать /coop/refresh
  // каждый со своим токеном: сервер ротирует refresh-токен (старый сгорает), и
  // второй вызов со старым токеном получил бы 401. Делим один in-flight промис
  // внутри вкладки и сериализуем ротацию между вкладками через Web Locks API +
  // перечитывание актуальной пары из storage.
  if (!refreshInFlight) {
    refreshInFlight = withCrossTabRefreshLock(async () => {
      if (!tokens || !apiBase)
        throw new AuthV2Error(AuthV2ErrorCode.WalletLocked, lt('authClient.tokens.noActiveSession'))
      if (!accessExpired(tokens.accessToken))
        return tokens

      const base = apiBase
      let refreshToken = tokens.refreshToken

      const persisted = await readPersistedSession()
      if (persisted && persisted.apiBase === base) {
        if (!accessExpired(persisted.tokens.accessToken)) {
          if (tokens && apiBase === base)
            tokens = persisted.tokens
          return persisted.tokens
        }
        if (persisted.tokens.refreshToken !== refreshToken) {
          refreshToken = persisted.tokens.refreshToken
          if (tokens && apiBase === base)
            tokens = persisted.tokens
        }
      }

      let refreshed: SessionTokens
      try {
        refreshed = await refreshSession(base, refreshToken)
      }
      catch (err) {
        if (err instanceof AuthV2Error && err.code === AuthV2ErrorCode.SessionBindingExpired) {
          // Страховка для окружений без Web Locks: если соседняя вкладка успела
          // ротировать refresh и записать свежую пару в storage — подхватываем её.
          const latest = await readPersistedSession()
          if (
            latest
            && latest.apiBase === base
            && latest.tokens.refreshToken !== refreshToken
            && !accessExpired(latest.tokens.accessToken)
          ) {
            if (tokens && apiBase === base)
              tokens = latest.tokens
            return latest.tokens
          }
        }
        throw err
      }

      // setSession обновляет RAM и ждёт запись персистентной копии ДО освобождения
      // кросс-вкладочного замка — следующая вкладка сразу прочтёт свежую пару.
      // Если пока шёл refresh сессию успели очистить (logout), не воскрешаем её.
      if (tokens?.refreshToken === refreshToken && apiBase === base)
        await setSession(base, refreshed)
      return refreshed
    }).finally(() => {
      refreshInFlight = null
    })
  }
  const refreshed = await refreshInFlight
  return refreshed.accessToken
}
