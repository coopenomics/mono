/**
 * Контрактный уровень, живая цепь: отказ от получения на участке выдачи
 * (п. 4.4.5 Положения ЦПП «Стол заказов», задача 99D-39; реестр
 * marketplace.supply — mkt.supply.side.55…60).
 *
 *   • side.55 — удержание при отказе ровно половина: до 99D-39 ставка 50
 *     делилась на шкалу HUNDR_PERCENTS (миллион), и удерживалось 0,005 %.
 *   • side.56 — отказ целиком, когда имущество ждёт на участке выдачи
 *     (readyrecv): удержание 50 % стоимости и обеспечительной части.
 *   • side.57 — отказ от части у стойки (`refusepart`): заказ уменьшается,
 *     по отказанной части удерживается половина, статус не меняется.
 *   • side.58 — отказ от всего количества действием отказа от части
 *     отклоняется: для этого есть отказ целиком.
 *   • side.59 — отказ от части до поступления на участок выдачи отклоняется.
 *   • side.60 — отказ от части оформляет только оператор участка выдачи.
 *
 * Действия идут в цепь от имени кооператива напрямую — так их отправляет
 * сервер приложения; правила до цепи проверяют тесты сервера. Каждый
 * сценарий ведёт свежий заказ. Требует стенда после `reboot:extra` с
 * сид-фазами docs-harness и контракта marketplace с действием `refusepart`.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { MarketContract } from 'cooptypes'
import Blockchain from '../blockchain'
import config from '../configs'
import { acceptToCoop, pickOffer, placeOrder } from './marketplace/orderFlow'
import {
  CHAIRMAN,
  COOP,
  amount,
  ensureShareFunds,
  fromState,
  loginAs,
  sumOf,
  unitAsset,
  waitForChainOrder,
  waitForOps,
} from './marketplace/chainHelpers'

const bc = new Blockchain(config.network, config.private_keys)

const BRANAME = 'krg'
const QTY = 4
const TX = { blocksBehind: 3, expireSeconds: 30 }
const CONTRACT = MarketContract.contractName.production

const sidorov = fromState('sidorov')
const ekaterina = fromState('ekaterina')
const chairkrg = fromState('chairkrg')

let chairmanToken = ''
let sidorovToken = ''
let ekaterinaToken = ''
let chairkrgToken = ''

let offerId = ''
let unitPrice = 0
let unitOfMeasure = ''

/** Действие от имени кооператива напрямую в цепь — в обход сервера приложения. */
function actAsCoop(name: string, data: Record<string, unknown>) {
  return bc.api.transact({
    actions: [{ account: CONTRACT, name, authorization: [{ actor: COOP, permission: 'active' }], data }],
  }, TX)
}

/** Свежий заказ пайщицы, принятый кооперативом целиком. */
async function acceptedOrder(): Promise<{ orderHash: string }> {
  await ensureShareFunds(ekaterina.account, QTY * unitPrice * 2, ekaterinaToken)
  const { orderId, orderHash } = await placeOrder({
    token: ekaterinaToken,
    who: ekaterina,
    offerId,
    quantity: QTY,
    braname: BRANAME,
  })
  await acceptToCoop({
    supplierToken: sidorovToken,
    supplier: sidorov,
    operatorToken: chairkrgToken,
    operator: chairkrg,
    orderId,
    braname: BRANAME,
    factQuantity: QTY,
    factUnitPrice: unitPrice,
  })
  await waitForChainOrder(orderHash, r => r?.status === 'acceptcoop', 'принят кооперативом')
  return { orderHash }
}

/** Заказ, имущество по которому ждёт на участке выдачи (readyrecv). */
async function orderAtBranch(): Promise<{ orderHash: string, row: any }> {
  const { orderHash } = await acceptedOrder()
  await actAsCoop('readyissue', { coopname: COOP, signer: chairkrg.account, order_hash: orderHash })
  const row = await waitForChainOrder(orderHash, r => r?.status === 'readyrecv', 'готов к выдаче')
  return { orderHash, row }
}

function chainMessage(e: any): string {
  return String(e?.json?.error?.details?.[0]?.message ?? e?.message ?? e)
}

describe('стол заказов — отказ от получения на участке выдачи (contract, живая цепь)', () => {
  beforeAll(async () => {
    await bc.update_pass_instance()
    chairmanToken = await loginAs(CHAIRMAN)
    sidorovToken = await loginAs(sidorov)
    ekaterinaToken = await loginAs(ekaterina)
    chairkrgToken = await loginAs(chairkrg)

    const offer = await pickOffer(chairmanToken, sidorov.account, BRANAME, 'Мёд цветочный')
    offerId = offer.id
    unitPrice = amount(offer.price_per_unit)
    unitOfMeasure = offer.unit_of_measure
  }, 180_000)

  it('mkt.supply.side.55 + side.56: отказ целиком на участке выдачи — удерживается ровно половина стоимости и обеспечительной части', async () => {
    const { orderHash, row } = await orderAtBranch()
    const total = amount(row.total_cost)
    const fee = amount(row.membership_fee)

    await actAsCoop('cancelorder', { coopname: COOP, orderer: ekaterina.account, order_hash: orderHash })

    const ops = await waitForOps(chairmanToken, orderHash, ['o.mkt.penal', 'o.mkt.unlock'])
    expect(sumOf(ops, 'o.mkt.penal'), 'удержание — половина стоимости заказа, не 0,005 %').toBeCloseTo(Math.floor(total * 100 / 2) / 100, 2)
    expect(sumOf(ops, 'o.mkt.penal') + sumOf(ops, 'o.mkt.unlock'), 'стоимость делится на удержание и возврат без остатка').toBeCloseTo(total, 2)
    if (fee > 0) {
      const toDue = sumOf(ops, 'o.mkt.todue')
      expect(toDue, 'половина обеспечительной части — к списанию').toBeCloseTo(Math.floor(fee * 100 / 2) / 100, 2)
    }
  }, 600_000)

  it('mkt.supply.side.57: отказ от части у стойки — заказ уменьшается, по отказанной части удерживается половина', async () => {
    const { orderHash, row } = await orderAtBranch()
    const refused = 1

    await actAsCoop('refusepart', {
      coopname: COOP,
      signer: chairkrg.account,
      order_hash: orderHash,
      quantity: unitAsset(unitOfMeasure, refused),
    })

    const after = await waitForChainOrder(orderHash, r => r !== null && amount(r.quantity) === QTY - refused, 'заказ уменьшен')
    expect(after.status, 'статус не меняется: остальное выдаётся обычным порядком').toBe('readyrecv')
    const partCost = amount(row.total_cost) - amount(after.total_cost)
    expect(partCost, 'стоимость отказанной части — цена единицы').toBeCloseTo(unitPrice * refused, 2)

    const ops = await waitForOps(chairmanToken, orderHash, ['o.mkt.penal'])
    expect(sumOf(ops, 'o.mkt.penal'), 'удержание — половина стоимости отказанной части').toBeCloseTo(Math.floor(partCost * 100 / 2) / 100, 2)
  }, 600_000)

  it('mkt.supply.side.58: отказ от всего количества действием отказа от части — отклоняется', async () => {
    const { orderHash } = await orderAtBranch()
    const err = await actAsCoop('refusepart', {
      coopname: COOP,
      signer: chairkrg.account,
      order_hash: orderHash,
      quantity: unitAsset(unitOfMeasure, QTY),
    }).catch((e: unknown) => e)
    expect(chainMessage(err)).toContain('MARKETPLACE_REFUSE_PART_WHOLE')
  }, 600_000)

  it('mkt.supply.side.59: отказ от части до поступления на участок выдачи — отклоняется', async () => {
    const { orderHash } = await acceptedOrder()
    const err = await actAsCoop('refusepart', {
      coopname: COOP,
      signer: chairkrg.account,
      order_hash: orderHash,
      quantity: unitAsset(unitOfMeasure, 1),
    }).catch((e: unknown) => e)
    expect(chainMessage(err)).toContain('MARKETPLACE_REFUSE_PART_STATUS')
  }, 600_000)

  it('mkt.supply.side.60: отказ от части оформляет только оператор участка выдачи', async () => {
    const { orderHash } = await orderAtBranch()
    const err = await actAsCoop('refusepart', {
      coopname: COOP,
      signer: ekaterina.account,
      order_hash: orderHash,
      quantity: unitAsset(unitOfMeasure, 1),
    }).catch((e: unknown) => e)
    expect(chainMessage(err)).toContain('MARKETPLACE_REFUSE_PART_SIGNER')
  }, 600_000)
})
