/**
 * Операция приложения каталога из фаз засева — строкой GraphQL через шлюз узла.
 *
 * «Стол заказов» с 03.12.2026 (487-46) — приложение каталога @voskhod/marketplace:
 * его операций нет ни в схеме ядра, ни в клиенте SDK. Шлюз узла сводит схему
 * ядра и подграфы приложений; фазы засева получают его адрес в
 * CONTROLLER_GRAPHQL_URL (стенд Blackbox — GATEWAY_URL). Токен — тот же, что
 * у клиента SDK после входа (`loginChairman`, `client.login`).
 */
export async function appGraphql<T = Record<string, any>>(
  token: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const url = process.env.CONTROLLER_GRAPHQL_URL || 'http://127.0.0.1:2998/v1/graphql'
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify({ query, variables }),
  })
  const body = await response.json() as { data?: T, errors?: Array<{ message: string }> }
  if (body.errors?.length)
    throw new Error(body.errors.map(e => e.message).join('; '))
  if (!body.data)
    throw new Error(`шлюз ответил без данных (HTTP ${response.status})`)
  return body.data
}
