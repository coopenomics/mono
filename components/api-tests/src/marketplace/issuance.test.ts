/**
 * Выдача имущества пайщику (реестр marketplace.issuance, level backend) —
 * снаружи, через API стенда.
 *
 * Первый набор ведёт один заказ поставщика по всей выдаче с остановкой на
 * каждом этапе: заказано 4, привезли 3 по цене прибытия ниже цены заказа,
 * выдано 2 ещё дешевле. На каждом этапе проверяется, что чужой пайщик,
 * лишнее количество, цена выше потолка и подменённая подпись отбиваются
 * сервером, а итог закрытия — остаток кооперативу, уценка, счётчики
 * предложения — виден через API.
 *
 * Второй набор — бандл из двух заказов, в котором заявления подписаны не к
 * своим заказам: сбой одной позиции не прерывает остальные, бандл не
 * принимается, пока не поданы все.
 *
 * Решения совета по выдаче на стенде принимает робот (boot: robot-preset) —
 * поэтому акт к подписи приходит в ответе на подпись заявления.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { CHAIRMAN, COOP, ROLES, amount, caseName, ensureShareFunds, gqlGateway as gql, gqlGatewayError as gqlError, gqlGateway, signDocument, tokenOf, waitFor } from '../core'
import type { Who } from '../core'
import { KRG, SAGA_FIELDS, getOrder, historyOfProcess, pickOffer, sagaOf } from './flow'
import {
  CLOSE,
  CREATE_BUNDLE,
  FINALIZE,
  SIGN_ACT,
  actPayload,
  aggregateAsInput,
  bundleInput,
  bundlePayloads,
  closeAggregate,
  createBundle,
  finalizeInput,
  inventoryOfOrder,
  money,
  offerCounters,
  prepareReceivedOrder,
  price2,
  signStatement,
  sumQty,
} from './issuance.helpers'
import type { OfferCounters, PreparedOrder } from './issuance.helpers'

const OFFER_NAME = 'Мёд цветочный'

const STATEMENT_PAYLOAD = `query($d:MarketplaceIssuanceOrderInput!){
  marketplaceIssuanceStatementPayload(data:$d){ full_title html hash meta binary }
}`
const SIGN_STATEMENT = `mutation($d:MarketplaceSignIssuanceStatementInput!){
  marketplaceSignIssuanceStatement(data:$d){ ${SAGA_FIELDS} }
}`
const FIX_FACT = `mutation($d:MarketplaceFixIssuanceFactInput!){
  marketplaceFixIssuanceFact(data:$d){ saga{ id stage } }
}`
const ACT_PAYLOAD = `query($d:MarketplaceIssuanceOrderInput!){
  marketplaceIssuanceActPayload(data:$d){ full_title html hash meta binary }
}`
const DOCUMENTS = `query($d: GetDocumentsInput!){ getDocuments(data:$d){ totalCount items {
  registry_hash
  statement { documentAggregate { document { meta } } }
  decision { documentAggregate { document { meta } } }
  acts { documentAggregate { document { meta } } }
} } }`
const CLOSE_WITH_FACT = `mutation($d:MarketplaceSignIssuanceActInput!){
  marketplaceCloseIssuance(data:$d){ id order_id stage fact{ actual_quantity actual_unit_price fact_cost } }
}`

let member: Who
let stranger: Who
let supplier: Who
let operator: Who
let memberToken = ''
let strangerToken = ''
let operatorToken = ''
let chairmanToken = ''
let offer: { id: string, product_name: string, price_per_unit: string }
let orderPrice = 0
/** Заказ первого набора: его невыданный остаток идёт в докладку третьего. */
let orderA: PreparedOrder | null = null

beforeAll(async () => {
  member = ROLES.member()
  stranger = ROLES.otherMember()
  supplier = ROLES.supplier()
  operator = ROLES.branchChairman()
  memberToken = await tokenOf(member)
  strangerToken = await tokenOf(stranger)
  operatorToken = await tokenOf(operator)
  chairmanToken = await tokenOf(CHAIRMAN)
  offer = await pickOffer(supplier.account, undefined, OFFER_NAME)
  orderPrice = amount(offer.price_per_unit)
  // Заказы файла (4 + 2 + 2 единицы и докладка из остатка) с запасом на взнос.
  await ensureShareFunds(member.account, orderPrice * 10 * 2, memberToken)
}, 300_000)

describe('выдача одного заказа по этапам: заказано 4, привезли 3, выдано 1', () => {
  const ORDERED = 4
  const RECEIVED = 3
  const ISSUED = 1
  let arrival = 0
  let issuePrice = 0
  let order: PreparedOrder
  let proposalId = ''
  let sagaId = ''
  let countersBefore: OfferCounters
  let countersAfter: OfferCounters

  beforeAll(async () => {
    arrival = price2(orderPrice * 0.9)
    issuePrice = price2(orderPrice * 0.8)
    order = await prepareReceivedOrder({
      member,
      supplier,
      operator,
      offerId: offer.id,
      quantity: ORDERED,
      receivedQuantity: RECEIVED,
      arrivalPrice: arrival,
    })
    orderA = order
  }, 300_000)

  it(caseName('mkt.iss.side.03', 'к выдаче больше принятого на склад — отказ, сага не рождается'), async () => {
    const err = await gqlError(operatorToken, CREATE_BUNDLE, bundleInput(member.account, [
      { order_id: order.orderId, actual_quantity: RECEIVED + 1, actual_unit_price: money(arrival) },
    ]))
    expect(err?.code, 'выдать больше принятого нельзя').toBe('MARKETPLACE_ISSUANCE_QUANTITY_EXCEEDS_RECEIVED')

    const fix = await gqlError(operatorToken, FIX_FACT, {
      d: { order_id: order.orderId, actual_quantity: RECEIVED + 1, actual_unit_price: money(arrival) },
    })
    expect(fix?.code, 'и отдельной фиксацией факта у стойки тоже').toBe('MARKETPLACE_ISSUANCE_QUANTITY_EXCEEDS_RECEIVED')

    expect(await sagaOf(memberToken, order.orderId), 'после отказа хода выдачи по заказу нет').toBeNull()
  })

  it(caseName('mkt.iss.side.48', 'цена выдачи выше цены прибытия — отказ; снижение принимается'), async () => {
    // Цена прибытия ниже цены заказа: потолок — именно цена прибытия.
    const between = price2((arrival + orderPrice) / 2)
    expect(between, 'между ценой прибытия и ценой заказа есть зазор').toBeGreaterThan(arrival)

    for (const price of [between, orderPrice]) {
      const err = await gqlError(operatorToken, CREATE_BUNDLE, bundleInput(member.account, [
        { order_id: order.orderId, actual_quantity: ISSUED, actual_unit_price: money(price) },
      ]))
      expect(err?.code, `цена ${price} выше цены прибытия ${arrival} — цену при выдаче можно только снизить`).toBe('MARKETPLACE_ISSUANCE_PRICE_ABOVE_CEILING')
    }
    expect(await sagaOf(memberToken, order.orderId), 'заявление не формируется, хода выдачи нет').toBeNull()

    proposalId = await createBundle(operatorToken, member.account, [
      { order_id: order.orderId, actual_quantity: ISSUED, actual_unit_price: money(issuePrice) },
    ])
    const saga = await sagaOf(memberToken, order.orderId)
    expect(saga?.stage, 'сниженная цена принята — ход выдачи начат').toBe('FACT_FIXED')
    sagaId = saga.id
  })

  it(caseName('mkt.iss.side.02', 'заявление по чужому заказу другой пайщик не получает и не подписывает'), async () => {
    const own = await gql<any>(memberToken, STATEMENT_PAYLOAD, { d: { order_id: order.orderId } })
    const statement = own.marketplaceIssuanceStatementPayload

    const read = await gqlError(strangerToken, STATEMENT_PAYLOAD, { d: { order_id: order.orderId } })
    expect(read?.code, 'заявление чужого заказа не выдаётся').toBe('KIT_RIGHT_SCOPE_OWN')

    const signedByStranger = await signDocument(stranger.wif, statement, stranger.account, 1)
    const sign = await gqlError(strangerToken, SIGN_STATEMENT, { d: { order_id: order.orderId, signed_statement: signedByStranger } })
    expect(sign?.code, 'подпись чужого пайщика не двигает выдачу').toBe('KIT_RIGHT_SCOPE_OWN')

    const bundle = await gqlError(strangerToken, FINALIZE, finalizeInput(proposalId, [{ order_hash: order.orderHash, signed_statement: signedByStranger }]))
    expect(bundle?.code, 'бандл подписывает только его адресат').toBe('KIT_RIGHT_SCOPE_OWN')

    const saga = await sagaOf(memberToken, order.orderId)
    expect(saga.stage, 'на цепь ничего не ушло — ход выдачи на том же этапе').toBe('FACT_FIXED')
    expect(saga.decision_id, 'повестки совета нет').toBeNull()
  })

  it(caseName('mkt.iss.happy.40', 'робот совета решает у стойки — акт к подписи в ответе на подпись заявления'), async () => {
    const payloads = await bundlePayloads(memberToken, proposalId)
    expect(payloads.convert, 'факт не больше заказа — заявления на доплату нет').toBeNull()
    const statement = payloads.statements.get(order.orderHash)
    expect(statement, 'заявление по заказу бандла пришло к подписи').toBeTruthy()

    const d = await gql<any>(memberToken, FINALIZE, finalizeInput(proposalId, [
      { order_hash: order.orderHash, signed_statement: await signStatement(member, statement) },
    ]))
    const res = d.marketplaceFinalizeStockIssuance
    expect(res.proposal.status).toBe('ACCEPTED')
    const saga = res.sagas.find((s: any) => s.order_id === order.orderId)
    expect(saga.id, 'ход выдачи тот же, что начат у стойки').toBe(sagaId)
    expect(saga.decision_id, 'номер решения совета дочитан').toBeTruthy()
    expect(saga.decision_mode, 'решение принял робот').toBe('ROBOT')
    expect(saga.stage, 'обратный вызов совета довёл выдачу до акта в том же ответе').toBe('DECISION_AUTHORIZED')
    expect(saga.awaits_member_signature, 'пайщик сразу подписывает акт').toBe(true)

    const act = await actPayload(memberToken, order.orderId)
    expect(act.hash, 'акт к подписи отдаётся без второго нажатия').toBeTruthy()

    // sov.rob.happy.91: робота позвал Стол заказов по номеру решения сразу
    // после повестки, а событие повестки пришло следом — запись журнала по
    // решению одна, решение доведено до протокола.
    // Журнал — у приложения «Робот совета» (@voskhod/autoboard): операцию
    // отвечает его подграф, поэтому запрос идёт через шлюз узла.
    const j = await gqlGateway<any>(chairmanToken, `query($o:PaginationInput){ autoboardJournal(options:$o){ items{ decision_id decision_type stage } } }`,
      { o: { page: 1, limit: 100, sortOrder: 'DESC' } })
    const entries = (j.autoboardJournal.items as any[]).filter(e => Number(e.decision_id) === Number(saga.decision_id))
    expect(entries.map(e => e.decision_type), 'по решению одна запись журнала робота').toEqual(['mktissue'])
    expect(['EXECUTED', 'CLOSED', 'AWAITING_PROTOCOL']).toContain(entries[0].stage)
  })

  it(caseName('mkt.iss.side.06', 'акт по чужому заказу — отказ доступа, выдача не двигается'), async () => {
    const act = await actPayload(memberToken, order.orderId)

    const read = await gqlError(strangerToken, ACT_PAYLOAD, { d: { order_id: order.orderId } })
    expect(read?.code, 'акт чужого заказа не выдаётся').toBe('KIT_RIGHT_SCOPE_OWN')

    const signed = await signDocument(stranger.wif, act, stranger.account, 1)
    const sign = await gqlError(strangerToken, SIGN_ACT, { d: { order_id: order.orderId, signed_act: signed } })
    expect(sign?.code, 'акт не адресован этому пайщику').toBe('KIT_RIGHT_SCOPE_OWN')

    expect((await sagaOf(memberToken, order.orderId)).stage, 'на цепь ничего не ушло').toBe('DECISION_AUTHORIZED')
  })

  it(caseName('mkt.iss.side.05', 'повторная фиксация факта по заказу, выдача которого идёт, — отказ, вторая сага не рождается'), async () => {
    const fix = await gqlError(operatorToken, FIX_FACT, {
      d: { order_id: order.orderId, actual_quantity: 1, actual_unit_price: money(issuePrice) },
    })
    expect(fix?.code, 'заказ уже в выдаче — факт заново не фиксируется').toBe('MARKETPLACE_ISSUANCE_WRONG_ORDER_STATUS')

    const bundle = await gqlError(operatorToken, CREATE_BUNDLE, bundleInput(member.account, [
      { order_id: order.orderId, actual_quantity: 1, actual_unit_price: money(issuePrice) },
    ]))
    expect(bundle?.code, 'и в новый бандл заказ не берётся').toBe('MARKETPLACE_STOCK_PROPOSAL_ORDER_NOT_READY')

    const saga = await sagaOf(memberToken, order.orderId)
    expect(saga.id, 'ход выдачи прежний').toBe(sagaId)
    expect(saga.stage).toBe('DECISION_AUTHORIZED')
  })

  it(caseName('mkt.iss.side.43', 'закрывающий акт без подписи заказчика, с подменённой или без подписи оператора — отказ'), async () => {
    const act = await actPayload(memberToken, order.orderId)
    const signed = await gql<any>(memberToken, SIGN_ACT, { d: { order_id: order.orderId, signed_act: await signDocument(member.wif, act, member.account, 1) } })
    expect(signed.marketplaceSignIssuanceAct.stage, 'заказчик подписал акт — ход за оператором').toBe('ACT1_SIGNED')

    const agg = await closeAggregate(operatorToken, order.orderId)

    // Оператор подписал акт первой подписью, мимо подписи заказчика.
    const withoutMember = await signDocument(operator.wif, agg.rawDocument, operator.account, 1)
    const lost = await gqlError(operatorToken, CLOSE, { d: { order_id: order.orderId, signed_act: withoutMember } })
    expect(lost?.code, 'подпись заказчика утеряна').toBe('MARKETPLACE_ACT_CUSTOMER_SIGNATURE_LOST')

    // Подпись заказчика подменена подписью оператора.
    const proper = await signDocument(operator.wif, agg.rawDocument, operator.account, 2, [agg.document])
    const forged = {
      ...proper,
      signatures: proper.signatures.map((s: any) => (s.signer === member.account
        ? { ...s, signature: proper.signatures.find((o: any) => o.signer === operator.account).signature }
        : s)),
    }
    const replaced = await gqlError(operatorToken, CLOSE, { d: { order_id: order.orderId, signed_act: forged } })
    expect(replaced?.code, 'подпись заказчика подменена').toBe('MARKETPLACE_ACT_CUSTOMER_SIGNATURE_LOST')

    // Акт заказчика как есть — закрывающей подписи нет.
    const noOperator = await gqlError(operatorToken, CLOSE, { d: { order_id: order.orderId, signed_act: aggregateAsInput(agg.document) } })
    expect(noOperator?.code, 'без своей подписи оператор выдачу не закрывает').toBe('MARKETPLACE_ACT_CLOSE_WRONG_OPERATOR')

    expect((await sagaOf(memberToken, order.orderId)).stage, 'выдача не закрыта').toBe('ACT1_SIGNED')
  })

  it(caseName('mkt.iss.side.04', 'заказчик забрал не всё — невыданное уходит в остаток кооператива, к оплате только выданное'), async () => {
    countersBefore = await offerCounters(chairmanToken, offer.id)
    const agg = await closeAggregate(operatorToken, order.orderId)
    const closingAct = await signDocument(operator.wif, agg.rawDocument, operator.account, 2, [agg.document])
    const d = await gql<any>(operatorToken, CLOSE_WITH_FACT, { d: { order_id: order.orderId, signed_act: closingAct } })
    countersAfter = await offerCounters(chairmanToken, offer.id)
    const closed = d.marketplaceCloseIssuance
    expect(closed.stage).toBe('CLOSED')
    expect(Number(closed.fact.actual_quantity)).toBe(ISSUED)
    expect(amount(closed.fact.fact_cost), 'к оплате — только выданное по цене выдачи').toBeCloseTo(ISSUED * issuePrice, 4)

    // mkt.iss.side.05: повтор закрытия — no-op, ход выдачи читается и после
    // закрытия (до 25.09.2026 повтор получал «выдача не начата», а ход — null).
    const again = await gql<any>(operatorToken, CLOSE_WITH_FACT, { d: { order_id: order.orderId, signed_act: closingAct } })
    expect(again.marketplaceCloseIssuance.stage).toBe('CLOSED')
    expect((await sagaOf(memberToken, order.orderId))?.stage).toBe('CLOSED')

    const rows = await inventoryOfOrder(operatorToken, order.orderId)
    expect(sumQty(rows, r => r.status === 'ISSUED'), 'выдано ровно зафиксированное').toBe(ISSUED)
    expect(sumQty(rows, r => r.ownership === 'COOP' && r.status !== 'ISSUED'), 'невыданное — в обезличенном остатке кооператива').toBe(RECEIVED - ISSUED)
    expect(sumQty(rows, r => r.ownership === 'ORDER' && r.status !== 'ISSUED'), 'за заказчиком на складе ничего не осталось').toBe(0)
  })

  it(caseName('mkt.iss.side.45', 'заказ поставщика: выбывает принятое кооперативом, недопоставка возвращается в свободное'), async () => {
    expect(countersAfter, 'закрытие выдачи прошло').toBeTruthy()
    expect(countersAfter.consumed - countersBefore.consumed, 'из предложения выбывает принятое кооперативом').toBeCloseTo(RECEIVED, 6)
    expect(countersBefore.blocked - countersAfter.blocked, 'заблокированное заказом снято целиком').toBeCloseTo(ORDERED, 6)
    // Снятое с блокировки сверх принятого — недопоставка — не выбывает, а
    // возвращается поставщику в свободное; у безлимитного предложения
    // свободное не считается, и возврат виден только по снятой блокировке.
    const back = (countersBefore.blocked - countersAfter.blocked) - (countersAfter.consumed - countersBefore.consumed)
    expect(back, 'непривезённое возвращается поставщику, а не выбывает').toBeCloseTo(ORDERED - RECEIVED, 6)
    expect(countersAfter.available - countersBefore.available, 'свободное предложения').toBeCloseTo(countersBefore.unlimited ? 0 : ORDERED - RECEIVED, 6)
  })

  it(caseName('mkt.iss.side.49', 'выдано дешевле цены прибытия — разница по выданному уходит уценкой'), async () => {
    const rows = await historyOfProcess(chairmanToken, order.orderHash)
    const loss = rows.filter(r => r.action === 'apply' && r.operationCode === 'o.mkt.loss')
    const total = loss.reduce((s, r) => s + amount(r.quantity), 0)
    expect(total, 'уценка — стоимость прибытия выданного минус сумма выдачи').toBeCloseTo(ISSUED * (arrival - issuePrice), 2)
  })

  it(caseName('mkt.iss.docs.01', 'документы заказа — один пакет; совет видит все, заказчик и поставщик — только свои документы'), async () => {
    // Номер шаблона документа в агрегате пакета.
    const registryOf = (part: any): number => Number(part?.documentAggregate?.document?.meta?.registry_id)
    const registries = (pkg: any): number[] => [
      registryOf(pkg.statement),
      registryOf(pkg.decision),
      ...(pkg.acts as any[]).map(registryOf),
    ].filter(n => n > 0).sort((a, b) => a - b)
    const packageOf = async (token: string, username: string) =>
      (await gql<any>(token, DOCUMENTS, { d: { username, filter: { package: order.orderHash.toUpperCase() }, type: 'newsubmitted', page: 1, limit: 20 } })).getDocuments
    // Совет: пакет целиком. Реестр наполняется из действий цепи после разбора
    // блока — позже ответа мутации; ждём пакет с протоколом и обоими актами.
    const council = await waitFor(async () => {
      const found = await packageOf(chairmanToken, COOP)
      const first = found.items?.[0]
      return first?.decision && (first.acts?.length ?? 0) >= 2 ? found : null
    }, { timeoutMs: 120_000, intervalMs: 2_000, label: 'пакет документов заказа в реестре' })
    // До 17.11.2026 оба акта публиковались заявлениями под хэшем заказа: в
    // реестре стояли три пакета, и протокол совета был прикреплён к каждому.
    expect(council.totalCount, 'под хэшем заказа — один пакет, а не по пакету на документ').toBe(1)
    expect(registryOf(council.items[0].statement), 'главный документ — заявление о возврате паевого взноса имуществом').toBe(1113)
    expect(registries(council.items[0]), 'совету — заявление, протокол, акт приёмки и акт выдачи').toEqual([1104, 1113, 1114, 1115])

    // Заказчик: своё заявление, протокол по нему и подписанный им акт выдачи;
    // акт приёмки — документ поставщика и кооператива, заказчику не выдаётся.
    const mine = await packageOf(memberToken, member.account)
    expect(mine.totalCount).toBe(1)
    expect(registries(mine.items[0]), 'заказчику — без акта приёмки поставщика').toEqual([1113, 1114, 1115])

    // Поставщик: тот же пакет, но только с подписанным им актом приёмки — без
    // заявления, протокола и акта выдачи заказчика. Отдельного экземпляра акта
    // в цепи нет: пакет один, состав выдаёт узел по правам.
    const supplierPkg = await packageOf(await tokenOf(supplier), supplier.account)
    expect(supplierPkg.totalCount, 'поставщик видит пакет заказа, где подписал акт').toBe(1)
    expect(supplierPkg.items[0].statement, 'заявление заказчика поставщику не выдаётся').toBeNull()
    expect(supplierPkg.items[0].decision, 'протокол совета поставщику не выдаётся').toBeNull()
    expect(registries(supplierPkg.items[0]), 'поставщику — только его акт приёмки').toEqual([1104])
    expect(supplierPkg.items[0].registry_hash, 'пакет открывается по ключу реестра').toBeTruthy()

    // Посторонний пайщик пакета не получает.
    expect((await packageOf(strangerToken, stranger.account)).totalCount, 'постороннему пакет не выдаётся').toBe(0)
  })
})

describe('бандл из двух заказов: негодная строка отвергает бандл целиком', () => {
  const PROPOSALS = 'query($d:MarketplaceListStockProposalsInput){ marketplaceListStockProposals(data:$d){ id member_account } }'

  it(caseName('mkt.iss.side.53', 'у одной строки бандла цена выше потолка — бандл не сохраняется, ходов выдачи нет ни по одной строке'), async () => {
    const good = await prepareReceivedOrder({ member, supplier, operator, offerId: offer.id, quantity: 1, receivedQuantity: 1, arrivalPrice: price2(orderPrice * 0.9) })
    const bad = await prepareReceivedOrder({ member, supplier, operator, offerId: offer.id, quantity: 1, receivedQuantity: 1, arrivalPrice: price2(orderPrice * 0.9) })
    const before = (await gql<any>(operatorToken, PROPOSALS, { d: { braname: KRG } })).marketplaceListStockProposals.length

    const err = await gqlError(operatorToken, CREATE_BUNDLE, bundleInput(member.account, [
      { order_id: good.orderId, actual_quantity: 1, actual_unit_price: money(price2(orderPrice * 0.9)) },
      { order_id: bad.orderId, actual_quantity: 1, actual_unit_price: money(orderPrice) },
    ]))
    expect(err?.code).toBe('MARKETPLACE_ISSUANCE_PRICE_ABOVE_CEILING')

    expect(await sagaOf(memberToken, good.orderId), 'по годной строке ход выдачи не начат').toBeNull()
    expect(await sagaOf(memberToken, bad.orderId)).toBeNull()
    const after = (await gql<any>(operatorToken, PROPOSALS, { d: { braname: KRG } })).marketplaceListStockProposals.length
    expect(after, 'пустого бандла не осталось').toBe(before)
  }, 600_000)
})

describe('бандл из двух заказов: сбой позиции не прерывает остальные', () => {
  let b1: PreparedOrder
  let b2: PreparedOrder
  let proposalId = ''
  const statements = new Map<string, any>()

  beforeAll(async () => {
    b1 = await prepareReceivedOrder({ member, supplier, operator, offerId: offer.id, quantity: 2, receivedQuantity: 2, arrivalPrice: orderPrice })
    b2 = await prepareReceivedOrder({ member, supplier, operator, offerId: offer.id, quantity: 2, receivedQuantity: 2, arrivalPrice: orderPrice })
    proposalId = await createBundle(operatorToken, member.account, [
      { order_id: b1.orderId, actual_quantity: 2, actual_unit_price: money(orderPrice) },
      { order_id: b2.orderId, actual_quantity: 2, actual_unit_price: money(orderPrice) },
    ])
    const p = await bundlePayloads(memberToken, proposalId)
    statements.set(b1.orderHash, await signStatement(member, p.statements.get(b1.orderHash)))
    statements.set(b2.orderHash, await signStatement(member, p.statements.get(b2.orderHash)))
  }, 600_000)

  it(caseName('mkt.iss.side.54', 'несколько позиций не приняты — одна ошибка после всех с числом и названиями, бандл не принят'), async () => {
    // Заявления перепутаны местами: каждое подписано к чужому заказу.
    const err = await gqlError(memberToken, FINALIZE, finalizeInput(proposalId, [
      { order_hash: b1.orderHash, signed_statement: statements.get(b2.orderHash) },
      { order_hash: b2.orderHash, signed_statement: statements.get(b1.orderHash) },
    ]))
    expect(err?.code, 'по нескольким сбоям — одна сводная ошибка').toBe('MARKETPLACE_STOCK_PROPOSAL_PARTIAL_SUBMIT_FAILURE')
    expect(err?.message, 'в ошибке — число несостоявшихся позиций').toContain('2')
    expect(err?.message, 'и их названия').toContain(offer.product_name)
    for (const o of [b1, b2])
      expect((await sagaOf(memberToken, o.orderId)).stage, 'ни одно заявление не ушло').toBe('FACT_FIXED')
  })

  it(caseName('mkt.iss.side.54', 'сбой первой позиции не прерывает вторую; бандл принимается, когда поданы все, саги в порядке бандла'), async () => {
    const err = await gqlError(memberToken, FINALIZE, finalizeInput(proposalId, [
      { order_hash: b1.orderHash, signed_statement: statements.get(b2.orderHash) },
      { order_hash: b2.orderHash, signed_statement: statements.get(b2.orderHash) },
    ]))
    expect(err?.code, 'одна несостоявшаяся позиция — её собственная ошибка').toBe('MARKETPLACE_STATEMENT_WRONG_ORDER')
    expect((await sagaOf(memberToken, b1.orderId)).stage, 'позиция со сбоем не подана').toBe('FACT_FIXED')
    expect((await sagaOf(memberToken, b2.orderId)).stage, 'вторая позиция подана, хотя первая упала').not.toBe('FACT_FIXED')

    // Бандл не принят: повторная подпись того же бандла возможна.
    const d = await gql<any>(memberToken, FINALIZE, finalizeInput(proposalId, [
      { order_hash: b1.orderHash, signed_statement: statements.get(b1.orderHash) },
      { order_hash: b2.orderHash, signed_statement: statements.get(b2.orderHash) },
    ]))
    const res = d.marketplaceFinalizeStockIssuance
    expect(res.proposal.status, 'поданы все — бандл принят').toBe('ACCEPTED')
    expect(res.order_ids, 'заказы — в порядке бандла').toEqual([b1.orderId, b2.orderId])
    expect(res.sagas.map((s: any) => s.order_id), 'саги — в порядке бандла').toEqual([b1.orderId, b2.orderId])
  })

  it(caseName('mkt.iss.side.49', 'выдача по цене прибытия — уценки нет'), async () => {
    for (const o of [b1, b2]) {
      const act = await actPayload(memberToken, o.orderId)
      await gql(memberToken, SIGN_ACT, { d: { order_id: o.orderId, signed_act: await signDocument(member.wif, act, member.account, 1) } })
      const agg = await closeAggregate(operatorToken, o.orderId)
      const d = await gql<any>(operatorToken, CLOSE, {
        d: { order_id: o.orderId, signed_act: await signDocument(operator.wif, agg.rawDocument, operator.account, 2, [agg.document]) },
      })
      expect(d.marketplaceCloseIssuance.stage).toBe('CLOSED')
      const rows = await historyOfProcess(chairmanToken, o.orderHash)
      expect(rows.filter(r => r.operationCode === 'o.mkt.loss'), 'цена выдачи равна цене прибытия — уценки нет').toEqual([])
    }
  })
})

describe('заказ из остатка кооператива: зарезервировано 2, выдано 1', () => {
  const RESERVED = 2
  const ISSUED = 1
  let stockOfferId = ''
  let stockOrderId = ''
  let before: OfferCounters
  let after: OfferCounters

  beforeAll(async () => {
    expect(orderA, 'остаток даёт выдача первого набора').toBeTruthy()
    const free = (await inventoryOfOrder(operatorToken, orderA!.orderId))
      .filter(r => r.ownership === 'COOP' && r.status !== 'ISSUED' && !r.published_offer_id && !r.reserved_order_id)
    expect(sumQty(free, () => true), 'в обезличенном остатке — невыданное по заказу').toBe(RESERVED)

    const pub = await gql<any>(operatorToken, `mutation($d:MarketplacePublishStockInput!){
      marketplacePublishStock(data:$d){ id price_per_unit }
    }`, { d: { inventory_ids: free.map(r => r.id) } })
    stockOfferId = pub.marketplacePublishStock[0].id

    // Докладка со склада: заказ из остатка рождается на подписи пайщика.
    const prep = await gql<any>(operatorToken, `query($d:MarketplaceStockIssuancePrepareInput!){
      marketplaceStockIssuancePayloads(data:$d){ offer_id order_hash package_id quantity }
    }`, { d: { braname: KRG, member_account: member.account, items: [{ offer_id: stockOfferId, quantity: RESERVED }] } })
    const bundle = await gql<any>(operatorToken, CREATE_BUNDLE, {
      d: {
        braname: KRG,
        member_account: member.account,
        items: (prep.marketplaceStockIssuancePayloads as any[]).map(l => ({ offer_id: l.offer_id, order_hash: l.order_hash, package_id: l.package_id, quantity: l.quantity })),
      },
    })
    const proposalId = bundle.marketplaceCreateStockProposal.id
    const payloads = await bundlePayloads(memberToken, proposalId)
    const lines = []
    for (const [hash, statement] of payloads.statements) lines.push({ order_hash: hash, signed_statement: await signStatement(member, statement) })
    const fin = await gql<any>(memberToken, FINALIZE, {
      d: {
        proposal_id: proposalId,
        order_lines: lines,
        signed_convert: payloads.convert ? await signDocument(member.wif, payloads.convert.document, member.account, 1) : null,
      },
    })
    stockOrderId = fin.marketplaceFinalizeStockIssuance.order_ids[0]
    expect(fin.marketplaceFinalizeStockIssuance.sagas[0].stage, 'совет решил у стойки').toBe('DECISION_AUTHORIZED')

    // Пайщик забирает не всё: оператор снимает выдачу после решения совета и
    // фиксирует меньший факт — заказ из остатка готов к выдаче снова.
    const cancelled = await gql<any>(operatorToken, 'mutation($d:MarketplaceIssuanceOrderInput!){ marketplaceCancelIssuance(data:$d){ id stage } }', { d: { order_id: stockOrderId } })
    expect(cancelled.marketplaceCancelIssuance.stage).toBe('CANCELLED')
    const stockOrder = await getOrder(memberToken, stockOrderId)
    expect(stockOrder.status, 'снятая выдача вернула заказ к готовности').toBe('READY_TO_RECEIVE')
    const fixed = await gql<any>(operatorToken, `mutation($d:MarketplaceFixIssuanceFactInput!){
      marketplaceFixIssuanceFact(data:$d){ saga{ id stage } statement{ full_title html hash meta binary } }
    }`, { d: { order_id: stockOrderId, actual_quantity: ISSUED, actual_unit_price: stockOrder.price_per_unit } })
    const submitted = await gql<any>(memberToken, SIGN_STATEMENT, {
      d: { order_id: stockOrderId, signed_statement: await signStatement(member, fixed.marketplaceFixIssuanceFact.statement) },
    })
    expect(submitted.marketplaceSignIssuanceStatement.stage, 'совет решил у стойки').toBe('DECISION_AUTHORIZED')
    const act = await actPayload(memberToken, stockOrderId)
    await gql(memberToken, SIGN_ACT, { d: { order_id: stockOrderId, signed_act: await signDocument(member.wif, act, member.account, 1) } })

    before = await offerCounters(chairmanToken, stockOfferId)
    const agg = await closeAggregate(operatorToken, stockOrderId)
    const closed = await gql<any>(operatorToken, CLOSE, {
      d: { order_id: stockOrderId, signed_act: await signDocument(operator.wif, agg.rawDocument, operator.account, 2, [agg.document]) },
    })
    expect(closed.marketplaceCloseIssuance.stage).toBe('CLOSED')
    after = await offerCounters(chairmanToken, stockOfferId)
  }, 600_000)

  it(caseName('mkt.iss.side.46', 'выданное из резерва выбывает, освобождённый резерв снова свободен в том же предложении'), async () => {
    expect(after.consumed - before.consumed, 'выданное становится выданным').toBeCloseTo(ISSUED, 6)
    expect(after.available - before.available, 'освобождённый резерв — снова в свободном').toBeCloseTo(RESERVED - ISSUED, 6)
    expect(before.blocked - after.blocked, 'резерв заказа снят целиком').toBeCloseTo(RESERVED, 6)

    const rows = await inventoryOfOrder(operatorToken, orderA!.orderId)
    const released = rows.filter(r => r.published_offer_id === stockOfferId && !r.reserved_order_id && r.status !== 'ISSUED')
    expect(sumQty(released, () => true), 'освобождённое осталось опубликованным в том же предложении').toBe(RESERVED - ISSUED)
  })
})
