/**
 * Отказ от получения снаружи (п. 4.4.5 Положения ЦПП «Стол заказов», задача
 * 99D-39; test-registry/marketplace.supply.yaml, mkt.supply.side.61…63, 65, 66):
 * показ удержания пайщику, отказ оператора по сроку хранения, отказ от части
 * у стойки. Деньги проводит цепь — их проверяет boot-набор
 * marketplace-refusal-at-branch; здесь — то, что видит клиент API: суммы
 * показа, коды отказов, количество заказа после частичного отказа.
 *
 * Заказчица — ekaterina, оператор участка krg — его председатель, поставщик —
 * sidorov (безлимитное предложение мёда витрины стенда).
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { CHAIRMAN, ROLES, caseName, ensureShareFunds, gqlGateway as gql, gqlGatewayError as gqlError, tokenOf } from '../core'
import type { Who } from '../core'
import { KRG, acceptToCoop, getOrder, pickOffer, placeOrder } from './flow'
import { freshSupplier } from './offer.helpers'

const QUOTE = 'query($i:MarketplaceCancelOrderInput!){ marketplaceOrderRefusalQuote(input:$i){ retained returned free } }'
const READY = 'mutation($d:MarketplaceReadyIssueInput!){ marketplaceReadyIssue(data:$d){ id status storage_hours storage_until } }'
const REFUSE_AT_BRANCH = 'mutation($d:MarketplaceRefuseOrderAtBranchInput!){ marketplaceRefuseOrderAtBranch(data:$d){ order{ id status } } }'
const PART_QUOTE = 'query($d:MarketplaceRefuseOrderPartInput!){ marketplacePartRefusalQuote(data:$d){ retained returned free remain_quantity remain_cost } }'
const CANCEL = 'mutation($i:MarketplaceCancelOrderInput!){ marketplaceCancelOrder(input:$i){ order{ id status } } }'
const CREATE_OFFER = 'mutation($i:MarketplaceCreateOfferInput!){ marketplaceCreateOffer(input:$i){ id status } }'
const APPROVE = 'mutation($i:MarketplaceApproveOfferInput!){ marketplaceApproveOffer(input:$i){ id status storage_hours } }'
const SET_TERMS = 'mutation($i:MarketplaceSetOfferWarrantyInput!){ marketplaceSetOfferWarranty(input:$i){ id storage_hours } }'
const REFUSE_PART = 'mutation($d:MarketplaceRefuseOrderPartInput!){ marketplaceRefuseOrderPart(data:$d){ order{ id status quantity total_cost } quote{ retained returned } } }'

const QTY = 4

let member: Who
let other: Who
let supplier: Who
let operator: Who
let mt: string
let ot: string
let opt: string
let st: string
let ct: string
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
  st = await tokenOf(supplier)
  ct = await tokenOf(CHAIRMAN)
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

  it(caseName('mkt.supply.side.65', 'пайщик отказывается от заказа после принятия в работу и на участке выдачи — заказ отменён'), async () => {
    const accepted = await acceptedOrder()
    const r1 = await gql<any>(mt, CANCEL, { i: { order_id: accepted } })
    expect(r1.marketplaceCancelOrder.order.status).toBe('CANCELLED_BY_ORDERER')

    const ready = await orderAtBranch()
    const r2 = await gql<any>(mt, CANCEL, { i: { order_id: ready.id } })
    expect(r2.marketplaceCancelOrder.order.status, 'на участке выдачи отказ открыт (п. 4.4.5)').toBe('CANCELLED_BY_ORDERER')
  })

  it(caseName('mkt.supply.side.66', 'модератор задаёт срок хранения при одобрении и правке; ноль часов — отказ; заказ фиксирует срок карточки'), async () => {
    // Свой поставщик: у поставщика засева лимит «10 предложений в час» выбран
    // засевом и соседними наборами, когда наборы идут сразу после засева (C28-111).
    const own = await freshSupplier('mkstor')
    const created = await gql<any>(own.token, CREATE_OFFER, {
      i: {
        category_id: 1,
        product_name: `Тест срока хранения ${Date.now()}`,
        description: 'Предложение внешнего слоя тестов',
        price_per_unit: '1.00',
        unit_of_measure: 'KG',
        unlimited_flag: true,
        shelf_life_days: 30,
        delivery_points: [{ braname: KRG, min_supply_volume: 1 }],
      },
    })
    const id = created.marketplaceCreateOffer.id as string

    const zero = await gqlError(ct, APPROVE, { i: { offer_id: id, warranty_days: 3, storage_hours: 0 } })
    expect(zero, 'ноль часов хранения — отказ').not.toBeNull()

    const approved = (await gql<any>(ct, APPROVE, { i: { offer_id: id, warranty_days: 3, storage_hours: 48 } })).marketplaceApproveOffer
    expect(approved.storage_hours).toBe(48)

    const edited = (await gql<any>(ct, SET_TERMS, { i: { offer_id: id, warranty_days: 5, storage_hours: 12 } })).marketplaceSetOfferWarranty
    expect(edited.storage_hours).toBe(12)
    const keep = (await gql<any>(ct, SET_TERMS, { i: { offer_id: id, warranty_days: 6 } })).marketplaceSetOfferWarranty
    expect(keep.storage_hours, 'правка без срока хранения его не меняет').toBe(12)

    const { orderId } = await placeOrder({ who: member, offerId: id, quantity: 1 })
    const order = (await gql<any>(mt, 'query($i:MarketplaceGetOrderInput!){ marketplaceGetOrder(input:$i){ storage_hours storage_until } }', { i: { order_id: orderId } })).marketplaceGetOrder
    expect(order.storage_hours, 'заказ фиксирует срок карточки').toBe(12)
    expect(order.storage_until, 'до объявления готовности срок не идёт').toBeNull()
    await gql(mt, CANCEL, { i: { order_id: orderId } })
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
