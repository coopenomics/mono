/**
 * Отказ от получения по истечении срока хранения на участке выдачи — снаружи,
 * через API, цепь и почту (п. 4.4.5 Положения ЦПП «Стол заказов», задача
 * 99D-39; test-registry/marketplace.supply.yaml, mkt.supply.side.64).
 *
 * Срок хранения — сутки по умолчанию, считается от объявления готовности. В
 * настоящем времени его не дождаться, поэтому набор ходит только в фазе
 * сжатого времени (scripts/blackbox/stack.sh keu, сутки стенда — минута);
 * без переменной BLACKBOX_STAND_MONTH_SECONDS он пропускается целиком.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { ROLES, caseName, ensureShareFunds, gqlGateway as gql, gqlGatewayError as gqlError, latestMail, tokenOf, waitFor } from '../core'
import type { Who } from '../core'
import { KRG, acceptToCoop, getOrder, pickOffer, placeOrder } from './flow'

const COMPRESSED = (Number(process.env.BLACKBOX_STAND_MONTH_SECONDS) || 0) > 0

const READY = 'mutation($d:MarketplaceReadyIssueInput!){ marketplaceReadyIssue(data:$d){ id status storage_until } }'
const REFUSE_AT_BRANCH = 'mutation($d:MarketplaceRefuseOrderAtBranchInput!){ marketplaceRefuseOrderAtBranch(data:$d){ order{ id status last_status_reason } tx_hash } }'
const QTY = 2

let member: Who
let supplier: Who
let operator: Who
let mt: string
let opt: string

describe.skipIf(!COMPRESSED)('отказ от получения по сроку хранения — сжатое время стенда', () => {
  beforeAll(async () => {
    member = ROLES.member()
    supplier = ROLES.supplier()
    operator = ROLES.branchChairman()
    mt = await tokenOf(member)
    opt = await tokenOf(operator)
  }, 120_000)

  it(caseName('mkt.supply.side.64', 'срок хранения истёк — оператор объявляет отказ, заказ отменён, пайщику письмо с удержанием и возвратом'), async () => {
    const offer = await pickOffer(supplier.account, KRG, 'Мёд цветочный')
    const price = Number.parseFloat(String(offer.price_per_unit))
    await ensureShareFunds(member.account, QTY * price * 3, mt)
    const { orderId } = await placeOrder({ who: member, offerId: offer.id, quantity: QTY })
    await acceptToCoop({ supplier, operator, orderId, factQuantity: QTY, factUnitPrice: price })

    const ready = (await gql<any>(opt, READY, { d: { order_id: orderId } })).marketplaceReadyIssue
    expect(ready.status).toBe('READY_TO_RECEIVE')
    const until = new Date(ready.storage_until).getTime()

    const early = await gqlError(opt, REFUSE_AT_BRANCH, { d: { order_id: orderId } })
    expect(early?.code, 'до истечения срока отказ за пайщика закрыт').toBe('MARKETPLACE_ORDER_STORAGE_NOT_EXPIRED')

    // Срок на сжатой шкале — около минуты: ждём его и повторяем.
    const refused = await waitFor(async () => {
      if (Date.now() < until)
        return null
      const r = await gql<any>(opt, REFUSE_AT_BRANCH, { d: { order_id: orderId } })
      return r.marketplaceRefuseOrderAtBranch
    }, { timeoutMs: Math.max(180_000, until - Date.now() + 60_000), intervalMs: 3_000 })

    expect(refused.order.status).toBe('CANCELLED_BY_ORDERER')
    expect(refused.order.last_status_reason).toContain('срок хранения')
    expect((await getOrder(mt, orderId)).status).toBe('CANCELLED_BY_ORDERER')

    const mail = await latestMail(member.email, 'оформил отказ от получения', 120_000)
    expect(mail, 'пайщику направлено письмо об отказе с суммами').toBeTruthy()

    const again = await gqlError(opt, REFUSE_AT_BRANCH, { d: { order_id: orderId } })
    expect(again, 'повторный отказ по отменённому заказу закрыт').not.toBeNull()
  }, 600_000)
})
