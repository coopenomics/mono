/**
 * Общие хелперы контрактных тестов Стола заказов (задача 598-51).
 *
 * Тесты гоняют ЖИВУЮ цепь стенда через backend GraphQL — тот же путь, которым
 * ходит desktop, — и ассертят проводки ledger2. Проводки читаются не по
 * «счётчик вырос», а по нитке процесса: `getLedger2History` умеет фильтр
 * `processHash`, поэтому по хэшу заказа (или заявки на возврат) поднимается
 * ровно та нитка, которую породила проверяемая цепочка действий, и в ней
 * ассертятся коды операций, суммы и бухсчета.
 *
 * Имени нитки (`process_type`) в DTO истории нет — оно лежит в сырых данных
 * действия `ledger2::apply`, поэтому берётся из реестра процессов
 * (`process(hash, coopname){ actions{ name data } }`). Это единственный способ
 * отличить нитку поставки от нитки экономики участка (ledger2.process-naming
 * l2.pnam.side.01/02).
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import process from 'node:process'
import ecc from 'eosjs-ecc'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** Фикстуры участников сюиты docs-harness — единственный источник WIF'ов стенда. */
export const STATE_DIR = path.resolve(__dirname, '../../../../docs-harness/state/participants')

/**
 * Операции Стола заказов отдаёт приложение каталога (487-46): при поднятом
 * шлюзе узла (GATEWAY_URL основного стенда) запросы идут через него, как стол
 * в работе; шлюз отдаёт и операции ядра.
 */
export const API_URL
  = process.env.GATEWAY_URL || process.env.CONTROLLER_GRAPHQL_URL || process.env.API_URL || 'http://127.0.0.1:2998/v1/graphql'
export const CHAIN_URL = process.env.CHAIN_URL || 'http://127.0.0.1:8888'
export const SERVER_SECRET = process.env.SERVER_SECRET || 'SECRET'
export const COOP = 'voskhod'

/** Бухсчёта в истории отдаются умноженными на 1000 (`accountId`). */
export const ACC = { MATERIALS: 10_000, SETTLEMENTS: 76_000, SHARE: 80_000, TARGET: 86_000, OTHER: 91_000, CASH: 51_000 }

export interface Who { email: string, wif: string, account: string }

export function fromState(name: string): Who {
  const p = path.join(STATE_DIR, `${name}.json`)
  if (!fs.existsSync(p)) {
    throw new Error(
      `нет фикстуры ${p} — контрактные тесты Стола заказов гоняются только на стенде с сидом docs-harness`,
    )
  }
  const j = JSON.parse(fs.readFileSync(p, 'utf8'))
  return { email: j.email, wif: j.wif, account: j.username }
}

/**
 * Запрос от лица пайщика. Заголовок `server-secret` НЕ шлётся сознательно:
 * `MarketplaceMembershipGuard` считает его межсервисным обходом, выходит из
 * гварда рано и не кладёт `currentMember` в контекст — после чего любой
 * резолвер Стола заказов падает с «currentMember отсутствует в context».
 * Тест ходит тем же путём, что и desktop: только Bearer-токен.
 */
export async function gqlAs<T = any>(token: string | null, query: string, variables?: unknown, url: string = API_URL): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ query, variables }) })
  const text = await res.text()
  let payload: any
  try {
    payload = JSON.parse(text)
  }
  catch {
    throw new Error(`gql не-JSON (status=${res.status}): ${text.slice(0, 200)}`)
  }
  if (payload.errors) throw new Error(`gql: ${payload.errors[0]?.message ?? JSON.stringify(payload.errors).slice(0, 300)}`)
  return payload.data as T
}

/**
 * Шлюз GraphQL узла (оркестратор, порт 4000): схема ядра вместе с приложениями
 * каталога. Операции приложений (autoboard… «Робота совета») ядро не отвечает.
 */
export const GATEWAY_URL = process.env.GATEWAY_URL || API_URL

/** Вызов через шлюз узла — для операций приложений каталога. */
export function gqlGatewayAs<T = any>(token: string | null, query: string, variables?: unknown): Promise<T> {
  return gqlAs<T>(token, query, variables, GATEWAY_URL)
}

/** Логин по WIF фикстуры — подпись head_block_time, как это делает SDK Client.login. */
export async function loginAs(who: Who): Promise<string> {
  const info: any = await (await fetch(`${CHAIN_URL}/v1/chain/get_info`)).json()
  const now = info.head_block_time
  const signature = ecc.signHash(ecc.sha256(Buffer.from(now, 'utf8'), 'hex'), who.wif)
  const d: any = await gqlAs(
    null,
    'mutation($d:LoginInput!){ login(data:$d){ tokens{ access{ token } } account{ username } } }',
    { d: { email: who.email, now, signature } },
  )
  return d.login.tokens.access.token
}

/**
 * Личность получателя подтверждена — без этого выдача заказа отклоняется
 * (верификация по паспорту, 105-28). Подтверждает председатель кооператива без
 * указания участка: так сверяет совет, и снимки паспорта не нужны (на участке
 * они обязательны). Повтор контракт отвергает словами «уже проведена» — это и
 * есть нужное состояние, поэтому такой ответ принимается.
 */
let chairmanToken: string | null = null
export async function ensureIdentityVerified(username: string): Promise<void> {
  // Токен председателя переиспользуется: два входа одного пользователя в одну
  // секунду дают одинаковый токен, и контроллер отвечает 500 на дубле ключа.
  chairmanToken ??= await loginAs(CHAIRMAN)
  try {
    await gqlAs(chairmanToken,
      'mutation($d:VerifyParticipantOnsiteInput!){ verifyParticipantOnsite(data:$d){ type status } }',
      { d: { username } })
  }
  catch (e: any) {
    if (!/уже/i.test(String(e?.message))) throw e
  }
}

/**
 * Мета подписываемого документа. GraphQL отдаёт её скаляром JSON — объектом;
 * прежде это была строка, и наборы разбирали её JSON.parse.
 */
export function docMeta(meta: unknown): Record<string, any> {
  return typeof meta === 'string' ? JSON.parse(meta) : (meta as Record<string, any>)
}

/**
 * Количество в единице предложения, как его принимает контракт
 * (lib/core/marketplace/marketplace.hpp): KG и LTR — три знака (0.500 KG =
 * 500 г), штука PCS неделима — ноль знаков. Прямые действия заказа с чужой
 * единицей или точностью контракт отвергает «Недопустимая единица измерения».
 */
const UNIT_ASSET: Record<string, { symbol: string, precision: number }> = {
  KG: { symbol: 'KG', precision: 3 },
  LITER: { symbol: 'LTR', precision: 3 },
  PIECE: { symbol: 'PCS', precision: 0 },
}
export function unitAsset(unitOfMeasure: string, quantity: number): string {
  const u = UNIT_ASSET[unitOfMeasure]
  if (!u) throw new Error(`единица предложения ${unitOfMeasure} тесту неизвестна`)
  return `${quantity.toFixed(u.precision)} ${u.symbol}`
}

/** Председатель кооператива стенда (ant) — те же реквизиты, что у shared/apiClient. */
export const CHAIRMAN: Who = {
  email: process.env.TEST_EMAIL || 'ivanov@example.com',
  wif: process.env.TEST_WIF || '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3',
  account: 'ant',
}

export interface LedgerRow {
  action: string
  globalSequence: string
  parentApplyGlobalSequence: string | null
  operationCode: string | null
  processHash: string | null
  username: string | null
  accountId: number | null
  walletFrom: string | null
  walletTo: string | null
  quantity: string | null
  memo: string | null
}

const HISTORY_QUERY = `query($i:GetLedger2HistoryInput!){
  getLedger2History(input:$i){
    totalCount
    items { globalSequence parentApplyGlobalSequence action operationCode processHash username accountId walletFrom walletTo quantity memo }
  }
}`

/**
 * Все строки ledger2 одной нитки. Хэш из цепи приходит в UPPERCASE, а в БД
 * лежит в lowercase — резолвер lower-aware, но вызывающий код может держать
 * любой регистр, поэтому нормализуем сами.
 */
export async function historyOfProcess(token: string, processHash: string): Promise<LedgerRow[]> {
  // Пустой/битый хэш `getLedger2History` молча игнорирует и отдаёт ВЕСЬ журнал
  // кооператива — ассерты на такой выборке проходили бы по чужим проводкам.
  // Ловим это здесь, чтобы падало на причине, а не на следствии.
  if (!/^[0-9a-f]{64}$/i.test(processHash ?? '')) {
    throw new Error(`historyOfProcess: ожидался hex-64 хэш нитки, получено "${processHash}"`)
  }
  const d: any = await gqlAs(token, HISTORY_QUERY, {
    i: { coopname: COOP, processHash: processHash.toLowerCase(), limit: 200, page: 1 },
  })
  const rows = d.getLedger2History.items as LedgerRow[]
  // Код операции в журнале есть только у apply; walletop, debit и credit
  // ссылаются на свой apply через parentApplyGlobalSequence. Без этой связки
  // фильтр «walletop с кодом o.mkt.x» всегда пуст, и проверки по нему шли
  // вхолостую (цикл по пустому списку) либо падали (длина ≥ 1).
  const codeOf = new Map(rows.filter(r => r.action === 'apply').map(r => [String(r.globalSequence), r.operationCode]))
  for (const r of rows) {
    if (!r.operationCode && r.parentApplyGlobalSequence)
      r.operationCode = codeOf.get(String(r.parentApplyGlobalSequence)) ?? null
  }
  return rows
}

/** Только проводки (`apply`) нитки — по ним ассертятся коды операций и суммы. */
export async function applyOpsOfProcess(token: string, processHash: string): Promise<LedgerRow[]> {
  return (await historyOfProcess(token, processHash)).filter(r => r.action === 'apply')
}

/** «100.0000 RUB» → 100. */
export function amount(q: unknown): number {
  return Number.parseFloat(String(q ?? '0').split(' ')[0])
}

/** Сумма всех проводок нитки с данным кодом операции (проводок кода может быть несколько). */
export function sumOf(rows: LedgerRow[], code: string): number {
  return rows.filter(r => r.operationCode === code).reduce((s, r) => s + amount(r.quantity), 0)
}

export function opsCodes(rows: LedgerRow[]): string[] {
  return rows.map(r => r.operationCode).filter(Boolean) as string[]
}

const PROCESS_QUERY = `query($h:String!,$c:String!){ process(hash:$h, coopname:$c){ process_type actions{ name data } } }`

/**
 * Имя нитки, с которым КАЖДАЯ проводка ушла на цепь: `operation_code` →
 * `process_type` из сырых данных `ledger2::apply`. Именно это, а не
 * агрегированный `process_type` реестра, отвечает на вопрос
 * ledger2.process-naming — под чьим именем идёт инлайн-зачисление.
 */
export async function processTypeByOperation(token: string, processHash: string): Promise<Record<string, string>> {
  const d: any = await gqlAs(token, PROCESS_QUERY, { h: processHash.toLowerCase(), c: COOP })
  const out: Record<string, string> = {}
  for (const a of (d.process?.actions ?? [])) {
    if (a.name !== 'apply') continue
    const data = typeof a.data === 'string' ? JSON.parse(a.data) : a.data
    if (data?.operation_code) out[data.operation_code] = data.process_type
  }
  return out
}

/**
 * Проводки доходят до журнала контроллера через parser2 — пара блоков лага
 * штатны. Ждём появления ожидаемых кодов, а не спим фиксированно.
 */
export async function waitForOps(
  token: string,
  processHash: string,
  expectedCodes: string[],
  timeoutMs = 180_000,
): Promise<LedgerRow[]> {
  const deadline = Date.now() + timeoutMs
  let last: LedgerRow[] = []
  while (Date.now() < deadline) {
    last = await applyOpsOfProcess(token, processHash)
    const have = new Set(opsCodes(last))
    if (expectedCodes.every(c => have.has(c))) return last
    await new Promise(r => setTimeout(r, 1500))
  }
  throw new Error(
    `нитка ${processHash}: за ${timeoutMs} мс не дождались проводок [${expectedCodes.join(', ')}]; `
    + `пришли [${opsCodes(last).join(', ') || '—'}]`,
  )
}

/**
 * Дождаться, пока зеркало заказа в бэкенде сойдётся с цепью.
 *
 * Строка заказа создаётся оптимистично сразу на оформлении, а суммы (тело и
 * членский взнос) доезжают дельтой parser2 через пару блоков. Читать заказ
 * сразу после оформления нельзя — вернётся взнос 0, и тест ассертил бы
 * недосинхронизированное состояние вместо реального.
 */
export async function waitForOrderMirror(
  token: string,
  orderId: string,
  ready: (order: any) => boolean,
  timeoutMs = 180_000,
): Promise<any> {
  const query = `query($i:MarketplaceGetOrderInput!){
    marketplaceGetOrder(input:$i){ id status order_hash quantity total_cost total_cost_with_fee membership_fee accepted_cost price_per_unit }
  }`
  const deadline = Date.now() + timeoutMs
  let last: any = null
  while (Date.now() < deadline) {
    const d: any = await gqlAs(token, query, { i: { order_id: orderId } })
    last = d.marketplaceGetOrder
    if (ready(last)) return last
    await new Promise(r => setTimeout(r, 1500))
  }
  throw new Error(`зеркало заказа ${orderId} не сошлось с цепью за ${timeoutMs} мс: ${JSON.stringify(last)}`)
}

/** Подписант документов SDK — вынесен, чтобы тесты не тянули Classes напрямую. */
export async function signAs(wif: string, doc: unknown, account: string, id: number, aggregates?: unknown[]) {
  const { Classes } = await import('@coopenomics/sdk')
  const signer = new Classes.Document(wif)
  return aggregates
    ? await (signer as any).signDocument(doc, account, id, aggregates)
    : await (signer as any).signDocument(doc, account, id)
}

// ── Обеспечение фикстуры средствами ─────────────────────────────────────────
// Каждый прогон списывает с паевого кошелька заказчицы тело заказа и членский
// взнос. Сид docs-harness даёт конечный остаток, поэтому без дозаправки тесты
// повторяемы лишь несколько раз, а потом падают на «Недостаточно средств для
// оформления» — и выглядит это как регресс продукта, хотя это исчерпание
// фикстуры. Дозаправляем сами: тест обязан быть повторяемым неограниченно.

let chainInstance: any = null

async function chain(): Promise<any> {
  if (!chainInstance) {
    const [{ default: Blockchain }, { default: cfg }] = await Promise.all([
      import('../../blockchain'),
      import('../../configs'),
    ])
    chainInstance = new Blockchain((cfg as any).network, (cfg as any).private_keys)
    await chainInstance.update_pass_instance()
  }
  return chainInstance
}

/** Доступный остаток главного паевого кошелька пайщика (из ledger2 L3). */
export async function availableShare(username: string): Promise<number> {
  const res = await fetch(`${CHAIN_URL}/v1/chain/get_table_rows`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ json: true, code: 'ledger2', scope: COOP, table: 'userwallets', limit: 1000 }),
  })
  const d: any = await res.json()
  const row = (d.rows ?? []).find((r: any) => r.username === username && r.wallet_name === 'w.wal.share')
  return amount(row?.available)
}

/**
 * Довести паевой остаток пайщика до нужного минимума. Возвращает итоговый
 * остаток. Если средств хватает — ничего не делает.
 */
export async function ensureShareFunds(username: string, minimumRub: number, memberToken?: string): Promise<number> {
  const have = await availableShare(username)
  if (have >= minimumRub) return have
  const { depositToWallet } = await import('../wallet/depositToWallet')
  await depositToWallet(await chain(), COOP, username, Math.ceil(minimumRub - have) + 10_000)
  // Пополнение идёт прямо в цепь, а оформление заказа проверяет остаток по
  // зеркалу контроллера — оно догоняет цепь через индексер. С токеном пайщика
  // ждём, пока зеркало увидит деньги, иначе checkout отвечает «доступно 0».
  if (memberToken) {
    const deadline = Date.now() + 120_000
    for (;;) {
      const d: any = await gqlAs(memberToken, 'query{ marketplaceMemberWallet{ wallets{ name available } } }').catch(() => null)
      const row = d?.marketplaceMemberWallet?.wallets?.find((w: any) => w.name === 'w.wal.share')
      if (row && amount(row.available) >= minimumRub) break
      if (Date.now() > deadline) throw new Error(`зеркало контроллера не увидело пополнение ${username} до ${minimumRub} RUB за 120 с`)
      // timing: backoff — опрос зеркала кошельков, пока индексер не донёс пополнение
      await new Promise(r => setTimeout(r, 2_000))
    }
  }
  return availableShare(username)
}

// ── Заказ в цепи и выплата поставщику пакетом ─────────────────────────────

/** Строка заказа в таблице `marketplace::orders` по хэшу (индекс `byhash`, одна строка); стёртая запись — null. */
export async function chainOrder(orderHash: string): Promise<any | null> {
  const key = orderHash.toLowerCase()
  const res = await fetch(`${CHAIN_URL}/v1/chain/get_table_rows`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      json: true,
      code: 'marketplace',
      scope: COOP,
      table: 'orders',
      index_position: 2,
      key_type: 'sha256',
      lower_bound: key,
      upper_bound: key,
      limit: 1,
    }),
  })
  const d: any = await res.json()
  return (d.rows ?? []).find((r: any) => String(r.hash).toLowerCase() === key) ?? null
}

/** Действие от имени кооператива напрямую в цепь — его даёт тест со своим клиентом подписи. */
export type CoopAct = (account: string, name: string, data: Record<string, unknown>) => Promise<unknown>

/** Дождаться состояния заказа на цепи: дельты и обратные вызовы идут через пару блоков. */
export async function waitForChainOrder(
  orderHash: string,
  ready: (row: any | null) => boolean,
  what: string,
  timeoutMs = 180_000,
): Promise<any | null> {
  const deadline = Date.now() + timeoutMs
  let last: any
  while (Date.now() < deadline) {
    last = await chainOrder(orderHash)
    if (ready(last))
      return last
    // timing: backoff — опрос цепи между блоками
    await new Promise(r => setTimeout(r, 1_500))
  }
  throw new Error(`заказ ${orderHash} на цепи не дошёл до состояния «${what}»: ${JSON.stringify(last)}`)
}

/** Отказ контракта с этим кодом — допустимый исход шага: шаг уже сделал обход узла. */
async function unlessRefused(codes: string[], step: () => Promise<unknown>): Promise<void> {
  try {
    await step()
  }
  catch (e: any) {
    const message = String(e?.json?.error?.details?.[0]?.message ?? e?.message ?? e)
    if (!codes.some(code => message.includes(code)))
      throw e
  }
}

/**
 * Заказ включается в пакет выплаты поставщику, пакет отправляется кассиру
 * (решение владельца 19.11.2026). В работе пакет заводит обход узла в начале
 * следующих суток — в настоящем времени стенда его не дождаться, поэтому
 * контрактный тест проходит тот же путь действиями кооператива: `addpayout`,
 * `sendpayout`. Обход узла мог включить заказ раньше (стенд со сжатым временем,
 * набор тестов идёт через полночь) — тогда берётся пакет узла. Возвращает хэш пакета —
 * `outcome_hash` исходящего платежа в gateway.
 */
export async function sendSupplierPayout(act: CoopAct, orderHash: string): Promise<string> {
  const payoutHash = crypto.randomBytes(32).toString('hex')
  await unlessRefused(['MARKETPLACE_PAYOUT_ALREADY_STARTED'], async () => {
    await act('marketplace', 'addpayout', { coopname: COOP, payout_hash: payoutHash, order_hash: orderHash })
    await act('marketplace', 'sendpayout', { coopname: COOP, payout_hash: payoutHash })
  })
  const deadline = Date.now() + 120_000
  for (;;) {
    const row = await chainOrder(orderHash)
    const hash = String(row?.payout_hash ?? '').toLowerCase()
    if (row?.payout_status === 'pending' && hash && !/^0+$/.test(hash)) {
      if (hash === payoutHash || await supplierPayoutSent(hash))
        return hash
      // С задачей 99D-44 узел включает заказ в открытый дневной пакет сразу при приёмке
      // и держит его до смены суток. В настоящем времени стенда закрываем открытый пакет
      // узла тем же действием `sendpayout`, не дожидаясь полуночи.
      await unlessRefused(['MARKETPLACE_PAYOUT_NOT_OPEN', 'Пакет выплаты не найден'], () =>
        act('marketplace', 'sendpayout', { coopname: COOP, payout_hash: hash }))
      if (await supplierPayoutSent(hash))
        return hash
    }
    if (Date.now() > deadline)
      throw new Error(`заказ ${orderHash} не включён в отправленный пакет выплаты: ${JSON.stringify(row)}`)
    // timing: backoff — пакет узла отправляется кассиру следующей транзакцией обхода
    await new Promise(r => setTimeout(r, 1_500))
  }
}

/** Пакет выплаты отправлен кассиру: строка `payouts` в состоянии sent. */
async function supplierPayoutSent(payoutHash: string): Promise<boolean> {
  const res = await fetch(`${CHAIN_URL}/v1/chain/get_table_rows`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      json: true,
      code: 'marketplace',
      scope: COOP,
      table: 'payouts',
      index_position: 2,
      key_type: 'sha256',
      lower_bound: payoutHash,
      upper_bound: payoutHash,
      limit: 1,
    }),
  })
  const d: any = await res.json()
  return (d.rows ?? []).some((r: any) => String(r.hash).toLowerCase() === payoutHash && r.status === 'sent')
}

/**
 * Кассир подтверждает перевод пакета (`gateway::outcomplete`), заказ
 * закрывается (`closepayout`, Дт 76 / Кт 51 на заказ). Заказ пакета узла узел
 * закрывает сам — отказ «заказ не ждёт выплаты» тогда допустим.
 */
export async function confirmSupplierPayout(act: CoopAct, payoutHash: string, orderHash: string): Promise<void> {
  await act('gateway', 'outcomplete', { coopname: COOP, outcome_hash: payoutHash })
  await unlessRefused(['MARKETPLACE_PAYOUT_NOT_PENDING', 'Заказ не найден'], () =>
    act('marketplace', 'closepayout', { coopname: COOP, order_hash: orderHash }))
}

