/**
 * Помощники тестов на связке двух кооперативов (487-34, 487-37): узел
 * подключённого кооператива partner1 и оператор voskhod. Общие для полного
 * пути приложения (catalog-apps-two-coop) и прав ядра (catalog-app-rights-two-coop).
 *
 * Переменные: SLAVE_API_URL (GraphQL узла partner1), SLAVE_ORCHESTRATOR_URL,
 * PARTNER1_EMAIL, SERVER_SECRET.
 */
import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import ecc from 'eosjs-ecc'
import { CHAIN_URL } from '../marketplace/chainHelpers'
import { subscriptionsOf } from './stand'

/**
 * Узел, на который устанавливаются приложения: partner1 сценария two-coop либо
 * ведущий voskhod основного стенда (scripts/blackbox/stack.sh apps-install,
 * APPS_NODE_COOPNAME=voskhod).
 */
export const COOP = process.env.APPS_NODE_COOPNAME || 'partner1'
export const OPERATOR = 'voskhod'
export const SLAVE_API_URL = process.env.SLAVE_API_URL || 'http://127.0.0.1:3998/v1/graphql'
export const SLAVE_ORCHESTRATOR_URL = process.env.SLAVE_ORCHESTRATOR_URL || 'http://127.0.0.1:4000'
export const PARTNER1_EMAIL = process.env.PARTNER1_EMAIL || `chairman.${COOP}@example.com`

export const CATALOG_FIELDS = 'packageId title rubPerMonth trialDays installed enabled rightsPending subscription { status isTrial trialEndsAt startedAt expiresAt nextPaymentDue amountPerPeriod }'

/** Служебные маршруты оркестратора принимают только секрет узла (487-37). */
const internalHeaders = () => ({ 'server-secret': process.env.SERVER_SECRET || 'SECRET' })

/** GraphQL узла partner1 от лица его председателя. */
export async function gqlOnSlave<T = any>(token: string | null, query: string, variables?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token)
    headers.Authorization = `Bearer ${token}`
  const send = () => fetch(SLAVE_API_URL, { method: 'POST', headers, body: JSON.stringify({ query, variables }) })
  let res: Response
  try {
    res = await send()
  }
  catch (e) {
    // После паузы теста `fetch` берёт из пула соединение, которое узел уже
    // закрыл (keep-alive), и первый запрос получает «fetch failed». Сетевой
    // отказ повторяется один раз; ответ узла с ошибкой не повторяется.
    if (!(e instanceof TypeError))
      throw e
    res = await send()
  }
  const text = await res.text()
  let payload: any
  try {
    payload = JSON.parse(text)
  }
  catch {
    throw new Error(`gql узла partner1 не-JSON (status=${res.status}): ${text.slice(0, 200)}`)
  }
  if (payload.errors)
    throw new Error(`gql узла partner1: ${payload.errors[0]?.message ?? JSON.stringify(payload.errors).slice(0, 300)}`)
  return payload.data as T
}

/** Вход председателя на узле partner1 — подпись head_block_time, как в SDK. */
export async function loginOnSlave(wif: string): Promise<string> {
  return (await loginOnSlaveWithAccount(wif)).token
}

/** Вход председателя partner1 на узле: токен и его запись пайщика в базе узла (роль, статус). */
export async function loginOnSlaveWithAccount(wif: string): Promise<{
  token: string
  account: { username: string, provider_account: { role: string, status: string } | null }
}> {
  const info: any = await (await fetch(`${CHAIN_URL}/v1/chain/get_info`)).json()
  const now = info.head_block_time
  const signature = ecc.signHash(ecc.sha256(Buffer.from(now, 'utf8'), 'hex'), wif)
  const d: any = await gqlOnSlave(
    null,
    'mutation($d:LoginInput!){ login(data:$d){ tokens{ access{ token } } account{ username provider_account{ role status } } } }',
    { d: { email: PARTNER1_EMAIL, now, signature } },
  )
  return { token: d.login.tokens.access.token, account: d.login.account }
}

/** Строка витрины узла partner1 по пакету. */
export async function catalogRow(token: string, packageId: string): Promise<any | null> {
  const res: any = await gqlOnSlave(token, `{ appsCatalogRemotePackages(page:1, pageSize:50) { ${CATALOG_FIELDS} } }`)
  return res.appsCatalogRemotePackages.find((a: any) => a.packageId === packageId) ?? null
}

/** Фронт-части, которые оркестратор узла partner1 реально поставил. */
export async function installedOnSlave(): Promise<string[]> {
  const res = await fetch(`${SLAVE_ORCHESTRATOR_URL}/v1/internal/extensions/frontend`, { headers: internalHeaders() })
  if (!res.ok)
    throw new Error(`оркестратор partner1 → ${res.status}`)
  const body = (await res.json()) as { items: Array<{ packageId: string }> }
  return body.items.map(i => i.packageId)
}

/** Версия фронта пакета, которую оркестратор узла partner1 поставил; `null` — фронта нет. */
export async function frontendVersionOnSlave(packageId: string): Promise<string | null> {
  const res = await fetch(`${SLAVE_ORCHESTRATOR_URL}/v1/internal/extensions/frontend`, { headers: internalHeaders() })
  if (!res.ok)
    throw new Error(`оркестратор partner1 → ${res.status}`)
  const body = (await res.json()) as { items: Array<{ packageId: string, version: string }> }
  return body.items.find(i => i.packageId === packageId)?.version ?? null
}

/** Подграфы приложений в шлюзе узла partner1 (бэкенды, которые оркестратор поднял). */
export async function subgraphsOnSlave(): Promise<string[]> {
  const res = await fetch(`${SLAVE_ORCHESTRATOR_URL}/v1/internal/composition/status`, { headers: internalHeaders() })
  if (!res.ok)
    throw new Error(`композиция partner1 → ${res.status}`)
  const body = (await res.json()) as { subgraphs: Array<{ name?: string, packageId?: string }> }
  return body.subgraphs.map(s => s.packageId ?? s.name ?? '')
}

/** Контейнер приложения работает на машине стенда: `ext-<кооператив>-<имя пакета>`. */
export function containerRunning(packageId: string): boolean {
  const name = `ext-${COOP}-${packageId.slice(packageId.indexOf('/') + 1)}`
  try {
    return execFileSync('docker', ['inspect', '-f', '{{.State.Running}}', name], { encoding: 'utf8' }).trim() === 'true'
  }
  catch {
    return false
  }
}

/** Подписка на пакет у провайдера: та, что не отменена. */
/**
 * Подписка провайдера на пакет каталога. Узнаётся по коду типа
 * `catalog:<пакет>`: имя типа провайдер берёт из названия выпуска
 * (`coopenomics.title`, 487-42), и с названием оно с пакетом не совпадает.
 */
export function isAppSubscription(s: { subscription_type_code?: string | null }, packageId: string): boolean {
  return s.subscription_type_code === `catalog:${packageId}`
}

export async function appSubscription(packageId: string): Promise<any | null> {
  const subs = await subscriptionsOf(COOP)
  return subs.find(s => isAppSubscription(s, packageId) && s.status !== 'CANCELLED') ?? null
}

export function subscribeOnSlave(token: string, packageId: string) {
  return gqlOnSlave(
    token,
    'mutation($d:SubscribePackageInputDTO!){ subscribePackage(data:$d){ status state packageId endAt error } }',
    { d: { packageId } },
  )
}

export function unsubscribeOnSlave(token: string, packageId: string) {
  return gqlOnSlave(
    token,
    'mutation($d:SubscribePackageInputDTO!){ unsubscribePackage(data:$d){ status packageId error } }',
    { d: { packageId } },
  )
}
