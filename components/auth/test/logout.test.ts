import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const lockWallet = vi.fn()

// keystore-затирание мокаем на уровне модуля wallet — logout обязан вызвать его
// независимо от исхода сетевого запроса.
vi.mock('../src/wallet', () => ({
  lockWallet,
}))

const { logout } = await import('../src/oidc')
const { clearSession, configureTokenStorage, currentTokens, setSession } = await import('../src/oidc/tokens')

describe('logout (Story 1.10)', () => {
  beforeEach(() => {
    lockWallet.mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    configureTokenStorage(null)
    void clearSession()
  })

  it('шлёт POST /coop/logout с refresh/access и затирает keystore', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)

    await logout({ apiUrl: 'https://coop.example/', refreshToken: 'r1', accessToken: 'a1' })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('https://coop.example/coop/logout')
    expect(opts.method).toBe('POST')
    expect(JSON.parse(opts.body)).toEqual({ refresh_token: 'r1', access_token: 'a1' })
    expect(lockWallet).toHaveBeenCalledTimes(1)
  })

  it('затирает keystore ДАЖЕ при недоступности сервера (finally)', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(logout({ apiUrl: 'https://coop.example', refreshToken: 'r1' })).resolves.toBeUndefined()
    expect(lockWallet).toHaveBeenCalledTimes(1)
  })

  it('ждёт удаления персистентной сессии — перезагрузка следом её не поднимет', async () => {
    const map = new Map<string, string>()
    let finishRemove: () => void = () => undefined
    configureTokenStorage({
      get: async k => map.get(k) ?? null,
      set: async (k, v) => void map.set(k, v),
      remove: (k) => {
        return new Promise<void>((resolve) => {
          finishRemove = () => {
            map.delete(k)
            resolve()
          }
        })
      },
    })
    setSession('https://coop.example', { accessToken: 'a1', refreshToken: 'r1' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))

    let settled = false
    const pending = logout({ apiUrl: 'https://coop.example', refreshToken: 'r1' }).then(() => {
      settled = true
    })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(settled).toBe(false)
    expect(currentTokens()).toBeNull()

    finishRemove()
    await pending
    expect(settled).toBe(true)
    expect(map.size).toBe(0)
  })
})
