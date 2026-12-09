/**
 * Гостевые страницы приложений каталога без входа
 * (test-registry/platform.guest-pages.yaml, platform.guest.break.2).
 *
 * Председатель назначает гостю стартовой страницей каталог приложения
 * (09.12.2026). Стол гостя получает список установленных фронтов без прав
 * пайщика; токен приложения, документы и транзакции без входа закрыты.
 * Проверка через API: интерфейс мог скрыть кнопку, сервер обязан отказать сам.
 */
import { describe, expect, it } from 'vitest'
import { API_URL, caseName } from '../core'

function url(path: string): string {
  return new URL(`/v1/apps-catalog/${path}`, API_URL).toString()
}

async function request(method: 'GET' | 'POST', path: string): Promise<{ status: number, body: any }> {
  const res = await fetch(url(path), { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined })
  const text = await res.text()
  let body: any = null
  try {
    body = JSON.parse(text)
  }
  catch {
    body = text
  }
  return { status: res.status, body }
}

describe('гостевые страницы приложений без входа', () => {
  it(caseName('platform.guest.break.2', 'список фронтов гостю открыт и без прав пайщика'), async () => {
    const res = await request('GET', 'installed-frontends')
    expect(res.status).toBe(200)
    expect(Array.isArray(res.body?.items)).toBe(true)
    for (const item of res.body.items) expect(item.grants ?? []).toEqual([])
  })

  it(caseName('platform.guest.break.2', 'токен приложения без входа не выдаётся'), async () => {
    const res = await request('POST', 'app-session/voskhod/marketplace')
    expect(res.status).toBe(401)
    expect(JSON.stringify(res.body)).not.toMatch(/token/i)
  })

  it(caseName('platform.guest.break.2', 'операция с аккаунта и документ без входа закрыты'), async () => {
    expect((await request('POST', 'app-transact/voskhod/marketplace')).status).toBe(401)
    expect((await request('GET', 'app-document/0000')).status).toBe(401)
  })
})
