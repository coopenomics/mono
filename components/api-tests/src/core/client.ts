/**
 * Клиент GraphQL внешнего слоя. Ходит тем же путём, что рабочий стол: только
 * Bearer-токен, без заголовка `server-secret`. Этот заголовок — межсервисный
 * обход, и с ним часть проверок прав не выполняется вовсе (например,
 * MarketplaceMembershipGuard выходит рано), так что тест с ним проверял бы
 * не то, что видит пайщик.
 */
import { API_URL, GATEWAY_URL } from './env'

export interface GqlError {
  message: string
  code: string | null
  path: readonly (string | number)[] | null
  /** HTTP-статус отказа из `extensions.status`: сервер кладёт его в каждую ошибку. */
  httpStatus?: number | null
}

export interface GqlResponse<T> {
  status: number
  data: T | null
  errors: GqlError[]
}

/** Ответ целиком — для проверок, где ошибка и есть ожидаемый исход. */
export async function gqlRaw<T = any>(token: string | null, query: string, variables?: unknown, extraHeaders: Record<string, string> = {}, url: string = API_URL): Promise<GqlResponse<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...extraHeaders }
  if (token)
    headers.Authorization = `Bearer ${token}`
  const send = () => fetch(url, { method: 'POST', headers, body: JSON.stringify({ query, variables }) })
  let res: Response
  try {
    res = await send()
  }
  catch (e: any) {
    // Простаивавшее соединение сервер закрыл, пока тест был занят синхронной
    // работой (запуск boot-скрипта): запрос ушёл в закрытый сокет и до сервера
    // не дошёл. Повторяем один раз на новом соединении.
    if (e?.cause?.code !== 'UND_ERR_SOCKET')
      throw e
    res = await send()
  }
  const text = await res.text()
  let payload: any
  try {
    payload = JSON.parse(text)
  }
  catch {
    return { status: res.status, data: null, errors: [{ message: `не-JSON ответ: ${text.slice(0, 200)}`, code: 'NON_JSON', path: null }] }
  }
  const errors: GqlError[] = (payload.errors ?? []).map((e: any) => ({
    message: String(e?.message ?? ''),
    code: e?.extensions?.code ?? null,
    path: e?.path ?? null,
    httpStatus: typeof e?.extensions?.status === 'number' ? e.extensions.status : null,
  }))
  return { status: res.status, data: payload.data ?? null, errors }
}

export class ApiError extends Error {
  constructor(readonly errors: GqlError[], readonly status: number) {
    super(`gql: ${errors.map(e => e.code ? `[${e.code}] ${e.message}` : e.message).join('; ')}`)
  }
}

/** Ответ без ошибок — иначе ApiError с кодами и текстами сервера. */
export async function gql<T = any>(token: string | null, query: string, variables?: unknown): Promise<T> {
  const r = await gqlRaw<T>(token, query, variables)
  if (r.errors.length)
    throw new ApiError(r.errors, r.status)
  return r.data as T
}

/** Ответ без ошибок через шлюз узла (GATEWAY_URL) — для операций приложений каталога. */
export async function gqlGateway<T = any>(token: string | null, query: string, variables?: unknown): Promise<T> {
  const r = await gqlRaw<T>(token, query, variables, {}, GATEWAY_URL)
  if (r.errors.length)
    throw new ApiError(r.errors, r.status)
  return r.data as T
}

/** Ошибка вызова, если он упал; null — если прошёл. */
export async function gqlError(token: string | null, query: string, variables?: unknown): Promise<GqlError | null> {
  const r = await gqlRaw(token, query, variables)
  return r.errors[0] ?? null
}

/** Ошибка вызова через шлюз узла (GATEWAY_URL); null — если прошёл. */
export async function gqlGatewayError(token: string | null, query: string, variables?: unknown): Promise<GqlError | null> {
  const r = await gqlRaw(token, query, variables, {}, GATEWAY_URL)
  return r.errors[0] ?? null
}

/** Ответ целиком через шлюз узла (GATEWAY_URL) — для операций приложений каталога. */
export async function gqlGatewayRaw<T = any>(token: string | null, query: string, variables?: unknown, extraHeaders: Record<string, string> = {}): Promise<GqlResponse<T>> {
  return gqlRaw<T>(token, query, variables, extraHeaders, GATEWAY_URL)
}
