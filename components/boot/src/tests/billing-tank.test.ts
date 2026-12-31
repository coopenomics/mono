/**
 * Сквозной прогон бака AXON на стенде (B2D-32, решение @ant 17.10.2026,
 * требование «Оплата документооборота: бак AXON, объём тарифа и кванты»).
 *
 * Тест ведёт кооператив partner1 через всю цепочку живого стенда тем путём,
 * которым ходят хаб и провайдер:
 *
 *   • выбор Плана Старт у провайдера → сервер и поддержка пробными, с одной
 *     датой окончания; документооборот скрыт из реестра подписок как
 *     техническая запись квантов. Пробный период бесплатен только на Старте
 *     (B2D-34, решение @ant 01.12.2026): Стандарт и Масштаб оплачиваются
 *     вперёд. Строки «Приложение на выбор» в Планах нет;
 *   • пополнение биллинг-кошелька заявлением (billing::convert) — как в кабинете;
 *   • конец пробного периода: хаб платит сервер и поддержку (billing::pay),
 *     подписки продлены на месяц; ежемесячной подписки на документооборот нет —
 *     он оплачивается отдельно квантами по 50 ₽ (5 AXON) по мере расхода;
 *   • бак опустошается арендой ресурсов (powerup) ниже кванта → хаб на такте
 *     бака докупает квант 5 AXON за 50 ₽;
 *   • каталог провайдера отдаёт план без документооборота в цене и суточный
 *     расход 5 AXON.
 *
 * Сжатое время стенда: BILLING_PERIOD_MINUTES=30 у провайдера (день = 1 мин),
 * такты хаба — каждую минуту (BILLING_CRON_EXPRESSION, BILLING_PACKAGE_CRON_EXPRESSION).
 * Календарный месяц на стенде не виден — он живёт на условных 30 днях и
 * покрыт юнит-тестами провайдера.
 *
 * Требования к стенду: `EXTRA_RENT=1 pnpm run reboot:extra` (partner1 активен в
 * registrator.coops), провайдер поднят с пустой базой и недействительным ключом
 * Hostkey (аренда не нужна и не оплачивается). Переменные: CHAIN_URL, API_URL,
 * PROVIDER_URL, SERVER_SECRET, PARTNER1_WIF.
 *
 * Готовить состояние можно чем угодно (прямое действие в цепь, SQL стенда),
 * проверять — только тем, что видят хаб, провайдер и кооператив.
 */
import { execSync } from 'node:child_process'
import { beforeAll, describe, expect, it } from 'vitest'
import { generateKeyPair } from 'eosjs/dist/eosjs-key-conversions'
import { KeyType } from 'eosjs/dist/eosjs-numeric'
import { API_URL, CHAIN_URL, CHAIRMAN, amount, ensureShareFunds, gqlAs, loginAs, signAs } from './marketplace/chainHelpers'
import { paymentsOf, provider, subscriptionsOf, waitFor } from './shared/stand'

const COOP = 'partner1'
const OPERATOR = 'voskhod'
const PARTNER1_WIF = process.env.PARTNER1_WIF || '5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3'
const PARTNER1 = { email: process.env.PARTNER1_EMAIL || `chairman.${COOP}@example.com`, wif: PARTNER1_WIF, account: COOP }
/** Длина биллингового дня стенда, мс: месяц в 30 минут → день в минуту. */
const DAY_MS = Number(process.env.BILLING_PERIOD_MINUTES || 30) * 60_000 / 30
const AXON_PRICE_RUB = 10
const QUANT_AXON = 5
const QUANT_RUB = 50
/**
 * План Старт по ставкам Соглашения о подключении v4 (B2D-34) после перехода
 * документооборота на кванты (25.12.2026): сервер 4 ядра / 6 ГБ / 120 ГБ по
 * 350 + 250 + 15 ₽ = 4 700 ₽, поддержка 100 пайщиков × 5 ₽ = 500 ₽, пробный
 * период 30 дней; документооборот в цену Плана не входит и оплачивается
 * квантами по 50 ₽ (5 AXON).
 */
const PLAN = 'start'
const SETUP_LINES = ['docflow', 'hosting', 'support']
const PLAN_LINES = ['hosting', 'support']
const PRICE = { hosting: 4700, support: 500 } as const
/** Ставка Технической поддержки за одного действующего пайщика, ₽ (п. 8.3 Приложения № 3). */
const SUPPORT_PER_MEMBER = 5
const PLAN_TRIAL_DAYS = 30
/**
 * Пробный период на стенде сокращается до 9 дней: 30 дней Старта — это 30
 * минут сжатого времени, тест ограничен 25. Сокращение — подготовка
 * состояния SQL стенда; проверяется то, что делают хаб и провайдер в конце.
 */
const STAND_TRIAL_DAYS = 9

// ── Метрики хаба ────────────────────────────────────────────────────────────
/** Адрес /metrics контроллера хаба: тот же узел, что и GraphQL. */
const HUB_METRICS_URL = process.env.HUB_METRICS_URL || API_URL.replace(/\/v1\/graphql\/?$/, '/metrics')

/** Значение ряда метрики хаба с меткой member; undefined — ряда нет. */
async function hubMetric(name: string, member: string): Promise<number | undefined> {
  const text = await (await fetch(HUB_METRICS_URL)).text()
  const line = text.split('\n').find(l => l.startsWith(`${name}{member="${member}"}`))
  return line ? Number(line.trim().split(/\s+/).pop()) : undefined
}

/** Остаток членского кошелька пайщика-кооператива в леджере оператора — из цепи. */
async function billingWallet(member: string): Promise<number> {
  const res = await fetch(`${CHAIN_URL}/v1/chain/get_table_rows`, {
    method: 'POST',
    body: JSON.stringify({ code: 'ledger2', scope: OPERATOR, table: 'userwallets', json: true, limit: 1000 }),
  })
  const { rows } = (await res.json()) as { rows: Array<{ wallet_name: string, username: string, available: string }> }
  const row = rows.find(r => r.wallet_name === 'w.wal.bill' && r.username === member)
  return row ? amount(row.available) : 0
}

// ── Цепь ────────────────────────────────────────────────────────────────────
/**
 * Число действующих пайщиков кооператива — счётчик цепи
 * (registrator.coops.active_participants_count). null — у контрактов стенда
 * поля нет, и провайдер оставляет поддержку по расчётному числу Плана.
 */
async function activeParticipants(coop: string): Promise<number | null> {
  const res = await fetch(`${CHAIN_URL}/v1/chain/get_table_rows`, {
    method: 'POST',
    body: JSON.stringify({ code: 'registrator', scope: 'registrator', table: 'coops', lower_bound: coop, upper_bound: coop, limit: 1, json: true }),
  })
  const { rows } = (await res.json()) as { rows: Array<{ username: string, active_participants_count?: number | string }> }
  const raw = rows.find(r => r.username === coop)?.active_participants_count
  return raw == null || raw === '' ? null : Number(raw)
}

async function axonBalance(account: string): Promise<number> {
  const res = await fetch(`${CHAIN_URL}/v1/chain/get_currency_balance`, {
    method: 'POST',
    body: JSON.stringify({ code: 'eosio.token', account, symbol: 'AXON' }),
  })
  const rows = (await res.json()) as string[]
  return rows.length ? amount(rows[0]) : 0
}

let chainInstance: any = null
async function chain(): Promise<any> {
  if (!chainInstance) {
    const [{ default: Blockchain }, { default: cfg }] = await Promise.all([import('../blockchain'), import('../configs')])
    chainInstance = new Blockchain((cfg as any).network, [...(cfg as any).private_keys, PARTNER1_WIF])
    await chainInstance.update_pass_instance()
  }
  return chainInstance
}

/** Узел кооператива жжёт бак сам: аренда ресурсов на сутки за свой AXON. */
async function rentResources(payer: string, axon: number): Promise<void> {
  const bc = await chain()
  await bc.powerup({ payer, receiver: payer, days: 1, payment: `${axon.toFixed(4)} AXON`, transfer: false })
}

/**
 * Сокращает пробный период живых пробных строк до `days` дней от старта самой
 * ранней строки. Дата окончания одна на все строки — так провайдер выравнивает
 * пробный период Плана (alignTrialWithSiblings).
 */
function shortenTrial(coop: string, days: number): void {
  const seconds = Math.round((days * DAY_MS) / 1000)
  const end = `(select min(started_at) from subscriptions where instance_username='${coop}' and status='TRIAL') + interval '${seconds} seconds'`
  execSync(
    `docker exec postgres-provider psql -U provider -d provider -c "update subscriptions set expires_at = ${end}, next_payment_due = ${end} where instance_username='${coop}' and status='TRIAL'"`,
    { stdio: 'ignore' },
  )
}

/**
 * Подготовка: подписки partner1, заведённые провайдером до выбора тарифа (аренда
 * стартует при появлении кооператива в цепи, а выбор тарифа идёт из мастера
 * позже), убираем — иначе цены и пробный период были бы не тарифные.
 */
function dropUntariffedSubscriptions(coop: string): void {
  execSync(
    `docker exec postgres-provider psql -U provider -d provider -c "delete from subscriptions where instance_username='${coop}' and price_locked=false"`,
    { stdio: 'ignore' },
  )
}

/** Все подписки кооператива из операторского списка (включая скрытую техническую запись docflow). */
async function allSubscriptionsOf(coop: string): Promise<any[]> {
  const all = await provider<any[]>('GET', '/subscriptions')
  return all.filter(s => s.subscriber_username === coop)
}

describe('бак AXON: пробный период → оплата плана → кванты по 50 ₽ (стенд, сжатое время)', () => {
  let token: string
  let typeByCode: Record<string, number>
  let subs: any[]
  let trialEnd: Date

  beforeAll(async () => {
    token = await loginAs(PARTNER1)
    const types = await provider<any[]>('GET', '/subscriptions/types')
    typeByCode = Object.fromEntries(types.map(t => [t.code, t.id]))
    expect(typeByCode.hosting, 'тип hosting').toBeTruthy()
    expect(typeByCode.docflow, 'тип docflow').toBeTruthy()
  })

  it('выбор Плана Старт → календарные строки пробные, документооборот скрыт из реестра подписок', async () => {
    await provider('PUT', `/instances/${COOP}/tariff`, { tariff_code: PLAN, billing_period: 'month' })
    dropUntariffedSubscriptions(COOP)

    for (const code of SETUP_LINES) {
      await provider('POST', '/subscriptions/setup', {
        coopname: COOP,
        subscription_type_id: typeByCode[code],
        instance_username: COOP,
      })
    }
    subs = await subscriptionsOf(COOP)
    const byCode = Object.fromEntries(subs.map(s => [s.subscription_type_code, s]))
    expect(Object.keys(byCode).sort()).toEqual(PLAN_LINES)
    for (const s of subs) {
      expect(s.status, `${s.subscription_type_code} пробная`).toBe('TRIAL')
      expect(s.is_trial).toBe(true)
      expect(s.price_locked, `${s.subscription_type_code} цена под замком`).toBe(true)
    }
    expect(Number(byCode.hosting.price)).toBe(PRICE.hosting)
    expect(Number(byCode.support.price)).toBe(PRICE.support)

    // Пробный период Плана — 30 дней; на стенде сокращаем его до 9.
    const planDays = (new Date(byCode.hosting.expires_at).getTime() - new Date(byCode.hosting.started_at).getTime()) / DAY_MS
    expect(planDays).toBeGreaterThan(PLAN_TRIAL_DAYS - 0.2)
    expect(planDays).toBeLessThan(PLAN_TRIAL_DAYS + 0.2)
    shortenTrial(COOP, STAND_TRIAL_DAYS)
    subs = await subscriptionsOf(COOP)

    const ends = subs.map(s => new Date(s.expires_at).getTime())
    expect(Math.max(...ends) - Math.min(...ends), 'одна дата окончания у всех строк').toBeLessThan(2_000)
    trialEnd = new Date(Math.min(...ends))
    // Строки мог завести и провайдер при аренде до запуска теста — пробный
    // период меряем от старта самой ранней строки, а не от старта теста.
    const started = Math.min(...subs.map(s => new Date(s.started_at).getTime()))
    const trialDays = (trialEnd.getTime() - started) / DAY_MS
    expect(trialDays).toBeGreaterThan(STAND_TRIAL_DAYS - 0.1)
    expect(trialDays).toBeLessThan(STAND_TRIAL_DAYS + 0.2)
  })

  it('каталог провайдера: текущий план без включённого пакета документооборота, суточный расход = 5 AXON', async () => {
    const catalog = await provider<any>('GET', `/v1/subscription-types?coopname=${COOP}`)
    expect(catalog.current_tariff).toMatchObject({
      code: PLAN,
      docflow_axon: 0,
      daily_axon: QUANT_AXON,
      trial_days: PLAN_TRIAL_DAYS,
    })
  })

  it('кооператив пополняет биллинг-кошелёк заявлением — как в кабинете', async () => {
    await ensureShareFunds(COOP, 25_000)
    const gen: any = await gqlAs(
      token,
      'mutation($i:GenerateAnyDocumentInput!){ generateDocument(input:$i){ full_title html hash meta binary } }',
      { i: { data: { registry_id: 1095, coopname: OPERATOR, username: COOP, convert_amount: '25000 RUB' } } },
    )
    const document = await signAs(PARTNER1_WIF, gen.generateDocument, COOP, 1095)
    // Заявление, подписанное чужим ключом под именем пайщика, контракт отклоняет:
    // ключ подписи обязан принадлежать аккаунту пайщика.
    const foreignKey = generateKeyPair(KeyType.k1, { secureEnv: true }).privateKey.toLegacyString()
    const foreignSigned = await signAs(foreignKey, gen.generateDocument, COOP, 1095)
    await expect(
      gqlAs(
        token,
        'mutation($i:BillingConvertInput!){ billingConvert(input:$i){ transactionId } }',
        { i: { coopname: OPERATOR, username: COOP, amount: '25000 RUB', document: foreignSigned } },
      ),
    ).rejects.toThrow()
    // Сумма запроса расходится с подписанным заявлением — отказ до цепи.
    await expect(
      gqlAs(
        token,
        'mutation($i:BillingConvertInput!){ billingConvert(input:$i){ transactionId } }',
        { i: { coopname: OPERATOR, username: COOP, amount: '24000 RUB', document } },
      ),
    ).rejects.toThrow()
    // Подмена суммы в meta при сохранённой подписи — отказ до цепи.
    const documentMeta = typeof document.meta === 'string' ? JSON.parse(document.meta) : document.meta
    const tampered = { ...document, meta: { ...documentMeta, convert_amount: '999999 RUB' } }
    await expect(
      gqlAs(
        token,
        'mutation($i:BillingConvertInput!){ billingConvert(input:$i){ transactionId } }',
        { i: { coopname: OPERATOR, username: COOP, amount: '999999 RUB', document: tampered } },
      ),
    ).rejects.toThrow()
    const res: any = await gqlAs(
      token,
      'mutation($i:BillingConvertInput!){ billingConvert(input:$i){ transactionId } }',
      { i: { coopname: OPERATOR, username: COOP, amount: '25000 RUB', document } },
    )
    expect(res.billingConvert.transactionId).toBeTruthy()
  })

  it('конец пробного периода: календарные строки оплачены и продлены, ежемесячного счёта на документооборот нет', async () => {
    // Поддержка в момент оплаты пересчитывается по числу действующих пайщиков
    // из цепи (B2D-34): пайщики × 5 ₽. Строка в 0 ₽ — «тишина»: хаб её не
    // списывает, провайдер не просрочивает, она остаётся без платежей.
    const members = await activeParticipants(COOP)
    const supportPrice = members == null ? PRICE.support : Math.floor(members) * SUPPORT_PER_MEMBER
    const paidCodes = supportPrice > 0 ? ['hosting', 'support'] : ['hosting']

    const waitMs = Math.max(0, trialEnd.getTime() - Date.now()) + 4 * 60_000
    const all = await waitFor('первая оплата строк', waitMs, async () => {
      const list = await subscriptionsOf(COOP)
      if (list.length !== PLAN_LINES.length) return null
      const settled = list.every(s =>
        paidCodes.includes(s.subscription_type_code)
          ? s.status === 'ACTIVE' && s.is_trial === false
          : Number(s.price) === 0,
      )
      return settled ? list : null
    })
    const byCode = Object.fromEntries(all.map(s => [s.subscription_type_code, s]))
    expect(Number(byCode.support.price), 'поддержка — по числу действующих пайщиков').toBe(supportPrice)
    const paid = all.filter(s => paidCodes.includes(s.subscription_type_code))

    // Якорь — день первой оплаты: срок каждой строки ушёл на месяц от конца пробного периода.
    for (const s of paid) {
      const extendedDays = (new Date(s.expires_at).getTime() - trialEnd.getTime()) / DAY_MS
      expect(extendedDays, `${s.subscription_type_code} продлена на месяц`).toBeGreaterThan(29)
      expect(extendedDays).toBeLessThan(31.5)
      expect(new Date(s.next_payment_due).getTime()).toBe(new Date(s.expires_at).getTime())
    }

    // Ежемесячного списания за документооборот (extended_days > 0) больше нет.
    const docflow = (await allSubscriptionsOf(COOP)).find(s => s.subscription_type_code === 'docflow')
    expect(docflow, 'техническая запись docflow существует для учёта квантов').toBeTruthy()
    const docflowPayments = await paymentsOf(docflow.id)
    expect(docflowPayments.filter(p => Number(p.extended_days) > 0), 'ежемесячных платежей документооборота нет').toHaveLength(0)

    // Календарные строки оплачены одной транзакцией по одному платежу на строку,
    // без повторного счёта на какую-либо из них.
    for (const code of paidCodes) {
      const payments = await paymentsOf(byCode[code].id)
      expect(payments, `${code}: один платёж`).toHaveLength(1)
      expect(payments[0].extended_days).toBe(30)
    }
    if (supportPrice === 0) {
      expect(await paymentsOf(byCode.support.id), 'поддержка в 0 ₽ не списывается').toHaveLength(0)
    }
  })

  it('бак ниже кванта → хаб докупает квант 5 AXON за 50 ₽; полный бак квантов не вызывает', async () => {
    const before = await axonBalance(COOP)
    if (before >= QUANT_AXON) {
      // Узел жжёт бак арендой ресурсов на сутки; оставляем меньше кванта.
      await rentResources(COOP, Math.floor(before) - 2)
    }
    const low = await axonBalance(COOP)
    expect(low).toBeLessThan(QUANT_AXON)

    const docflow = (await allSubscriptionsOf(COOP)).find(s => s.subscription_type_code === 'docflow')
    // Кванты могли идти и раньше — в пробном периоде без подарка бак пуст.
    // Ждём именно новый квант после опустошения.
    const quantsBefore = (await paymentsOf(docflow.id)).filter(p => Number(p.amount) === QUANT_RUB).length
    const quant = await waitFor('новый квант 50 ₽', 3 * 60_000, async () => {
      const quants = (await paymentsOf(docflow.id)).filter(p => Number(p.amount) === QUANT_RUB)
      return quants.length > quantsBefore ? quants[quants.length - 1] : null
    })
    expect(quant.extended_days, 'квант срок подписки не двигает').toBe(0)
    const refilled = await waitFor('бак пополнен квантом', 150_000, async () => {
      const b = await axonBalance(COOP)
      return b >= low + QUANT_AXON - 0.01 ? b : null
    })
    expect(refilled).toBeGreaterThanOrEqual(QUANT_AXON)

    // Счётчик докупок месяца считает кванты; срок технической записи не изменился.
    const after = (await allSubscriptionsOf(COOP)).find(s => s.subscription_type_code === 'docflow')
    expect(Number(after.packages_current_period_amount)).toBeGreaterThanOrEqual(QUANT_RUB)
    expect(after.expires_at).toBe(docflow.expires_at)

    // Бак не ниже кванта — следующий такт квант не выписывает.
    const paymentsNow = (await paymentsOf(docflow.id)).length
    // timing: schedule — ждём два такта бака, чтобы увидеть отсутствие нового кванта
    await new Promise(r => setTimeout(r, 130_000))
    const paymentsLater = (await paymentsOf(docflow.id)).length
    expect(paymentsLater, 'при баке не ниже кванта новых квантов нет').toBe(paymentsNow)
  })

  // Тревога о деньгах кооператива смотрит на запас членского кошелька в сутках
  // (C28-53, 28.11.2026): хаб считает его по остатку w.wal.bill и журналу своих
  // списаний. Суточный расход — сумма окна на прожитые сутки плюс одни; на
  // стенде все списания прошли за минуты, поэтому делитель чуть больше единицы.
  it('запас членского кошелька: хаб отдаёт в /metrics остаток w.wal.bill, суточный расход и запас в сутках', async () => {
    const days = await waitFor('ряд запаса partner1 в /metrics хаба', 3 * 60_000, () =>
      hubMetric('coop_billing_reserve_days', COOP))
    const wallet = await hubMetric('coop_billing_wallet_rub', COOP)
    const daily = await hubMetric('coop_billing_daily_spend_rub', COOP)

    expect(wallet, 'остаток — тот же, что в цепи').toBeCloseTo(await billingWallet(COOP), 2)
    let paidRub = 0
    for (const s of await allSubscriptionsOf(COOP)) {
      for (const p of await paymentsOf(s.id)) paidRub += Number(p.amount)
    }
    expect(paidRub, 'хаб что-то списал').toBeGreaterThan(0)
    expect(Number(daily), 'расход не меньше суммы платежей провайдера').toBeGreaterThanOrEqual(paidRub / 1.05)
    expect(days, 'запас — остаток на суточный расход').toBeCloseTo(Number(wallet) / Number(daily), 3)
  })

  it('квант стоит по курсу 10 ₽ за AXON: 5 AXON = 50 ₽', () => {
    expect(QUANT_AXON * AXON_PRICE_RUB).toBe(QUANT_RUB)
  })

  /**
   * Индивидуальная цена услуги (решение @ant 28.10.2026): председатель
   * оператора назначает её из реестра кооперативов; провайдер подставляет её
   * в витрину и переоценивает живую подписку сразу, объём AXON остаётся по
   * тарифу. Снятие возвращает строку тарифа.
   */
  it('индивидуальная цена поддержки: витрина и живая подписка по ней сразу, AXON по тарифу; снятие возвращает тариф', async () => {
    const operator = await loginAs(CHAIRMAN)
    const set: any = await gqlAs(
      operator,
      'mutation($d:SetCoopPriceInput!){ setCoopPrice(data:$d){ subscription_type_id code amount_per_month list_price_per_month } }',
      { d: { coopname: COOP, subscription_type_id: typeByCode.support, amount_per_month: 1000, reason: 'прогон бака' } },
    )
    expect(set.setCoopPrice).toMatchObject({ code: 'support', amount_per_month: 1000, list_price_per_month: PRICE.support })

    const listed: any = await gqlAs(operator, 'query($c:String!){ getCoopPrices(coopname:$c){ code amount_per_month } }', { c: COOP })
    expect(listed.getCoopPrices).toEqual([{ code: 'support', amount_per_month: 1000 }])

    // Витрина кооператива: строка тарифа по индивидуальной цене, итог пересчитан, объём AXON прежний.
    const catalog: any = await gqlAs(
      token,
      'query($c:String){ getProviderConnectionCatalog(coopname:$c){ tariffs{ code support{ price } monthly_total docflow_axon } individual_prices{ code amount_per_month } } }',
      { c: COOP },
    )
    const plan = catalog.getProviderConnectionCatalog.tariffs.find((t: any) => t.code === PLAN)
    expect(plan).toMatchObject({
      support: { price: 1000 },
      monthly_total: PRICE.hosting + 1000,
      docflow_axon: 0,
    })
    expect(catalog.getProviderConnectionCatalog.individual_prices).toEqual([{ code: 'support', amount_per_month: 1000 }])

    const support = (await subscriptionsOf(COOP)).find(s => s.subscription_type_code === 'support')
    expect(Number(support.price), 'живая подписка переоценена сразу').toBe(1000)
    expect(support.price_locked).toBe(true)

    // Кооператив цену соседу не назначит и чужие цены не видит.
    await expect(
      gqlAs(token, 'mutation($d:SetCoopPriceInput!){ setCoopPrice(data:$d){ code } }', {
        d: { coopname: COOP, subscription_type_id: typeByCode.support, amount_per_month: 0 },
      }),
    ).rejects.toThrow()

    const removed: any = await gqlAs(operator, 'mutation($d:RemoveCoopPriceInput!){ removeCoopPrice(data:$d) }', {
      d: { coopname: COOP, subscription_type_id: typeByCode.support },
    })
    expect(removed.removeCoopPrice).toBe(true)
    const restored = (await subscriptionsOf(COOP)).find(s => s.subscription_type_code === 'support')
    expect(Number(restored.price), 'снятие возвращает строку тарифа').toBe(PRICE.support)
    expect((await gqlAs(operator, 'query($c:String!){ getCoopPrices(coopname:$c){ code } }', { c: COOP })).getCoopPrices).toEqual([])
  })
})
