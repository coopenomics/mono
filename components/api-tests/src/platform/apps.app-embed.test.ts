/**
 * Адрес клиента внешней службы для команды моста embed
 * (test-registry/apps.isolated-frontend.yaml, apps.frame.break.29).
 *
 * Клиент службы (Matrix) стол показывает на месте страницы приложения, адрес
 * называет ядро по настройке узла. Ядро отдаёт адрес только пакету с выданным
 * портом integration.<служба> и только для службы с клиентом. Здесь проверены
 * отказы: на стенде CI приложения с таким портом нет, выдачу адреса проверяет
 * юнит-тест ядра.
 */
import { describe, expect, it } from 'vitest'
import { API_URL, CHAIRMAN, caseName, tokenOf } from '../core'

const CODE = 'APPS_CATALOG_PROXY_APP_EMBED_UNAVAILABLE'

function embedUrl(path: string): string {
  return new URL(`/v1/apps-catalog/app-embed/${path}`, API_URL).toString()
}

async function embed(path: string, token: string | null): Promise<{ status: number, body: any }> {
  const res = await fetch(embedUrl(path), { headers: token ? { Authorization: `Bearer ${token}` } : {} })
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

describe('адрес клиента службы для страницы приложения', () => {
  it(caseName('apps.frame.break.29', 'без входа адрес клиента не выдаётся'), async () => {
    const res = await embed('voskhod/chatcoop/matrix', null)
    expect(res.status).toBe(401)
    expect(JSON.stringify(res.body)).not.toContain('http')
  })

  it(caseName('apps.frame.break.29', 'пакет не установлен — отказ с кодом, адреса в ответе нет'), async () => {
    const res = await embed('voskhod/no-such-app/matrix', await tokenOf(CHAIRMAN))
    expect(res.status).toBe(404)
    expect(res.body).toMatchObject({ code: CODE, params: { service: 'matrix' } })
    expect(res.body.url).toBeUndefined()
  })

  it(caseName('apps.frame.break.29', 'служба без клиента — отказ с тем же кодом'), async () => {
    const res = await embed('voskhod/no-such-app/openai', await tokenOf(CHAIRMAN))
    expect(res.status).toBe(404)
    expect(res.body).toMatchObject({ code: CODE, params: { service: 'openai' } })
  })

  it(caseName('apps.frame.break.29', 'имя службы вне формата — адрес не найден'), async () => {
    const res = await embed('voskhod/no-such-app/mat%2Frix', await tokenOf(CHAIRMAN))
    expect(res.status).toBe(404)
    expect(res.body?.url).toBeUndefined()
  })
})
