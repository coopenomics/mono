/**
 * Выплата поставщику дневным пакетом (test-registry/marketplace.payouts.yaml,
 * решения владельца 19.11.2026 и 20.12.2026):
 *
 *  - Сразу после закрывающей подписи приёмки (signchair) заказы включаются в
 *    открытую дневную выплату поставщика (OPEN — «Формируется»); повторные
 *    приёмки за те же сутки суммируются в эту же строку, а кассиру ничего не
 *    передаётся до смены суток.
 *  - В начале следующих суток обход закрывает накопленный пакет (sendpayout,
 *    OPEN → PENDING) и передаёт кассиру один платёж.
 *  - Если гарантийный долг (w.mkt.debt) покрыл заказ целиком (to_pay == 0),
 *    выплата не удаляется втихую: поставщик видит сумму к переводу 0 и сумму
 *    удержания; в конце дня такой пакет закрывается как COMPLETED без передачи
 *    кассиру, а при добавлении ещё заказа в тот же день обе суммы и удержания
 *    объединяются в одной дневной выплате.
 *
 * Набор идёт в фазе полигона со сжатым временем (сутки стенда — минута).
 */
import crypto from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { CHAIRMAN, ROLES, caseName, chainMessage, ensureShareFunds, gqlGateway as gql, gqlGatewayRaw as gqlRaw, randomHash, signDocument, tableRows, tokenOf, transact, waitFor } from '../core'
import type { Who } from '../core'
import { COOP } from '../core/env'
import { COOP_SIGNER, amount } from '../core/wallet'
import { KRG, acceptToCoop, pickOffer } from './flow'
import { PHOTO, issuedOrder } from './mkt-flows.helpers'
import { checkoutSigned, fillCart, seedOffer, settledWallets } from './order.helpers'
import { cashierPaid } from '../documents/docs-reports.helpers'

const COMPRESSED = (Number(process.env.BLACKBOX_STAND_MONTH_SECONDS) || 0) > 0
/** Сутки стенда в фазе со сжатым временем (по умолчанию 12 с в stack.sh); ждём с запасом на шаг обхода. */
const BATCH_WAIT_MS = 4 * 60_000
const STAND_DAY_MS = (Number(process.env.BLACKBOX_STAND_DAY_SECONDS) || Number(process.env.STAND_DAY_SECONDS) || 12) * 1000

const PAYMENT_FIELDS = 'id payment_hash orders_count order_ids payee_account amount withheld_amount symbol status core_payment_id decline_reason'
const LIST = `query($f:MarketplaceListOutgoingPaymentsFilterInput){
  marketplaceListOutgoingPayments(filter:$f){ ${PAYMENT_FIELDS} }
}`
const LIST_AS_SUPPLIER = `query{
  marketplaceListOutgoingPaymentsAsSupplier{ ${PAYMENT_FIELDS} }
}`
const DETAIL = `query($id:String!){
  marketplaceGetOutgoingPayment(id:$id){
    payment{ ${PAYMENT_FIELDS} }
    orders{ id product_name quantity total_cost accepted_cost status }
    core_payment{ id status quantity symbol memo }
  }
}`
const CLAIM_FIELDS = 'id status order_id actual_quantity request_hash fact_cost'
const CLAIM_PAYLOAD = `query($d:MarketplaceReturnClaimSignablePayloadInput!){ marketplaceReturnClaimSignablePayload(data:$d){ full_title html hash meta binary } }`
const CREATE_CLAIM = `mutation($d:MarketplaceCreateReturnClaimInput!){ marketplaceCreateReturnClaim(data:$d){ tx_hash claim{ ${CLAIM_FIELDS} } } }`
const SUPPLIER_SUMMARY = 'query{ marketplaceSupplierClaimSummary{ admitted_debt not_admitted_total } }'
const ADMIT_CLAIM = 'mutation($d:MarketplaceAdmitSupplierClaimInput!){ marketplaceAdmitSupplierClaim(data:$d){ tx_hash claim{ id status } } }'

let member: Who
let supplier: Who
let operator: Who
let board: string
let supplierToken: string
let memberToken: string
let operatorToken: string
const orderIds: string[] = []
const accepted = new Map<string, number>()

async function payoutsOf(): Promise<any[]> {
  const d = await gql<any>(board, LIST, { f: { supplier_account: supplier.account } })
  return d.marketplaceListOutgoingPayments as any[]
}

async function supplierPayouts(): Promise<any[]> {
  const d = await gql<any>(supplierToken, LIST_AS_SUPPLIER)
  return d.marketplaceListOutgoingPaymentsAsSupplier as any[]
}

/** Выплаты в нужном состоянии, в которые входит хотя бы один заказ набора. */
async function payoutsWithOrders(status: string, exclude: string[] = [], ids: string[] = orderIds): Promise<any[]> {
  return (await payoutsOf()).filter(p => !exclude.includes(p.id) && p.status === status && p.order_ids.some((id: string) => ids.includes(id)))
}

/** Строка пакета в цепи по хэшу выплаты; стёрта — undefined. */
async function chainBatch(payment_hash: string): Promise<any | undefined> {
  return (await tableRows<any>('marketplace', COOP, 'payouts')).find(b => String(b.hash).toLowerCase() === payment_hash)
}

/** Исходящие платежи gateway с указанным outcome_hash. */
async function gatewayOutcomes(payment_hash: string): Promise<any[]> {
  return (await tableRows<any>('gateway', COOP, 'outcomes')).filter(o => String(o.outcome_hash).toLowerCase() === payment_hash)
}

/** Отказ контракта на действие от имени кооператива; действие принято — пометка об этом. */
async function refusalOf(account: string, name: string, data: Record<string, unknown>): Promise<string> {
  try {
    await transact(COOP_SIGNER, [{ account, name, data: { coopname: COOP, ...data } }])
  }
  catch (e) {
    return chainMessage(e)
  }
  return 'действие принято'
}

function standDayBucket(ts = Date.now()): number {
  return Math.floor(ts / STAND_DAY_MS)
}

/**
 * Начало суток стенда по сетке `Math.floor(now / STAND_DAY_MS)` (как в
 * `payoutDayStart` на бэкенде): действие выполняется в первой четверти суток,
 * чтобы у приёмки оставался запас до смены суток.
 */
async function untilFirstHalfOfStandDay(minBucket = 0): Promise<number> {
  const maxOffsetMs = Math.min(3_000, Math.max(1_500, Math.floor(STAND_DAY_MS * 0.25)))
  return waitFor(async () => {
    const now = Date.now()
    const bucket = standDayBucket(now)
    const offsetMs = now % STAND_DAY_MS
    return bucket >= minBucket && offsetMs >= 500 && offsetMs <= maxOffsetMs ? bucket : null
  }, { timeoutMs: Math.max(90_000, STAND_DAY_MS * 4), intervalMs: 300, label: 'начало чистых суток стенда' })
}

/** Оформить заказ через корзину (без приёмки — чтобы принять его в нужном окне суток). */
async function createOrderForOffer(offerId: string, qty: number): Promise<string> {
  await settledWallets(memberToken)
  await fillCart(memberToken, [{ offer_id: offerId, quantity: qty }])
  const placed = await checkoutSigned(member)
  return placed.created_orders[0].id as string
}

/** Создать признанный гарантийный долг поставщика через штатный путь возврата. */
async function createAdmittedDebt(offer: { id: string, price_per_unit: string, product_name: string, supplier_account: string, unit_of_measure: string }, quantity: number): Promise<number> {
  const issued = await issuedOrder({ member, supplier, operator, offer, quantity })
  const reason = 'Блэкбокс payouts: дефект для проверки удержания гарантийного долга.'
  const payload = await gql<any>(memberToken, CLAIM_PAYLOAD, {
    d: { order_id: issued.orderId, actual_quantity: quantity, reason_text: reason },
  })
  const signedStatement = await signDocument(member.wif, payload.marketplaceReturnClaimSignablePayload, member.account, 1)
  const created = await gql<any>(memberToken, CREATE_CLAIM, {
    d: { order_id: issued.orderId, actual_quantity: quantity, reason_text: reason, photos: [PHOTO], signed_statement: signedStatement },
  })
  const claimId = created.marketplaceCreateReturnClaim.claim.id as string

  await gql(operatorToken, 'mutation($d:MarketplaceApproveReturnVisitInput!){ marketplaceApproveReturnVisit(data:$d){ claim{ id status } } }', {
    d: { claim_id: claimId, braname: KRG, comment: 'Блэкбокс payouts: приглашение на осмотр.' },
  })
  const inspection = 'Блэкбокс payouts: дефект подтверждён.'
  const cp = await gql<any>(operatorToken, `query($c:String!,$r:String!){
    marketplaceReturnClaimChairmanSignablePayload(claim_id:$c, inspection_result:$r){
      cancel_statement{ full_title html hash meta binary }
      reclamation{
        hash
        rawDocument{ full_title html hash meta binary }
        document{ version hash doc_hash meta_hash meta signatures{ id signer public_key signature signed_at signed_hash meta } }
      }
    }
  }`, { c: claimId, r: inspection })
  const docs = cp.marketplaceReturnClaimChairmanSignablePayload
  const signedCancel = await signDocument(operator.wif, docs.cancel_statement, operator.account, 1)
  const signedReclamation = await signDocument(operator.wif, docs.reclamation.rawDocument, operator.account, 2, [docs.reclamation.document])
  await gql(operatorToken, `mutation($d:MarketplaceAcceptReturnAtVisitInput!){ marketplaceAcceptReturnAtVisit(data:$d){ tx_hash claim{ ${CLAIM_FIELDS} } } }`, {
    d: { claim_id: claimId, braname: KRG, inspection_result: inspection, inspection_photos: [PHOTO], signed_statement: signedCancel, signed_reclamation: signedReclamation },
  })

  const supplierClaim = await waitFor(async () => {
    const d = await gql<any>(supplierToken, 'query{ marketplaceListSupplierClaims{ id status amount return_claim_id } }')
    return (d.marketplaceListSupplierClaims as any[]).find(c => c.return_claim_id === claimId) ?? null
  }, { timeoutMs: 90_000, intervalMs: 2_000, label: 'претензия поставщику по возврату' })

  await gql(supplierToken, ADMIT_CLAIM, { d: { claim_id: supplierClaim.id } })
  const summary = await waitFor(async () => {
    const s = (await gql<any>(supplierToken, SUPPLIER_SUMMARY)).marketplaceSupplierClaimSummary
    return amount(s.admitted_debt) >= amount(supplierClaim.amount) - 0.0001 ? s : null
  }, { timeoutMs: 60_000, intervalMs: 2_000, label: 'признанный долг поставщика в сводке' })

  return amount(summary.admitted_debt)
}

describe.skipIf(!COMPRESSED)('выплата поставщику дневным пакетом', () => {
  /** Открытые дневные выплаты, увиденные поставщиком сразу после приёмок. */
  let openAfterFirst: any
  let openAfterSecond: any
  let bothInSameDay = false
  /** Первые выплаты с заказами набора после смены суток (PENDING). */
  let firstPayouts: any[] = []
  /** Выплата следующих суток после отказа кассира: в неё входят оба заказа. */
  let merged: any
  let potato: any
  let potatoPrice = 0

  beforeAll(async () => {
    member = ROLES.member()
    supplier = ROLES.supplier()
    operator = ROLES.branchChairman()
    board = await tokenOf(CHAIRMAN)
    memberToken = await tokenOf(member)
    supplierToken = await tokenOf(supplier)
    operatorToken = await tokenOf(operator)
    await ensureShareFunds(member.account, 15_000, memberToken)
    potato = await seedOffer(supplier.account, 'Картофель деревенский')
    potatoPrice = amount(potato.price_per_unit)

    // Оформляем оба заказа заранее, чтобы две приёмки подряд уложились в одни сутки стенда.
    const prepared: Array<{ id: string, qty: number }> = []
    for (const qty of [2, 3]) {
      const id = await createOrderForOffer(potato.id, qty)
      orderIds.push(id)
      prepared.push({ id, qty })
    }

    const startBucket = await untilFirstHalfOfStandDay()

    // Приёмка 1: сразу после закрывающей подписи поставщик видит открытую дневную выплату OPEN.
    await acceptToCoop({ supplier, operator, orderId: prepared[0].id, factQuantity: prepared[0].qty, factUnitPrice: potatoPrice })
    accepted.set(prepared[0].id, prepared[0].qty * potatoPrice)
    openAfterFirst = await waitFor(async () => {
      const list = await supplierPayouts()
      return list.find(p => p.order_ids.includes(prepared[0].id)) ?? null
    }, { timeoutMs: 30_000, intervalMs: 1_000, label: 'дневная выплата OPEN после первой приёмки' })

    // Приёмка 2 в те же сутки: пополняет ту же открытую дневную строку.
    await acceptToCoop({ supplier, operator, orderId: prepared[1].id, factQuantity: prepared[1].qty, factUnitPrice: potatoPrice })
    accepted.set(prepared[1].id, prepared[1].qty * potatoPrice)
    bothInSameDay = standDayBucket() === startBucket
    openAfterSecond = await waitFor(async () => {
      const list = await supplierPayouts()
      return list.find(p => p.order_ids.includes(prepared[1].id)) ?? null
    }, { timeoutMs: 30_000, intervalMs: 1_000, label: 'дневная выплата OPEN после второй приёмки' })
  }, 900_000)

  it(caseName('mkt.payouts.happy.03', 'сразу после приёмки поставщик видит дневную выплату OPEN без передачи кассиру; повторная приёмка за день суммируется в ту же строку'), async () => {
    expect(openAfterFirst, 'после первой приёмки выплата сразу видна поставщику').toBeTruthy()
    expect(openAfterFirst.status).toBe('OPEN')
    expect(openAfterFirst.core_payment_id, 'в течение дня платёж кассиру не заводится').toBeNull()
    expect(amount(openAfterFirst.amount) + amount(openAfterFirst.withheld_amount)).toBeGreaterThanOrEqual((accepted.get(orderIds[0]) ?? 0) - 0.0001)

    expect(openAfterSecond, 'после второй приёмки выплата сразу видна поставщику').toBeTruthy()
    if (bothInSameDay) {
      expect(openAfterSecond.id, 'вторая приёмка дня суммируется в ту же дневную строку').toBe(openAfterFirst.id)
      expect(openAfterSecond.payment_hash).toBe(openAfterFirst.payment_hash)
      expect(openAfterSecond.status).toBe('OPEN')
      expect(openAfterSecond.core_payment_id, 'до смены суток кассиру ничего не передано').toBeNull()
      expect(openAfterSecond.order_ids).toEqual(expect.arrayContaining(orderIds))
      const delta = (amount(openAfterSecond.amount) + amount(openAfterSecond.withheld_amount)) - (amount(openAfterFirst.amount) + amount(openAfterFirst.withheld_amount))
      expect(delta, 'сумма дневной выплаты выросла ровно на принятую стоимость второго заказа').toBeCloseTo(accepted.get(orderIds[1]) ?? 0, 4)
      expect(await gatewayOutcomes(openAfterSecond.payment_hash), 'в gateway до конца суток платежа нет').toEqual([])
    }
  }, 60_000)

  it(caseName('mkt.payouts.happy.01', 'после смены суток накопленная дневная выплата переходит в PENDING: один платёж кассиру на сумму принятого по заказам'), async () => {
    firstPayouts = await waitFor(async () => {
      const list = await payoutsWithOrders('PENDING')
      // Статус PENDING выплата получает по разбору блока, платёж кассиру
      // приложение заводит следующим шагом — ждём и его.
      const ours = list.filter(p => orderIds.some(id => p.order_ids.includes(id)))
      return orderIds.every(id => list.some(p => p.order_ids.includes(id))) && ours.every(p => p.core_payment_id) ? list : null
    }, { timeoutMs: BATCH_WAIT_MS, intervalMs: 5_000, label: 'накопленная дневная выплата передана кассиру' })

    for (const id of orderIds)
      expect(firstPayouts.filter(p => p.order_ids.includes(id)), `заказ ${id} — ровно в одной выплате`).toHaveLength(1)

    if (bothInSameDay) {
      expect(firstPayouts, 'оба заказа одних суток — в одной выплате кассиру').toHaveLength(1)
      expect(firstPayouts[0].id, 'кассиру поступила та же строка, которая накапливалась в OPEN').toBe(openAfterFirst.id)
    }

    for (const payout of firstPayouts) {
      expect(payout.payee_account).toBe(supplier.account)
      expect(payout.orders_count).toBe(payout.order_ids.length)
      expect(payout.core_payment_id, 'платёж в реестре кассира заведён').toBeTruthy()

      const d = await gql<any>(board, DETAIL, { id: payout.id })
      const detail = d.marketplaceGetOutgoingPayment
      expect(detail.orders.map((o: any) => o.id).sort()).toEqual([...payout.order_ids].sort())
      // Сумму считает контракт: перевод и удержание вместе — принятые стоимости заказов выплаты.
      const acceptedTotal = (detail.orders as any[]).reduce((sum, o) => sum + amount(o.accepted_cost), 0)
      expect(amount(payout.amount) + amount(payout.withheld_amount), 'сумма выплаты — принятые стоимости её заказов').toBeCloseTo(acceptedTotal, 4)
      for (const id of orderIds.filter(x => payout.order_ids.includes(x)))
        expect(amount(detail.orders.find((o: any) => o.id === id).accepted_cost), 'принятая стоимость заказа набора').toBeCloseTo(accepted.get(id) ?? 0, 4)
      expect(detail.core_payment.quantity, 'кассир переводит ровно сумму выплаты').toBeCloseTo(amount(payout.amount), 4)

      // В цепи — одна строка пакета и один исходящий платёж gateway на всю выплату.
      const batch = await chainBatch(payout.payment_hash)
      expect(batch, 'строка пакета в цепи').toBeTruthy()
      expect(batch.status).toBe('sent')
      expect(Number(batch.orders)).toBe(payout.order_ids.length)
      expect(amount(batch.amount)).toBeCloseTo(amount(payout.amount), 4)
      const outcomes = await gatewayOutcomes(payout.payment_hash)
      expect(outcomes, 'один исходящий платёж gateway на выплату').toHaveLength(1)
      expect(amount(outcomes[0].quantity)).toBeCloseTo(amount(payout.amount), 4)
    }
  }, BATCH_WAIT_MS + 120_000)

  it(caseName('mkt.payouts.side.11', 'пакет ждёт кассира — контракт отклоняет действия пакета не в своём состоянии, с кодом'), async () => {
    const payout = firstPayouts[0]
    const before = await chainBatch(payout.payment_hash)

    // Заказы пакета в цепи помечены его хэшем и ждут выплаты.
    const chainOrders = (await tableRows<any>('marketplace', COOP, 'orders'))
      .filter(o => String(o.payout_hash ?? '').toLowerCase() === payout.payment_hash)
    expect(chainOrders).toHaveLength(payout.order_ids.length)
    expect(chainOrders.every(o => o.payout_status === 'pending')).toBe(true)
    const order_hash = chainOrders[0].hash

    expect(await refusalOf('marketplace', 'closepayout', { order_hash }), 'закрытие заказа до подтверждения кассира').toContain('MARKETPLACE_PAYOUT_NOT_PAID')
    expect(await refusalOf('marketplace', 'releasepay', { order_hash }), 'возврат заказа без отказа кассира').toContain('MARKETPLACE_PAYOUT_NOT_DECLINED')
    expect(await refusalOf('marketplace', 'sendpayout', { payout_hash: payout.payment_hash }), 'повторная отправка пакета').toContain('MARKETPLACE_PAYOUT_NOT_OPEN')
    expect(await refusalOf('marketplace', 'sendpayout', { payout_hash: randomHash() }), 'отправка пакета, которого нет').toContain('MARKETPLACE_PAYOUT_NOT_FOUND')
    expect(await refusalOf('marketplace', 'addpayout', { payout_hash: payout.payment_hash, order_hash }), 'повторное включение заказа').toContain('MARKETPLACE_PAYOUT_ALREADY_STARTED')
    expect(await refusalOf('marketplace', 'addpayout', { payout_hash: randomHash(), order_hash }), 'включение заказа во второй пакет').toContain('MARKETPLACE_PAYOUT_ALREADY_STARTED')

    // Отказы ничего не изменили: пакет в прежнем состоянии.
    expect(await chainBatch(payout.payment_hash)).toMatchObject({ status: 'sent', orders: before.orders, amount: before.amount })
  }, 120_000)

  it(caseName('mkt.payouts.side.12', 'решение кассира по платежу, которого в gateway нет, — отказ с кодом'), async () => {
    const outcome_hash = randomHash()
    expect(await refusalOf('gateway', 'outcomplete', { outcome_hash }), 'подтверждение').toContain('GATEWAY_OUTCOME_NOT_FOUND')
    expect(await refusalOf('gateway', 'outdecline', { outcome_hash, reason: 'нет такого платежа' }), 'отказ').toContain('GATEWAY_OUTCOME_NOT_FOUND')
  }, 60_000)

  it(caseName('mkt.payouts.side.07', 'кассир отказал — заказы возвращаются и попадают в одну выплату следующих суток'), async () => {
    // Отказ по всем первым выплатам — одной транзакцией в первой половине суток
    // стенда: заказы возвращаются в одни сутки и попадают в один пакет следующих.
    await untilFirstHalfOfStandDay()
    await transact(COOP_SIGNER, firstPayouts.map(p => ({
      account: 'gateway',
      name: 'outdecline',
      data: { coopname: COOP, outcome_hash: p.payment_hash, reason: 'Неверные реквизиты' },
    })))
    const declinedIds = firstPayouts.map(p => p.id)
    const declined: any[] = await waitFor(async () => {
      const list = (await payoutsOf()).filter(p => declinedIds.includes(p.id))
      return list.every(p => p.status === 'DECLINED') ? list : null
    }, { timeoutMs: 60_000, intervalMs: 2_000, label: 'выплаты отклонены' })
    for (const p of declined)
      expect(p.decline_reason).toBe('Неверные реквизиты')

    // Заказы возвращены, строки отклонённых пакетов стёрты: история в памяти контракта не копится.
    await waitFor(async () => {
      for (const p of firstPayouts) {
        if (await chainBatch(p.payment_hash))
          return null
      }
      return true
    }, { timeoutMs: 90_000, intervalMs: 3_000, label: 'строки отклонённых пакетов стёрты из цепи' })

    merged = await waitFor(async () => {
      const list = await payoutsWithOrders('PENDING', declinedIds)
      // Статус PENDING выплата получает по разбору блока, платёж кассиру
      // приложение заводит следующим шагом — ждём и его.
      return list.find(p => orderIds.every(id => p.order_ids.includes(id)) && p.core_payment_id) ?? null
    }, { timeoutMs: BATCH_WAIT_MS, intervalMs: 5_000, label: 'оба заказа — в одной выплате следующих суток, платёж кассиру заведён' })
    expect(firstPayouts.map(p => p.payment_hash)).not.toContain(merged.payment_hash)
    expect(merged.core_payment_id, 'платёж кассиру заведён').toBeTruthy()
    expect(await payoutsWithOrders('PENDING', declinedIds), 'заказы набора — в одной выплате').toHaveLength(1)
    // Удержанный долг второй раз не удерживается: сумма новой выплаты — снова принятые стоимости её заказов.
    const d = await gql<any>(board, DETAIL, { id: merged.id })
    const acceptedTotal = (d.marketplaceGetOutgoingPayment.orders as any[]).reduce((sum, o) => sum + amount(o.accepted_cost), 0)
    expect(amount(merged.amount) + amount(merged.withheld_amount)).toBeCloseTo(acceptedTotal, 4)
  }, BATCH_WAIT_MS + 300_000)

  it(caseName('mkt.payouts.happy.02', 'кассир подтвердил перевод — выплата оплачена, заказы больше не ждут выплаты'), async () => {
    await cashierPaid(merged.core_payment_id)
    const paid = await waitFor(async () => {
      const p = (await payoutsOf()).find(x => x.id === merged.id)
      return p?.status === 'COMPLETED' ? p : null
    }, { timeoutMs: 90_000, intervalMs: 3_000, label: 'выплата подтверждена кассиром' })
    expect(paid.status).toBe('COMPLETED')

    // Заказы закрыты (Дт 76 / Кт 51 на заказ), строка оплаченного пакета стёрта из цепи.
    await waitFor(async () => ((await chainBatch(merged.payment_hash)) ? null : true),
      { timeoutMs: 90_000, intervalMs: 3_000, label: 'строка оплаченного пакета стёрта из цепи' })
    const stillPending = (await tableRows<any>('marketplace', COOP, 'orders'))
      .filter(o => String(o.payout_hash ?? '').toLowerCase() === merged.payment_hash && o.payout_status === 'pending')
    expect(stillPending, 'заказы пакета больше не ждут выплаты').toEqual([])
    expect(await refusalOf('gateway', 'outcomplete', { outcome_hash: merged.payment_hash }), 'повторное подтверждение оплаченного платежа').toContain('GATEWAY_OUTCOME_NOT_FOUND')

    // Следующие сутки новой выплаты с этими заказами не дают: обязательство закрыто.
    // timing: schedule — проверка отсутствия: ждём две сутки стенда и смотрим, что обход не завёл новую выплату
    await new Promise(r => setTimeout(r, 2 * 60_000))
    const again = (await payoutsOf()).filter(p => p.id !== merged.id && p.status !== 'DECLINED' && p.order_ids.some((id: string) => orderIds.includes(id)))
    expect(again).toEqual([])
  }, 420_000)

  it(caseName('mkt.payouts.side.16', 'полное и смешанное удержание гарантийного долга: выплата не удаляется, удержание видно сразу и после смены суток'), async () => {
    const honey = await pickOffer(supplier.account, KRG, 'Мёд цветочный')
    const honeyPrice = amount(honey.price_per_unit)

    // Создаём признанный гарантийный долг ≥ 1 кг мёда (600 ₽).
    const admittedDebt = await createAdmittedDebt(honey, 1)
    expect(admittedDebt).toBeGreaterThanOrEqual(honeyPrice - 0.0001)
    const afterAdmitBucket = standDayBucket()

    // ── Часть А: чистый день с полным удержанием долга (2 кг картофеля = 90 ₽ < 600 ₽) ──
    const fullDebtQty = 2
    const fullDebtCost = fullDebtQty * potatoPrice
    const fullDebtOrderId = await createOrderForOffer(potato.id, fullDebtQty)

    // Ждём новых суток стенда, чтобы приёмка мёда для возврата осталась в прошлом окне.
    const fullDebtBucket = await untilFirstHalfOfStandDay(afterAdmitBucket + 1)
    await acceptToCoop({ supplier, operator, orderId: fullDebtOrderId, factQuantity: fullDebtQty, factUnitPrice: potatoPrice })

    // Сразу после приёмки запись НЕ удалена: поставщик видит OPEN с amount=0 и withheld=fullDebtCost.
    const debtOpen = await waitFor(async () => {
      const list = await supplierPayouts()
      return list.find(p => p.order_ids.includes(fullDebtOrderId)) ?? null
    }, { timeoutMs: 30_000, intervalMs: 400, label: 'дневная выплата с полным удержанием долга (OPEN)' })
    expect(debtOpen.status).toBe('OPEN')
    expect(amount(debtOpen.amount), 'к переводу 0: заказ целиком покрыт долгом').toBeCloseTo(0, 4)
    expect(amount(debtOpen.withheld_amount), 'удержание в счёт долга видно сразу').toBeCloseTo(fullDebtCost, 4)
    expect(debtOpen.core_payment_id).toBeNull()

    // После смены суток пакет закрывается как COMPLETED без передачи кассиру и остаётся в истории.
    const debtClosed = await waitFor(async () => {
      const list = await supplierPayouts()
      const p = list.find(x => x.id === debtOpen.id)
      return p?.status === 'COMPLETED' ? p : null
    }, { timeoutMs: BATCH_WAIT_MS, intervalMs: 3_000, label: 'полностью удержанная выплата закрыта как COMPLETED' })
    expect(amount(debtClosed.amount)).toBeCloseTo(0, 4)
    expect(amount(debtClosed.withheld_amount)).toBeCloseTo(fullDebtCost, 4)
    expect(debtClosed.core_payment_id, 'кассиру нулевой платёж не передаётся').toBeNull()
    expect(await gatewayOutcomes(debtClosed.payment_hash), 'в gateway нулевого платежа нет').toEqual([])

    const debtDetail = (await gql<any>(board, DETAIL, { id: debtClosed.id })).marketplaceGetOutgoingPayment
    expect(debtDetail.orders.map((o: any) => o.id)).toContain(fullDebtOrderId)
    expect(debtDetail.core_payment).toBeNull()

    // ── Часть Б: смешанный день — заказ 1 полностью в долг + заказ 2 сверх остатка долга ──
    const remDebt = amount((await gql<any>(supplierToken, SUPPLIER_SUMMARY)).marketplaceSupplierClaimSummary.admitted_debt)
    expect(remDebt).toBeGreaterThan(fullDebtCost)

    const mixedAQty = 2
    const mixedACost = mixedAQty * potatoPrice
    const mixedBQty = Math.ceil((remDebt - mixedACost) / honeyPrice) + 1
    const mixedBCost = mixedBQty * honeyPrice
    const expectedTransfer = mixedBCost - (remDebt - mixedACost)
    expect(expectedTransfer).toBeGreaterThan(0)

    await ensureShareFunds(member.account, mixedACost + mixedBCost + 2_000, memberToken)
    const mixedAId = await createOrderForOffer(potato.id, mixedAQty)
    const mixedBId = await createOrderForOffer(honey.id, mixedBQty)

    const mixedBucket = await untilFirstHalfOfStandDay(Math.max(fullDebtBucket + 2, standDayBucket()))
    await acceptToCoop({ supplier, operator, orderId: mixedAId, factQuantity: mixedAQty, factUnitPrice: potatoPrice })
    const mixedOpenA = await waitFor(async () => {
      const list = await supplierPayouts()
      return list.find(p => p.order_ids.includes(mixedAId)) ?? null
    }, { timeoutMs: 30_000, intervalMs: 400, label: 'смешанный день: первый заказ в долг (OPEN)' })
    expect(mixedOpenA.status).toBe('OPEN')
    expect(amount(mixedOpenA.amount)).toBeCloseTo(0, 4)
    expect(amount(mixedOpenA.withheld_amount)).toBeCloseTo(mixedACost, 4)

    await acceptToCoop({ supplier, operator, orderId: mixedBId, factQuantity: mixedBQty, factUnitPrice: honeyPrice })
    const mixedSameDay = standDayBucket() === mixedBucket
    const mixedOpenB = await waitFor(async () => {
      const list = await supplierPayouts()
      return list.find(p => p.order_ids.includes(mixedBId)) ?? null
    }, { timeoutMs: 30_000, intervalMs: 1_000, label: 'смешанный день: второй заказ сверх долга (OPEN)' })

    if (mixedSameDay) {
      expect(mixedOpenB.id, 'оба заказа смешанного дня в одной дневной строке').toBe(mixedOpenA.id)
      expect(mixedOpenB.status).toBe('OPEN')
      expect(mixedOpenB.order_ids).toEqual(expect.arrayContaining([mixedAId, mixedBId]))
      expect(amount(mixedOpenB.amount), 'к переводу — сумма сверх остатка долга').toBeCloseTo(expectedTransfer, 4)
      expect(amount(mixedOpenB.withheld_amount), 'удержано — полная сумма долга за оба заказа').toBeCloseTo(remDebt, 4)
      expect(mixedOpenB.core_payment_id).toBeNull()
    }

    // После смены суток выплата с переводом поступает кассиру, удержание не затирается дельтой.
    const mixedPending = await waitFor(async () => {
      const list = await payoutsWithOrders('PENDING', [], [mixedBId])
      const p = list.find(x => x.order_ids.includes(mixedBId) && x.core_payment_id)
      return p ?? null
    }, { timeoutMs: BATCH_WAIT_MS, intervalMs: 5_000, label: 'смешанный день передан кассиру (PENDING)' })

    const mixedDetail = (await gql<any>(board, DETAIL, { id: mixedPending.id })).marketplaceGetOutgoingPayment
    expect(mixedDetail.core_payment.quantity).toBeCloseTo(expectedTransfer, 4)
    if (mixedSameDay) {
      expect(mixedPending.id).toBe(mixedOpenA.id)
      expect(mixedDetail.orders.map((o: any) => o.id)).toEqual(expect.arrayContaining([mixedAId, mixedBId]))
      expect(amount(mixedPending.withheld_amount), 'дельта цепи не затёрла удержание полностью погашенного заказа').toBeCloseTo(remDebt, 4)
    }

    // Подтверждаем перевод кассиром и проверяем, что долг поставщика полностью закрыт.
    await cashierPaid(mixedPending.core_payment_id)
    await waitFor(async () => {
      const p = (await payoutsOf()).find(x => x.id === mixedPending.id)
      return p?.status === 'COMPLETED' ? p : null
    }, { timeoutMs: 90_000, intervalMs: 3_000, label: 'выплата смешанного дня подтверждена кассиром' })
    const debtFinal = amount((await gql<any>(supplierToken, SUPPLIER_SUMMARY)).marketplaceSupplierClaimSummary.admitted_debt)
    expect(debtFinal, 'признанный долг поставщика полностью погашен').toBeCloseTo(0, 4)
  }, BATCH_WAIT_MS * 3 + 300_000)
})

describe('выплаты поставщикам: разворот выплаты', () => {
  beforeAll(async () => {
    board = await tokenOf(CHAIRMAN)
  })

  it(caseName('mkt.payouts.side.02', 'выплаты с таким идентификатором нет — ответ null без ошибки'), async () => {
    const r = await gqlRaw<any>(board, DETAIL, { id: crypto.randomUUID() })
    expect(r.errors).toEqual([])
    expect(r.data.marketplaceGetOutgoingPayment).toBeNull()
  })
})
