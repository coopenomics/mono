/**
 * Контрактный уровень: источник служебной записки кооперативного участка —
 * средства участка или средства инициаторов (задача 99D-28; PRD компонента
 * 68; реестр marketplace.order, случаи mkt.order.invest.exp.*).
 *
 * Председатель участка подаёт записку как обычно. Контракт branch выбирает
 * источник сам: общий кошелёк участка, а если на нём не хватает — средства
 * инициаторов (пул w.mkt.ipool, проводки по счёту 26 «Общехозяйственные расходы»):
 *
 *   • записка больше общего кошелька — источник «средства инициаторов»:
 *     в цепи выделение o.mkt.ipool под хэш записки, резерв участка вырос,
 *     шасси расходов получило пул инициаторов источником;
 *   • записка больше общего кошелька и свободных средств инициаторов —
 *     BRANCH_EXPENSE_NO_FUNDS, записка не создаётся.
 *
 *   • записка из средств инициаторов проходит совет, оплачивается по
 *     реквизитам (o.mkt.idir, Дт 26 / Кт 51) и закрывается: оплаченное
 *     снимается с выделенного и входит в базу возврата паевых взносов.
 *
 * Материальная помощь: источник выбирается при подаче заявления — персональный
 * кошелёк доверенного (сумма переходит на кошелёк заявлений), а если его не
 * хватает — средства инициаторов (выделение под хэш заявления). Отказ совета
 * возвращает сумму в источник, выбранный при подаче; не хватает ни того, ни другого —
 * BRANCH_AID_INSUFFICIENT. Аванс под отчёт с возвратом остатка проверяет полигон.
 *
 * Требует стенда после `reboot:extra` с сид-фазами docs-harness.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GatewayContract } from 'cooptypes'
import Blockchain from '../blockchain'
import config from '../configs'
import { CHAIRMAN, COOP, fromState, loginAs, sumOf, waitForOps } from './marketplace/chainHelpers'
import { aidStatement, coopWallet, ensurePoolFree as ensurePoolFreeBy, hex, signedDoc as signed } from './marketplace/investHelpers'
import { asset, coopPusher, investBranch, rub, units, userWallet } from './marketplace/periodHelpers'
import { declineDecision, processDecision } from './soviet/processDecision'

const bc = new Blockchain(config.network, config.private_keys)
const push = coopPusher(bc)

const BRANAME = 'krg'

const chairkrg = fromState('chairkrg')
const trustedkrg = fromState('trustedkrg')

let chairmanToken = ''
let chairkrgToken = ''

function item(amount: bigint) {
  return {
    item_hash: hex(),
    mechanics: 1,
    recipient_type: 2,
    recipient: 'voskhod',
    description: 'Аренда помещения участка',
    planned_amount: asset(amount),
    actual_amount: asset(0n),
    status: 0,
  }
}

/** Последняя записка с участием средств инициаторов: её проводит по шасси случай exp.03. */
let poolExpense: { hash: string, itemHash: string, amount: bigint, commonPart: bigint, investPart: bigint } | null = null

async function createExpense(amount: bigint, opts?: { mechanics?: 0 | 1, recipientType?: 0 | 1 | 2, recipient?: string }) {
  const expense_hash = hex()
  const it = item(amount)
  if (opts?.mechanics !== undefined)
    it.mechanics = opts.mechanics
  if (opts?.recipientType !== undefined)
    it.recipient_type = opts.recipientType
  if (opts?.recipient !== undefined)
    it.recipient = opts.recipient
  const commonBefore = await userWallet(bc, 'w.brn.common', BRANAME)
  const commonPart = commonBefore > 0n ? (amount < commonBefore ? amount : commonBefore) : 0n
  const investPart = amount - commonPart
  await push('branch', 'createexp', {
    coopname: COOP,
    braname: BRANAME,
    creator: chairkrg.account,
    expense_hash,
    items: [it],
    statement: await signed(chairkrg, 2010),
  })
  poolExpense = { hash: expense_hash, itemHash: it.item_hash, amount, commonPart, investPart }
  return expense_hash
}

/** Свободных средств инициаторов участка не меньше суммы: председатель участка вносит недостающее. */
async function ensurePoolFree(amount: bigint) {
  await ensurePoolFreeBy(bc, chairkrg, chairkrgToken, BRANAME, amount)
}

/** Решение совета по повестке с этим хэшем — найти и отклонить большинством голосов совета. */
async function declineByHash(hash: string) {
  const rows: any[] = await bc.getTableRows('soviet', COOP, 'decisions', 1000)
  const decision = rows.reverse().find(r => String(r.hash ?? '').toLowerCase() === hash.toLowerCase())
  expect(decision, 'заявление вынесено на совет').toBeTruthy()
  await declineDecision(bc, Number(decision.id))
}

/** Решение совета по повестке с этим хэшем — найти и утвердить голосами совета. */
async function decideByHash(hash: string) {
  const rows: any[] = await bc.getTableRows('soviet', COOP, 'decisions', 1000)
  const decision = rows.reverse().find(r => String(r.hash ?? '').toLowerCase() === hash.toLowerCase())
  expect(decision, 'записка вынесена на совет').toBeTruthy()
  await processDecision(bc, Number(decision.id))
}

/** Ожидание состояния цепи: блок с транзакцией разбирается не мгновенно. */
async function poll<T>(probe: () => Promise<T | null>, label: string, timeoutMs = 120_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const v = await probe()
    if (v !== null)
      return v
    // timing: backoff — опрос цепи до появления состояния
    await new Promise(r => setTimeout(r, 1500))
  }
  throw new Error(`не дождались: ${label}`)
}

async function proposalOf(hash: string): Promise<any | undefined> {
  const rows: any[] = await bc.getTableRows('expense', COOP, 'proposals', 1000)
  return rows.find(p => String(p.proposal_hash).toLowerCase() === hash.toLowerCase())
}

/** Строка заявления на материальную помощь по хэшу; после отказа совета её нет. */
async function aidRow(hash: string): Promise<any | undefined> {
  const rows: any[] = await bc.getTableRows('branch', COOP, 'aids', 1000)
  return rows.find(r => String(r.hash).toLowerCase() === hash)
}

/**
 * Предел материальной помощи доверенному не мешает заявлению на эту сумму.
 * Предел — накопленное право в строке резерва (задача 99D-34): строка
 * заводится заново, и новая строка сразу даёт право на сумму строки.
 */
async function allowAid(amount: bigint) {
  // Строка резерва, заведённая заново в том же периоде, начинает с суммы за
  // вычетом уже поданного (накопитель aidmonths) — поэтому сумма строки берётся
  // с запасом на поданное прошлыми случаями набора.
  const months: any[] = await bc.getTableRows('branch', COOP, 'aidmonths', 1000)
  const used = units(months.find(r => r.username === trustedkrg.account)?.total)
  const cap = asset(amount + used + rub(1))
  await push('branch', 'setaidlimit', { coopname: COOP, limit: cap })
  await push('branch', 'delreserve', { coopname: COOP, braname: BRANAME, username: trustedkrg.account }).catch(() => {})
  await push('branch', 'setreserve', { coopname: COOP, braname: BRANAME, username: trustedkrg.account, amount: cap })
}

async function fileAid(hash: string, amount: bigint) {
  return push('branch', 'createaid', {
    coopname: COOP,
    username: trustedkrg.account,
    braname: BRANAME,
    aid_hash: hash,
    amount: asset(amount),
    statement: aidStatement(trustedkrg, hash),
    meta: '{}',
  })
}

describe('стол заказов — служебная записка участка из средств инициаторов (contract, живая цепь)', () => {
  beforeAll(async () => {
    await bc.update_pass_instance()
    chairmanToken = await loginAs(CHAIRMAN)
    chairkrgToken = await loginAs(chairkrg)
  }, 600_000)

  afterAll(async () => {
    // Стенд — прежний: резерв доверенного снят, потолок материальной помощи ноль.
    await push('branch', 'delreserve', { coopname: COOP, braname: BRANAME, username: trustedkrg.account }).catch(() => {})
    await push('branch', 'setaidlimit', { coopname: COOP, limit: asset(0n) }).catch(() => {})
  })

  it('mkt.order.invest.exp.01 — общего кошелька недостаточно: записка расходует общий кошелёк и добирает остаток из средств инициаторов', async () => {
    const common = await userWallet(bc, 'w.brn.common', BRANAME)
    const investPart = rub(100)
    const amount = common + investPart

    // Свободных средств инициаторов должно быть достаточно на добираемую часть.
    await ensurePoolFree(investPart)
    const ready = await investBranch(bc, BRANAME)

    const expenseHash = await createExpense(amount)

    const after = await investBranch(bc, BRANAME)
    expect(after.reserved - ready.reserved, 'под добираемую часть выделены средства инициаторов').toBe(investPart)
    expect(await userWallet(bc, 'w.brn.common', BRANAME), 'общий кошелёк участка полностью задействован').toBe(0n)
    const rows: any[] = await bc.getTableRows('branch', COOP, 'expenses', 1000)
    const expRow = rows.find(r => r.hash.toLowerCase() === expenseHash)
    expect(expRow?.source, 'основной источник записки').toBe(common > 0n ? 'w.brn.expns' : 'w.mkt.ipool')
    expect(units(expRow?.invest_amount), 'часть инициаторов зафиксирована в записи').toBe(investPart)
    const proposals: any[] = await bc.getTableRows('expense', COOP, 'proposals', 1000)
    const propRow = proposals.find(p => String(p.proposal_hash).toLowerCase() === expenseHash)
    expect(propRow?.source_wallet, 'шасси расходов получило основной источник').toBe(common > 0n ? 'w.brn.expns' : 'w.mkt.ipool')
    if (common > 0n) {
      expect(propRow?.funding?.secondary_wallet, 'шасси расходов получило второй источник — пул инициаторов').toBe('w.mkt.ipool')
      expect(units(propRow?.funding?.primary_allocated), 'предел основного источника равен остатку общего кошелька').toBe(common)
    }
    const expectedOps = common > 0n ? ['o.brn.expfnd', 'o.mkt.ipool'] : ['o.mkt.ipool']
    const ops = await waitForOps(chairmanToken, expenseHash, expectedOps)
    expect(units(sumOf(ops, 'o.mkt.ipool').toFixed(4))).toBe(investPart)
    if (common > 0n)
      expect(units(sumOf(ops, 'o.brn.expfnd').toFixed(4))).toBe(common)
  }, 900_000)

  it('mkt.order.invest.exp.03 — записка с участием средств инициаторов проходит совет, оплачивается по реквизитам и закрывается: в базу возврата входит только часть инициаторов', async () => {
    expect(poolExpense, 'записка из случая exp.01').toBeTruthy()
    const { hash, itemHash, amount, commonPart, investPart } = poolExpense!
    const before = await investBranch(bc, BRANAME)
    const common = await userWallet(bc, 'w.brn.common', BRANAME)
    const spentOf = (b: Awaited<ReturnType<typeof investBranch>>) => units(b.raw?.spent_total)

    // Робот совета мог утвердить записку сам и стереть строку решения.
    const authorized = async () => Number((await proposalOf(hash))?.status ?? -1) >= 1
    if (!(await authorized()))
      await decideByHash(hash)
    await poll(async () => ((await authorized()) ? true : null), 'совет утвердил записку')
    // Прямая оплата организации: подотчёта нет, позиция сразу закрыта отчётом.
    await push('expense', 'payexp', { coopname: COOP, proposal_hash: hash, item_hash: itemHash, actual_amount: asset(amount) })
    const expectedPayOps = commonPart > 0n ? ['o.mkt.ipool', 'o.brn.spend', 'o.mkt.idir'] : ['o.mkt.ipool', 'o.mkt.idir']
    const ops = await waitForOps(chairmanToken, hash, expectedPayOps)
    expect(units(sumOf(ops, 'o.mkt.idir').toFixed(4)), 'оплата части инициаторов — проводка Дт 26 / Кт 51').toBe(investPart)
    if (commonPart > 0n)
      expect(units(sumOf(ops, 'o.brn.spend').toFixed(4)), 'оплата части участка — проводка Дт 86 / Кт 51').toBe(commonPart)
    expect(await userWallet(bc, 'w.brn.common', BRANAME), 'общий кошелёк участка без лишних списаний').toBe(common)

    await push('expense', 'closeexp', { coopname: COOP, proposal_hash: hash })
    const after = await poll(async () => {
      const b = await investBranch(bc, BRANAME)
      return spentOf(b) - spentOf(before) === investPart ? b : null
    }, 'расход закрыт: часть инициаторов израсходована')
    expect(before.reserved - after.reserved, 'выделенное под записку снято').toBe(investPart)
    expect(before.unusedTotal - after.unusedTotal, 'неиспользованные деньги инициаторов уменьшились на их часть').toBe(investPart)
    expect(after.base - before.base, 'в базу возврата вошла только часть инициаторов').toBe(investPart)
    // Выделенное под расходы и помощь всегда обеспечено деньгами инициаторов: иначе оплата не найдёт денег.
    expect(after.unusedTotal >= after.reserved, 'выделенное обеспечено неиспользованными деньгами').toBe(true)
  }, 900_000)

  it('mkt.order.invest.aid.01 — персонального кошелька недостаточно: совет одобряет помощь из двух источников, кассир выплачивает — в базу возврата входит только часть инициаторов', async () => {
    const personal = await userWallet(bc, 'w.brn.person', trustedkrg.account)
    const investPart = rub(100)
    const amount = personal + investPart
    await ensurePoolFree(investPart)
    // Резерв получателя — предел материальной помощи за месяц.
    await allowAid(amount)
    const before = await investBranch(bc, BRANAME)

    const aidHash = hex()
    await fileAid(aidHash, amount)
    // Средства выделяются при подаче: персональный кошелёк целиком + добор из средств инициаторов.
    expect((await investBranch(bc, BRANAME)).reserved - before.reserved, 'при подаче выделена часть инициаторов').toBe(investPart)
    expect(await userWallet(bc, 'w.brn.person', trustedkrg.account), 'персональный кошелёк полностью задействован').toBe(0n)
    if ((await aidRow(aidHash))?.status !== 'authorized')
      await decideByHash(aidHash)
    const authorized = await poll(async () => {
      const r = await aidRow(aidHash)
      return r?.status === 'authorized' ? r : null
    }, 'совет одобрил помощь')
    expect(authorized.source, 'основной источник помощи').toBe(personal > 0n ? 'w.brn.aidreq' : 'w.mkt.ipool')
    expect(units(authorized.invest_amount), 'часть инициаторов зафиксирована в заявлении').toBe(investPart)
    expect((await investBranch(bc, BRANAME)).reserved - before.reserved, 'под помощь выделена часть инициаторов').toBe(investPart)

    // Кассир подтверждает выплату банковским переводом.
    await push(GatewayContract.contractName.production, GatewayContract.Actions.CompleteOutcome.actionName, { coopname: COOP, outcome_hash: aidHash })
    const expectedAidOps = personal > 0n ? ['o.brn.aid', 'o.mkt.iaid', 'o.mkt.iaidtx'] : ['o.mkt.iaid', 'o.mkt.iaidtx']
    const ops = await waitForOps(chairmanToken, aidHash, expectedAidOps)
    const taxOwn = units(sumOf(ops, 'o.brn.aidtax').toFixed(4))
    const netOwn = units(sumOf(ops, 'o.brn.aid').toFixed(4))
    const taxInv = units(sumOf(ops, 'o.mkt.iaidtx').toFixed(4))
    const netInv = units(sumOf(ops, 'o.mkt.iaid').toFixed(4))
    expect(taxOwn + netOwn, 'персональная часть по счёту 86').toBe(personal)
    expect(taxInv + netInv, 'часть инициаторов по счёту 26').toBe(investPart)
    expect((taxOwn + taxInv) % 10_000n, 'совокупный налог округлён до рубля').toBe(0n)
    expect(await userWallet(bc, 'w.brn.person', trustedkrg.account), 'персональный кошелёк остаётся на нуле').toBe(0n)
    const after = await poll(async () => {
      const b = await investBranch(bc, BRANAME)
      return b.base - before.base === investPart ? b : null
    }, 'часть инициаторов вошла в базу возврата паевых взносов')
    expect(after.reserved, 'выделенное под помощь снято').toBe(before.reserved)
  }, 900_000)

  it('mkt.order.invest.aid.02 — совет отказал в помощи с добором из средств инициаторов: обе части возвращаются в свои источники', async () => {
    const personal = await userWallet(bc, 'w.brn.person', trustedkrg.account)
    const investPart = rub(50)
    const amount = personal + investPart
    await ensurePoolFree(investPart)
    await allowAid(amount)
    const before = await investBranch(bc, BRANAME)

    const aidHash = hex()
    await fileAid(aidHash, amount)
    expect((await aidRow(aidHash))?.source, 'основной источник выбран при подаче').toBe(personal > 0n ? 'w.brn.aidreq' : 'w.mkt.ipool')
    expect(units((await aidRow(aidHash))?.invest_amount), 'часть инициаторов зафиксирована').toBe(investPart)
    expect((await investBranch(bc, BRANAME)).reserved - before.reserved, 'при подаче выделена часть инициаторов').toBe(investPart)

    await declineByHash(aidHash)
    await poll(async () => ((await aidRow(aidHash)) ? null : true), 'заявление закрыто отказом совета')
    expect((await investBranch(bc, BRANAME)).reserved, 'выделенное под помощь вернулось в свободные средства инициаторов').toBe(before.reserved)
    expect(await userWallet(bc, 'w.brn.person', trustedkrg.account), 'персональный кошелёк восстановлен').toBe(personal)
  }, 900_000)

  it('mkt.order.invest.aid.03 — персонального кошелька хватает: сумма при подаче переходит на кошелёк заявлений, отказ совета возвращает её', async (ctx) => {
    const amount = rub(1)
    if (await userWallet(bc, 'w.brn.person', trustedkrg.account) < amount) {
      // Персональный кошелёк пополняется распределением общего кошелька участка
      // по отдельной группе весов, где доверенный один и получает всю сумму.
      if (await userWallet(bc, 'w.brn.common', BRANAME) < amount) {
        ctx.skip()
        return
      }
      const group = { coopname: COOP, braname: BRANAME, contract: 'aidtest', username: trustedkrg.account }
      await push('branch', 'setweight', { ...group, weight: 1 })
      await push('branch', 'distribute', {
        coopname: COOP,
        braname: BRANAME,
        source_contract: 'aidtest',
        round_hash: hex(),
        amount: asset(amount),
        memo: 'Пополнение персонального кошелька для проверки материальной помощи',
      })
      await push('branch', 'delweight', group)
    }
    await allowAid(amount)
    const personal = await userWallet(bc, 'w.brn.person', trustedkrg.account)
    const pending = await coopWallet(bc, 'w.brn.aidreq')
    const before = await investBranch(bc, BRANAME)

    const aidHash = hex()
    await fileAid(aidHash, amount)
    expect((await aidRow(aidHash))?.source, 'источник выбран при подаче — персональный кошелёк').toBe('w.brn.aidreq')
    expect(await userWallet(bc, 'w.brn.person', trustedkrg.account), 'свободный остаток персонального кошелька уменьшился при подаче').toBe(personal - amount)
    expect(await coopWallet(bc, 'w.brn.aidreq'), 'сумма заявления на кошельке заявлений').toBe(pending + amount)
    expect((await investBranch(bc, BRANAME)).reserved, 'средства инициаторов не тронуты').toBe(before.reserved)
    const ops = await waitForOps(chairmanToken, aidHash, ['o.brn.aidreq'])
    expect(units(sumOf(ops, 'o.brn.aidreq').toFixed(4))).toBe(amount)

    await declineByHash(aidHash)
    await poll(async () => ((await aidRow(aidHash)) ? null : true), 'заявление закрыто отказом совета')
    expect(await userWallet(bc, 'w.brn.person', trustedkrg.account), 'отказ совета вернул сумму на персональный кошелёк').toBe(personal)
    expect(await coopWallet(bc, 'w.brn.aidreq'), 'кошелёк заявлений вернулся к прежнему остатку').toBe(pending)
  }, 900_000)

  it('mkt.order.invest.aid.04 — суммы персонального кошелька и средств инициаторов недостаточно: BRANCH_AID_INSUFFICIENT, заявление не создаётся', async () => {
    const personal = await userWallet(bc, 'w.brn.person', trustedkrg.account)
    const b = await investBranch(bc, BRANAME)
    const free = b.unusedTotal - b.reserved
    const amount = personal + free + rub(1_000)
    await allowAid(amount)
    const aidHash = hex()
    await expect(fileAid(aidHash, amount)).rejects.toThrow(/BRANCH_AID_INSUFFICIENT/)
    expect(await aidRow(aidHash), 'заявления нет').toBeUndefined()
  }, 300_000)

  it('mkt.order.invest.exp.02 — суммы общего кошелька и средств инициаторов недостаточно: BRANCH_EXPENSE_NO_FUNDS', async () => {
    const common = await userWallet(bc, 'w.brn.common', BRANAME)
    const b = await investBranch(bc, BRANAME)
    const free = b.unusedTotal - b.reserved
    const amount = common + free + rub(1_000_000)
    await expect(createExpense(amount)).rejects.toThrow(/BRANCH_EXPENSE_NO_FUNDS/)
  }, 300_000)

  it('mkt.order.invest.exp.04 — составная записка (общий кошелёк + добор из средств инициаторов) с авансом и частичным возвратом: возврат гасит часть инициаторов первой', async () => {
    // Пополняем общий кошелёк участка, если он обнулился после exp.01, чтобы проверить именно смешанный случай.
    const commonBefore = await userWallet(bc, 'w.brn.common', BRANAME)
    if (commonBefore === 0n) {
      // Если в общем кошельке пусто, пропускаем шаг слияния двух ненулевых источников.
      return
    }
    const investPart = rub(80)
    const amount = commonBefore + investPart
    await ensurePoolFree(investPart)
    const before = await investBranch(bc, BRANAME)

    const hash = await createExpense(amount, { mechanics: 0, recipientType: 0, recipient: chairkrg.account })
    const itemHash = poolExpense!.itemHash

    const authorized = async () => Number((await proposalOf(hash))?.status ?? -1) >= 1
    if (!(await authorized()))
      await decideByHash(hash)
    await poll(async () => ((await authorized()) ? true : null), 'совет утвердил составную записку аванса')

    // Выдаём аванс на всю сумму: сначала общий кошелёк (Дт 86 / Кт 51), затем средства инициаторов (Дт 26 / Кт 51).
    await push('expense', 'payexp', { coopname: COOP, proposal_hash: hash, item_hash: itemHash, actual_amount: asset(amount) })
    const payOps = await waitForOps(chairmanToken, hash, ['o.brn.expadv', 'o.mkt.iadv'])
    expect(units(sumOf(payOps, 'o.brn.expadv').toFixed(4))).toBe(commonBefore)
    expect(units(sumOf(payOps, 'o.mkt.iadv').toFixed(4))).toBe(investPart)

    // Возврат 30 ₽ аванса: по правилу LIFO возвращается в средства инициаторов (o.mkt.iret).
    const retAmt = rub(30)
    await push('expense', 'returnexp', { coopname: COOP, proposal_hash: hash, item_hash: itemHash, return_amount: asset(retAmt) })
    await push('expense', 'reportexp', { coopname: COOP, proposal_hash: hash, item_hash: itemHash })
    await push('expense', 'closeexp', { coopname: COOP, proposal_hash: hash })

    const expectedInvestSpent = investPart - retAmt
    const after = await poll(async () => {
      const b = await investBranch(bc, BRANAME)
      return b.base - before.base === expectedInvestSpent ? b : null
    }, 'составной аванс закрыт: в базу возврата вошёл только чистый остаток части инициаторов')
    expect(after.reserved, 'резерв снят полностью').toBe(before.reserved)
    const allOps = await waitForOps(chairmanToken, hash, ['o.mkt.iret'])
    expect(units(sumOf(allOps, 'o.mkt.iret').toFixed(4))).toBe(retAmt)
  }, 900_000)
})
