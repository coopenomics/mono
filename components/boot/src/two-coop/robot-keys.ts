/**
 * Ключи стенда — приложению «Робот совета» штатным путём (06.12.2026, задача
 * 12 аудита приложений каталога).
 *
 * Предустановка робота (`init/robot-preset.ts`) выдаёт членам совета
 * разрешение `robot` с ключом стенда и включает автоматизацию решений в цепи.
 * Ключ роботу передаёт член совета: мутация `autoboardDelegateKey` приложения,
 * как с рабочего стола. Раньше ключи лежали в таблице ядра и приложение
 * забирало их переносом данных; перенос снят, и без этого шага робот на
 * стенде не голосует («У робота нет ключа члена совета»).
 *
 * Шаг выполняется на основном стенде после установки приложения
 * @voskhod/autoboard (`install-apps.ts`, переменная APPS_ROBOT_KEYS=1).
 * Переменные: API_URL (GraphQL ядра), APPS_GATEWAY_URL (шлюз узла), CHAIN_URL,
 * APPS_NODE_COOPNAME, APPS_NODE_WIF — ключ стенда, он стоит у всех членов
 * совета (infra.ts, changeKey).
 */
import process from 'node:process'
import { Buffer } from 'node:buffer'
import ecc from 'eosjs-ecc'
import { standRobotKey } from '../init/robot-preset'

export const ROBOT_PACKAGE = '@voskhod/autoboard'

/** Почты членов расширенного совета стенда (infra.ts, `reboot:extra`). */
const COUNCIL_EMAILS: Readonly<Record<string, string>> = {
  ant: 'ivanov@example.com',
  petr: 'sidorov@example.com',
  anna: 'petrova@example.com',
  mikhail: 'kuznetsov@example.com',
  olga: 'sokolova@example.com',
}

function env(name: string): string {
  const value = process.env[name]
  if (!value)
    throw new Error(`ключи робота: не задан ${name}`)
  return value
}

async function gql<T = any>(url: string, token: string | null, query: string, variables?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token)
    headers.Authorization = `Bearer ${token}`
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ query, variables }) })
  const body: any = await res.json()
  if (body.errors?.length)
    throw new Error(body.errors.map((e: any) => e.message).join('; '))
  return body.data as T
}

/** Голосующие члены совета кооператива по таблице советов цепи. */
async function councilMembers(chainUrl: string, coopname: string): Promise<string[]> {
  const res = await fetch(`${chainUrl}/v1/chain/get_table_rows`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'soviet', scope: coopname, table: 'boards', json: true, limit: 100 }),
  })
  const rows: any[] = ((await res.json()) as any).rows ?? []
  const board = rows.find(b => String(b.type) === 'soviet')
  if (!board)
    throw new Error(`ключи робота: совет кооператива ${coopname} не найден в цепи`)
  return (board.members ?? []).filter((m: any) => m.is_voting !== false).map((m: any) => String(m.username))
}

/** Вход члена совета ключом стенда — подпись времени головного блока, как SDK Client.login. */
async function login(apiUrl: string, chainUrl: string, email: string, wif: string): Promise<string> {
  const info: any = await (await fetch(`${chainUrl}/v1/chain/get_info`)).json()
  const now = info.head_block_time
  const signature = ecc.signHash(ecc.sha256(Buffer.from(now, 'utf8'), 'hex'), wif)
  const d: any = await gql(apiUrl, null, 'mutation($d:LoginInput!){ login(data:$d){ tokens{ access{ token } } } }', { d: { email, now, signature } })
  return d.login.tokens.access.token
}

export async function delegateStandRobotKeys(): Promise<void> {
  const apiUrl = env('API_URL')
  const gatewayUrl = env('APPS_GATEWAY_URL')
  const chainUrl = env('CHAIN_URL')
  const coopname = env('APPS_NODE_COOPNAME')
  const standWif = env('APPS_NODE_WIF')

  const members = await councilMembers(chainUrl, coopname)
  const delegated: string[] = []
  for (const member of members) {
    const email = COUNCIL_EMAILS[member]
    if (!email)
      throw new Error(`ключи робота: почта члена совета ${member} неизвестна стенду`)
    const token = await login(apiUrl, chainUrl, email, standWif)
    const { wif } = await standRobotKey(member)
    const res: any = await gql(gatewayUrl, token, 'mutation($d:AutoboardDelegateKeyInput!){ autoboardDelegateKey(data:$d){ member has_key chain_has_permission chain_key_matches } }', { d: { wif } })
    const key = res.autoboardDelegateKey
    if (!key?.has_key || !key.chain_has_permission || !key.chain_key_matches)
      throw new Error(`ключи робота: ключ ${member} не принят — ${JSON.stringify(key)}`)
    delegated.push(member)
  }
  console.log(`✓ ${ROBOT_PACKAGE}: ключи робота переданы членами совета ${delegated.join(', ')}`)
}
