import type { StorageAdapter } from '../src/wallet'
import { SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthV2Error } from '../src/errors'
import { clearSession, configureTokenStorage, currentTokens, getAccessToken, restoreSession, setSession } from '../src/oidc/tokens'

/** JWT с заданным exp (сек от now); содержимое не важно — getAccessToken читает только exp. */
async function jwtExpIn(seconds: number): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${seconds}s`)
    .sign(new TextEncoder().encode('t'))
}

function okJson(body: unknown) {
  return { ok: true, status: 200, json: async () => body }
}

/** In-memory StorageAdapter для тестов персистентности токенов. */
function memoryStorage(): StorageAdapter & { dump: () => Record<string, string> } {
  const m = new Map<string, string>()
  return {
    get: async k => m.get(k) ?? null,
    set: async (k, v) => void m.set(k, v),
    remove: async k => void m.delete(k),
    dump: () => Object.fromEntries(m),
  }
}

beforeEach(() => clearSession())
afterEach(() => {
  vi.unstubAllGlobals()
  configureTokenStorage(null)
  clearSession()
})

describe('getAccessToken lifecycle (Story 1.7) — токен внутри SDK, авто-refresh', () => {
  it('нет активной сессии → бросает', async () => {
    await expect(getAccessToken()).rejects.toBeInstanceOf(AuthV2Error)
  })

  it('свежий access → возвращается без обращения к сети', async () => {
    const access = await jwtExpIn(3600)
    setSession('https://coop.example', { accessToken: access, refreshToken: 'r' })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    expect(await getAccessToken()).toBe(access)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('истёкший access → refresh через /coop/refresh, новая пара сохраняется', async () => {
    const expired = await jwtExpIn(-10)
    const fresh = await jwtExpIn(3600)
    setSession('https://coop.example/', { accessToken: expired, refreshToken: 'r-old' })
    const fetchMock = vi.fn().mockResolvedValue(okJson({ access_token: fresh, refresh_token: 'r-new' }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await getAccessToken()).toBe(fresh)
    expect(fetchMock.mock.calls[0][0]).toBe('https://coop.example/coop/refresh')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ refresh_token: 'r-old' })
    expect(currentTokens()).toEqual({ accessToken: fresh, refreshToken: 'r-new' })
  })

  it('параллельные вызовы на истёкшем access делают один refresh (не жгут ротированный токен)', async () => {
    const expired = await jwtExpIn(-10)
    const fresh = await jwtExpIn(3600)
    setSession('https://coop.example', { accessToken: expired, refreshToken: 'r-old' })
    let finish: () => void = () => undefined
    const fetchMock = vi.fn(() => new Promise((resolve) => {
      finish = () => resolve(okJson({ access_token: fresh, refresh_token: 'r-new' }))
    }))
    vi.stubGlobal('fetch', fetchMock)

    const first = getAccessToken()
    const second = getAccessToken()
    await Promise.resolve()
    finish()

    expect(await Promise.all([first, second])).toEqual([fresh, fresh])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(currentTokens()).toEqual({ accessToken: fresh, refreshToken: 'r-new' })
  })

  it('refresh не воскрешает сессию, если её успели очистить (logout во время refresh)', async () => {
    const expired = await jwtExpIn(-10)
    const fresh = await jwtExpIn(3600)
    setSession('https://coop.example', { accessToken: expired, refreshToken: 'r-old' })
    let finish: () => void = () => undefined
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
      finish = () => resolve(okJson({ access_token: fresh, refresh_token: 'r-new' }))
    })))

    const pending = getAccessToken()
    await Promise.resolve()
    await clearSession()
    finish()

    await expect(pending).resolves.toBe(fresh)
    expect(currentTokens()).toBeNull()
  })

  it('refresh 401 → SessionBindingExpired (нужен повторный вход)', async () => {
    const expired = await jwtExpIn(-10)
    setSession('https://coop.example', { accessToken: expired, refreshToken: 'r' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({}) }))

    await expect(getAccessToken()).rejects.toMatchObject({ code: 'session_binding_expired' })
  })
})

describe('персистентность токенов (паритет с легаси — переживание reload)', () => {
  it('setSession персистит пару токенов в storage', async () => {
    const storage = memoryStorage()
    const access = await jwtExpIn(3600)
    configureTokenStorage(storage)
    setSession('https://coop.example', { accessToken: access, refreshToken: 'r' })
    expect(JSON.stringify(storage.dump())).toContain(access)
  })

  it('restoreSession поднимает пару после «reload» (RAM пуста, storage цел) — сессия переживает F5', async () => {
    const access = await jwtExpIn(3600)
    // «До reload»: storage с записью, как её оставил setSession в прошлой сессии.
    const storage = memoryStorage()
    await storage.set('coopid.session.tokens', JSON.stringify({ apiBase: 'https://coop.example', tokens: { accessToken: access, refreshToken: 'r' } }))
    // «После reload»: RAM пуста (beforeEach), подключаем storage и восстанавливаем.
    configureTokenStorage(storage)

    expect(await restoreSession()).toBe(true)
    expect(currentTokens()).toEqual({ accessToken: access, refreshToken: 'r' })
    expect(await getAccessToken()).toBe(access) // токен жив без сети
  })

  it('нет персистентной записи → restoreSession=false (нужен вход)', async () => {
    configureTokenStorage(memoryStorage())
    expect(await restoreSession()).toBe(false)
    await expect(getAccessToken()).rejects.toBeInstanceOf(AuthV2Error)
  })

  it('активная RAM-сессия не перетирается restoreSession', async () => {
    const access = await jwtExpIn(3600)
    setSession('https://coop.example', { accessToken: access, refreshToken: 'r' })
    configureTokenStorage(memoryStorage()) // пустой storage
    expect(await restoreSession()).toBe(true) // уже в RAM
    expect(currentTokens()).toEqual({ accessToken: access, refreshToken: 'r' })
  })

  it('refresh обновляет персистентную копию (на диске свежий refresh-токен)', async () => {
    const storage = memoryStorage()
    const expired = await jwtExpIn(-10)
    const fresh = await jwtExpIn(3600)
    configureTokenStorage(storage)
    setSession('https://coop.example', { accessToken: expired, refreshToken: 'r-old' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ access_token: fresh, refresh_token: 'r-new' })))

    expect(await getAccessToken()).toBe(fresh)
    const dump = JSON.stringify(storage.dump())
    expect(dump).toContain('r-new')
    expect(dump).not.toContain('r-old')
  })

  it('clearSession стирает персистентную копию (logout)', async () => {
    const storage = memoryStorage()
    const access = await jwtExpIn(3600)
    configureTokenStorage(storage)
    setSession('https://coop.example', { accessToken: access, refreshToken: 'r' })
    expect(Object.keys(storage.dump())).toHaveLength(1)
    clearSession()
    expect(Object.keys(storage.dump())).toHaveLength(0)
  })

  it('clearSession завершается только после удаления копии — перезагрузка следом её не поднимет', async () => {
    const storage = memoryStorage()
    let finishRemove: () => void = () => undefined
    const slowStorage: StorageAdapter = {
      ...storage,
      remove: k => new Promise<void>((resolve) => {
        finishRemove = () => {
          void storage.remove(k).then(resolve)
        }
      }),
    }
    const access = await jwtExpIn(3600)
    configureTokenStorage(slowStorage)
    setSession('https://coop.example', { accessToken: access, refreshToken: 'r' })

    let cleared = false
    const pending = clearSession().then(() => {
      cleared = true
    })
    await Promise.resolve()
    expect(cleared).toBe(false)

    finishRemove()
    await pending
    expect(Object.keys(storage.dump())).toHaveLength(0)
  })

  it('setSession ждёт завершения записи в storage', async () => {
    const storage = memoryStorage()
    let finishSet: () => void = () => undefined
    const slowStorage: StorageAdapter = {
      ...storage,
      set: (k, v) => new Promise<void>((resolve) => {
        finishSet = () => {
          void storage.set(k, v).then(resolve)
        }
      }),
    }
    const access = await jwtExpIn(3600)
    configureTokenStorage(slowStorage)

    let persisted = false
    const pending = setSession('https://coop.example', { accessToken: access, refreshToken: 'r' }).then(() => {
      persisted = true
    })
    await Promise.resolve()
    expect(persisted).toBe(false)

    finishSet()
    await pending
    expect(persisted).toBe(true)
    expect(JSON.stringify(storage.dump())).toContain(access)
  })

  it('кросс-вкладочный refresh: если соседняя вкладка обновила storage, /coop/refresh не зовётся', async () => {
    const storage = memoryStorage()
    const expired = await jwtExpIn(-10)
    const freshFromSiblingTab = await jwtExpIn(3600)
    configureTokenStorage(storage)
    await setSession('https://coop.example', { accessToken: expired, refreshToken: 'r-old' })

    const lockSpy = vi.fn(async (_name: string, fn: () => Promise<unknown>) => {
      // Пока текущая вкладка ждала замок, соседняя записала свежую пару в storage.
      await storage.set(
        'coopid.session.tokens',
        JSON.stringify({
          apiBase: 'https://coop.example',
          tokens: { accessToken: freshFromSiblingTab, refreshToken: 'r-from-sibling' },
        }),
      )
      return fn()
    })
    vi.stubGlobal('navigator', { locks: { request: lockSpy } })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    expect(await getAccessToken()).toBe(freshFromSiblingTab)
    expect(lockSpy).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(currentTokens()).toEqual({ accessToken: freshFromSiblingTab, refreshToken: 'r-from-sibling' })
  })

  it('страховка без Web Locks: при 401 подхватывает свежий токен, записанный соседней вкладкой', async () => {
    const storage = memoryStorage()
    const expired = await jwtExpIn(-10)
    const freshFromSiblingTab = await jwtExpIn(3600)
    configureTokenStorage(storage)
    await setSession('https://coop.example', { accessToken: expired, refreshToken: 'r-old' })

    vi.stubGlobal('navigator', {})
    const fetchMock = vi.fn(async () => {
      // Имитируем гонку: пока наш запрос летел, соседняя вкладка уже ротировала токен.
      await storage.set(
        'coopid.session.tokens',
        JSON.stringify({
          apiBase: 'https://coop.example',
          tokens: { accessToken: freshFromSiblingTab, refreshToken: 'r-from-sibling' },
        }),
      )
      return { ok: false, status: 401, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)

    expect(await getAccessToken()).toBe(freshFromSiblingTab)
    expect(currentTokens()).toEqual({ accessToken: freshFromSiblingTab, refreshToken: 'r-from-sibling' })
  })
})
