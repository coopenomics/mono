/**
 * Отказ от получения снаружи (п. 4.4.5 Положения ЦПП «Стол заказов», задача
 * 99D-39; test-registry/marketplace.supply.yaml, mkt.supply.side.61…63):
 * показ удержания пайщику, отказ оператора по сроку хранения, отказ от части
 * у стойки. Деньги проводит цепь — их проверяет boot-набор
 * marketplace-refusal-at-branch; здесь — то, что видит клиент API: суммы
 * показа, коды отказов, количество заказа после частичного отказа.
 *
 * Заказчица — ekaterina, оператор участка krg — его председатель, поставщик —
 * sidorov (безлимитное предложение мёда витрины стенда).
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { ROLES, caseName, ensureShareFunds, gqlGateway as gql, gqlGatewayError as gqlError, tokenOf } from '../core'
import type { Who } from '../core'
import { KRG, acceptToCoop, getOrder, pickOffer, placeOrder } from './flow'

const QUOTE = 'query($i:MarketplaceCancelOrderInput!){ marketplaceOrderRefusalQuote(input:$i){ retained returned free } }'
const READY = 'mutation($d:MarketplaceReadyIssueInput!){ marketplaceReadyIssue(data:$d){ id status storage_hours storage_until } }'
const REFUSE_AT_BRANCH = 'mutation($d:MarketplaceRefuseOrderAtBranchInput!){ marketplaceRefuseOrderAtBranch(data:$d){ order{ id status } } }'
const PART_QUOTE = 'query($d:MarketplaceRefuseOrderPartInput!){ marketplacePartRefusalQuote(data:$d){ retained returned free remain_quantity remain_cost } }'
const REFUSE_PART = 'mutation($d:MarketplaceRefuseOrderPartInput!){ marketplaceRefuseOrderPart(data:$d){ order{ id status quantity total_cost } quote{ retained returned } } }'

const QTY = 4

let member: Who
let other: Who
let supplier: Who
let operator: Who
let mt: string
let ot: string
let opt: string
let offerId = ''
let unitPrice = 0

/** Свежий заказ пайщицы, принятый кооперативом целиком. */
async function acceptedOrder(): Promise<string> {
  const { orderId } = await placeOrder({ who: member, offerId, quantity: QTY })
  await acceptToCoop({ supplier, operator, orderId, factQuantity: QTY, factUnitPrice: unitPrice })
  return orderId
}

/** Заказ, имущество по которому ждёт на участке выдачи. */
async function orderAtBranch(): Promise<any> {
  const orderId = await acceptedOrder()
  const r = await gql<any>(opt, READY, { d: { order_id: orderId } })
  return r.marketplaceReadyIssue
}

/** Половина суммы вниз до копейки — правило удержания контракта. */
function half(value: string): number {
  return Math.floor(Number.parseFloat(value) * 10_000 / 2) / 10_000
}

beforeAll(async () => {
  member = ROLES.member()
  other = ROLES.otherMember()
  supplier = ROLES.supplier()
  operator = ROLES.branchChairman()
  mt = await tokenOf(member)
  ot = await tokenOf(other)
  opt = await tokenOf(operator)
  const offer = await pickOffer(supplier.account, KRG, 'Мёд цветочный')
  offerId = offer.id
  unitPrice = Number.parseFloat(String(offer.price_per_unit))
  await ensureShareFunds(member.account, QTY * unitPrice * 4, mt)
}, 180_000)

describe('отказ от получения — показ удержания и действия оператора участка', () => {
  it(caseName('mkt.supply.side.61', 'после принятия в работу показ удержания — половина стоимости и обеспечительной части; чужой заказ — отказ'), async () => {
    const orderId = await acceptedOrder()
    const order = await getOrder(mt, orderId)
    const q = (await gql<any>(mt, QUOTE, { i: { order_id: orderId } })).marketplaceOrderRefusalQuote
    expect(q.free).toBe(false)
    const expected = half(order.total_cost) + half(order.membership_fee ?? '0')
    expect(Number.parseFloat(q.retained)).toBeCloseTo(expected, 4)
    expect(Number.parseFloat(q.retained) + Number.parseFloat(q.returned)).toBeCloseTo(
      Number.parseFloat(order.total_cost) + Number.parseFloat(order.membership_fee ?? '0'),
      4,
    )

    const err = await gqlError(ot, QUOTE, { i: { order_id: orderId } })
    expect(err, 'чужой заказ — показа нет').not.toBeNull()
  })

  it(caseName('mkt.supply.side.62', 'срок хранения не истёк — оператор не может объявить отказ, заказ ждёт пайщика'), async () => {
    const ready = await orderAtBranch()
    expect(ready.status).toBe('READY_TO_RECEIVE')
    expect(ready.storage_hours).toBeGreaterThan(0)
    expect(new Date(ready.storage_until).getTime()).toBeGreaterThan(Date.now())

    const err = await gqlError(opt, REFUSE_AT_BRANCH, { d: { order_id: ready.id } })
    expect(err?.code).toBe('MARKETPLACE_ORDER_STORAGE_NOT_EXPIRED')
    expect((await getOrder(mt, ready.id)).status).toBe('READY_TO_RECEIVE')

    const foreign = await gqlError(mt, REFUSE_AT_BRANCH, { d: { order_id: ready.id } })
    expect(foreign, 'пайщик не оператор участка — отказ').not.toBeNull()
  })

  it(caseName('mkt.supply.side.63', 'отказ от части у стойки: показ сумм, заказ уменьшается; отказ от всего количества — отказ'), async () => {
    const ready = await orderAtBranch()

    const whole = await gqlError(opt, PART_QUOTE, { d: { order_id: ready.id, quantity: QTY } })
    expect(whole?.code).toBe('MARKETPLACE_REFUSE_PART_WHOLE')

    const q = (await gql<any>(opt, PART_QUOTE, { d: { order_id: ready.id, quantity: 1 } })).marketplacePartRefusalQuote
    expect(q.remain_quantity).toBe(QTY - 1)

    const r = (await gql<any>(opt, REFUSE_PART, { d: { order_id: ready.id, quantity: 1 } })).marketplaceRefuseOrderPart
    expect(r.order.status).toBe('READY_TO_RECEIVE')
    expect(Number(r.order.quantity)).toBe(QTY - 1)
    expect(r.order.total_cost).toBe(q.remain_cost)
    expect(r.quote.retained).toBe(q.retained)

    const byMember = await gqlError(mt, REFUSE_PART, { d: { order_id: ready.id, quantity: 1 } })
    expect(byMember, 'пайщик сам частичный отказ не оформляет').not.toBeNull()
  })
})
