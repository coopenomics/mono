/**
 * Полный путь приложения каталога на связке двух кооперативов (487-34).
 *
 * Ведущий стенд — кооператив-оператор voskhod: цепь, провайдер подключения,
 * каталог приложений, хаб биллинга. Ведомый стенд — узел подключённого
 * кооператива partner1 на соседнем чекауте. Тест ведёт partner1 тем путём,
 * которым ходит председатель кооператива и автоматика (26.10.2026 — подписку
 * оформляет узел кооператива сам, оператор её только показывает):
 *
 *   1. витрина на узле partner1 показывает приложение с ценой провайдера, не
 *      подключённое; оператору оно видно среди предложений;
 *   2. без остатка на кошельке членских взносов подписка без пробного срока
 *      не оформляется: месяц оплачивается вперёд (слово владельца 28.11.2026),
 *      отказ называет остаток и сумму, провайдер строки не заводит;
 *   3. кооператив пополняет кошелёк заявлением у оператора, председатель
 *      подписывается на узле — подписка становится строкой общего счёта и ждёт
 *      первого списания, приложение до списания не устанавливается;
 *   4. хаб списывает месяц вперёд (billing::pay), провайдер продлевает
 *      подписку на месяц и открывает доступ, оркестратор узла partner1
 *      устанавливает приложение; в счёте кооператива на своей установке нет
 *      строки «Хостинг»;
 *   5. председатель выключает приложение — фронт не отдаётся столу, подписка
 *      идёт; включает снова — фронт отдаётся;
 *   6. наступает срок — хаб списывает следующий месяц;
 *   7. председатель отписывается — подписка отменена, каталог закрывает
 *      доступ, оркестратор узла partner1 снимает приложение.
 *
 * Готовить состояние можно чем угодно (SQL стенда — чтобы не ждать месяц до
 * срока оплаты), проверять — только тем, что видят кооператив, провайдер и
 * узел partner1.
 *
 * Требования: `pnpm run reboot:extra2coop:master` в чекауте ведущего, затем
 * `pnpm run reboot:extra2coop:slave` в чекауте ведомого; цена пакета в
 * каталоге. Запуск — `pnpm run test:two-coop` в чекауте ведущего.
 * Переменные: API_URL (GraphQL ведущего), SLAVE_API_URL (GraphQL узла partner1),
 * PROVIDER_URL, SLAVE_ORCHESTRATOR_URL, CATALOG_PACKAGE, PARTNER1_WIF.
 */
import { execSync } from 'node:child_process'
import process from 'node:process'
import { Buffer } from 'node:buffer'
import ecc from 'eosjs-ecc'
import { beforeAll, describe, expect, it } from 'vitest'
import { partner1Keys } from '../init/partner1-key'
import { CHAIN_URL, ensureShareFunds, gqlAs, loginAs, signAs } from './marketplace/chainHelpers'
import { paymentsOf, provider, subscriptionsOf, waitFor } from './shared/stand'

const COOP = 'partner1'
const OPERATOR = 'voskhod'
const PACKAGE = process.env.CATALOG_PACKAGE || '@voskhod/demoapp'
const SLAVE_API_URL = process.env.SLAVE_API_URL || 'http://127.0.0.1:3998/v1/graphql'
const SLAVE_ORCHESTRATOR_URL = process.env.SLAVE_ORCHESTRATOR_URL || 'http://127.0.0.1:4000'
const PARTNER1_EMAIL = process.env.PARTNER1_EMAIL || `chairman.${COOP}@example.com`
// Ключ partner1 — тот, которым boot завёл аккаунт в цепи ведущего; им же
// входит председатель на узле partner1 (стандартный ключ dev-сети).
let PARTNER1_WIF = ''
/** Длина биллингового дня стенда, мс: месяц в 30 минут → день в минуту. */
const DAY_MS = Number(process.env.BILLING_PERIOD_MINUTES || 30) * 60_000 / 30

const APP_FIELDS = 'package_id title price period_days trial_days subscription { status amount_per_period started_at expires_at is_trial }'
const CATALOG_FIELDS = 'packageId title rubPerMonth trialDays installed enabled rightsPending subscription { status isTrial trialEndsAt startedAt expiresAt nextPaymentDue amountPerPeriod }'

/** GraphQL узла partner1 от лица его председателя. */
async function gqlOnSlave<T = any>(token: string | null, query: string, variables?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token)
    headers.Authorization = `Bearer ${token}`
  const res = await fetch(SLAVE_API_URL, { method: 'POST', headers, body: JSON.stringify({ query, variables }) })
  const text = await res.text()
  let payload: any
  try {
    payload = JSON.parse(text)
  }
  catch {
    throw new Error(`gql узла partner1 не-JSON (status=${res.status}): ${text.slice(0, 200)}`)
  }
  if (payload.errors)
    throw new Error(`gql узла partner1: ${payload.errors[0]?.message ?? JSON.stringify(payload.errors).slice(0, 300)}`)
  return payload.data as T
}

/** Вход председателя на узле partner1 — подпись head_block_time, как в SDK. */
async function loginOnSlave(): Promise<string> {
  const info: any = await (await fetch(`${CHAIN_URL}/v1/chain/get_info`)).json()
  const now = info.head_block_time
  const signature = ecc.signHash(ecc.sha256(Buffer.from(now, 'utf8'), 'hex'), PARTNER1_WIF)
  const d: any = await gqlOnSlave(
    null,
    'mutation($d:LoginInput!){ login(data:$d){ tokens{ access{ token } } account{ username } } }',
    { d: { email: PARTNER1_EMAIL, now, signature } },
  )
  return d.login.tokens.access.token
}

/** Строка витрины узла partner1 по пакету. */
async function catalogRow(token: string): Promise<any | null> {
  const res: any = await gqlOnSlave(token, `{ appsCatalogRemotePackages(page:1, pageSize:50) { ${CATALOG_FIELDS} } }`)
  return res.appsCatalogRemotePackages.find((a: any) => a.packageId === PACKAGE) ?? null
}

/** Фронт-части, которые оркестратор узла partner1 реально поставил. */
async function installedOnSlave(): Promise<string[]> {
  // Служебные маршруты оркестратора принимают только секрет узла (487-37).
  const res = await fetch(`${SLAVE_ORCHESTRATOR_URL}/v1/internal/extensions/frontend`, {
    headers: { 'server-secret': process.env.SERVER_SECRET || 'SECRET' },
  })
  if (!res.ok)
    throw new Error(`оркестратор partner1 → ${res.status}`)
  const body = (await res.json()) as { items: Array<{ packageId: string }> }
  return body.items.map(i => i.packageId)
}

/** Подписка приложения у провайдера: та, что не отменена. */
async function appSubscription(): Promise<any | null> {
  const subs = await subscriptionsOf(COOP)
  return subs.find(s => s.subscription_type_name === PACKAGE && s.status !== 'CANCELLED') ?? null
}

/** Кошелёк членских взносов partner1 у оператора и наступившие строки счёта — глазами узла. */
async function nodeBilling(token: string): Promise<{ available: number, dueAmount: number, lines: any[] }> {
  const res: any = await gqlOnSlave(token, '{ appsNodeBilling { available operator dueAmount wallet { membershipAvailable } subscriptions { packageId status price } } }')
  const b = res.appsNodeBilling
  return {
    available: Number.parseFloat(b.wallet?.membershipAvailable ?? 'NaN'),
    dueAmount: Number(b.dueAmount),
    lines: b.subscriptions,
  }
}

/** Пополнение кошелька членских взносов partner1 у оператора — заявлением, как в кабинете. */
async function topUpAtOperator(hubToken: string, amountRub: number): Promise<void> {
  await ensureShareFunds(COOP, amountRub)
  const gen: any = await gqlAs(
    hubToken,
    'mutation($i:GenerateAnyDocumentInput!){ generateDocument(input:$i){ full_title html hash meta binary } }',
    { i: { data: { registry_id: 1095, coopname: OPERATOR, username: COOP, convert_amount: `${amountRub} RUB` } } },
  )
  const document = await signAs(PARTNER1_WIF, gen.generateDocument, COOP, 1095)
  await gqlAs(
    hubToken,
    'mutation($i:BillingConvertInput!){ billingConvert(input:$i){ transactionId } }',
    { i: { coopname: OPERATOR, username: COOP, amount: `${amountRub} RUB`, document } },
  )
}

function subscribe(token: string) {
  return gqlOnSlave(
    token,
    'mutation($d:SubscribePackageInputDTO!){ subscribePackage(data:$d){ status state packageId endAt error } }',
    { d: { packageId: PACKAGE } },
  )
}

describe('приложение каталога на связке двух кооперативов: оплата вперёд → установка → выключение → продление → отмена', () => {
  let hubToken: string
  let nodeToken: string
  let price: number

  beforeAll(async () => {
    PARTNER1_WIF = (await partner1Keys()).privateKey
    hubToken = await loginAs({ email: PARTNER1_EMAIL, wif: PARTNER1_WIF, account: COOP })
    nodeToken = await loginOnSlave()
    // Прогон повторяем: подписку прошлого прогона снимаем с узла.
    if (await appSubscription())
      await gqlOnSlave(nodeToken, 'mutation($d:SubscribePackageInputDTO!){ unsubscribePackage(data:$d){ status } }', { d: { packageId: PACKAGE } })
    await gqlOnSlave(nodeToken, 'mutation($d:SetCatalogAppEnabledInput!){ setCatalogAppEnabled(data:$d) }', { d: { packageId: PACKAGE, enabled: true } })
  })

  it('витрина узла partner1 показывает приложение с ценой провайдера, без пробного срока, не подключённое; оператору оно видно среди предложений', async () => {
    const row = await catalogRow(nodeToken)
    expect(row, `${PACKAGE} на витрине узла partner1`).toBeTruthy()
    expect(row.rubPerMonth).toBeGreaterThan(0)
    expect(row.trialDays, 'фикстура публикует пакет без пробного срока: путь оплаты вперёд').toBe(0)
    expect(row.subscription).toBeNull()
    expect(row.enabled).toBe(true)
    price = row.rubPerMonth

    const res: any = await gqlAs(hubToken, `{ getProviderApps { ${APP_FIELDS} } }`)
    const app = res.getProviderApps.find((a: any) => a.package_id === PACKAGE)
    expect(app, `${PACKAGE} среди предложений провайдера у оператора`).toBeTruthy()
    expect(Number(app.price)).toBe(price)
    expect(app.subscription).toBeNull()
  })

  // Оплата вперёд (слово владельца 28.11.2026): без пробного срока первый
  // месяц списывается сразу, поэтому без остатка подписка не оформляется.
  it('нехватка остатка: подписка не оформляется, отказ называет остаток и сумму, у провайдера строки нет', async () => {
    const before = await nodeBilling(nodeToken)
    expect(before.available, 'на свежем стенде кошелёк членских взносов partner1 меньше цены месяца').toBeLessThan(price)

    const res: any = await subscribe(nodeToken)
    expect(res.subscribePackage.status).toBe('FAILED')
    expect(res.subscribePackage.error).toContain(price.toFixed(2))
    expect(res.subscribePackage.error).toContain(before.available.toFixed(2))
    expect(await appSubscription(), 'провайдер подписку не заводит').toBeNull()
  })

  it('пополнение у оператора и подписка: строка общего счёта ждёт первого списания, приложение до списания не устанавливается', async () => {
    // Два месяца и запас: первое списание и продление ниже.
    await topUpAtOperator(hubToken, Math.ceil(price) * 2 + 100)
    await waitFor('остаток у оператора покрывает месяц', 2 * 60_000, async () =>
      (await nodeBilling(nodeToken)).available >= price)

    const res: any = await subscribe(nodeToken)
    expect(res.subscribePackage.status, res.subscribePackage.error ?? '').toBe('ACTIVATED')
    expect(res.subscribePackage.packageId).toBe(PACKAGE)

    const sub = await appSubscription()
    expect(sub, 'подписка приложения у провайдера').toBeTruthy()
    expect(sub.is_trial).toBe(false)
    const summary = await provider<any>('GET', `/subscriptions/billing-summary/${COOP}`)
    expect(summary.items.find((i: any) => i.subscription_type_name === PACKAGE), 'строка приложения в общем счёте').toBeTruthy()

    // Доступ к каталогу открывает только списание: пока платежа нет, узел
    // приложение не устанавливает.
    if ((await paymentsOf(sub.id)).length === 0)
      expect(await installedOnSlave()).not.toContain(PACKAGE)
  })

  it('первое списание: хаб списывает месяц вперёд, провайдер продлевает на месяц, узел устанавливает приложение; в счёте нет хостинга', async () => {
    const sub = await appSubscription()
    const paid = await waitFor('первое списание строки приложения хабом', 5 * 60_000, async () => {
      const payments = await paymentsOf(sub.id)
      return payments.length ? payments : null
    })
    expect(paid, 'один платёж').toHaveLength(1)
    expect(Number(paid[0].amount)).toBe(price)
    expect(paid[0].extended_days).toBe(30)

    const after = await appSubscription()
    const paidDays = (new Date(after.expires_at).getTime() - Date.now()) / DAY_MS
    expect(paidDays, 'оплачен месяц стенда вперёд').toBeGreaterThan(27)

    await waitFor('приложение на узле partner1', 3 * 60_000, async () =>
      (await installedOnSlave()).includes(PACKAGE))
    const row = await catalogRow(nodeToken)
    expect(row.subscription?.status).toBe('ACTIVE')
    expect(row.installed).toBe(true)
    expect(row.enabled).toBe(true)

    const billing = await nodeBilling(nodeToken)
    const nodeLine = billing.lines.find((s: any) => s.packageId === PACKAGE)
    expect(nodeLine, 'строка приложения в подписках узла').toBeTruthy()
    expect(Number(nodeLine.price)).toBe(price)

    // Кооператив на своей установке сервер у провайдера не арендует: строки
    // «Хостинг» в его счёте нет (28.11.2026 стенд выставил partner1 долг
    // 3 500 ₽ за сервер, и приложение за 100 ₽ требовало 3 600 ₽).
    const bill = await provider<any>('GET', `/subscriptions/billing-summary/${COOP}`)
    expect(bill.items.filter((i: any) => /хостинг/i.test(i.subscription_type_name)), 'хостинга в счёте partner1 нет').toEqual([])
    expect(bill.items.filter((i: any) => i.is_due), 'наступивших строк после списания нет').toEqual([])
  })

  it('выключение на узле: фронт столу не отдаётся, подписка идёт; включение возвращает фронт', async () => {
    await gqlOnSlave(nodeToken, 'mutation($d:SetCatalogAppEnabledInput!){ setCatalogAppEnabled(data:$d) }', { d: { packageId: PACKAGE, enabled: false } })
    let row = await catalogRow(nodeToken)
    expect(row.enabled).toBe(false)
    expect(row.subscription?.status).toBe('ACTIVE')
    expect(await appSubscription(), 'подписка у провайдера не тронута').toBeTruthy()
    // Оркестратор фронт держит: снимает его только отмена подписки.
    expect(await installedOnSlave()).toContain(PACKAGE)

    await gqlOnSlave(nodeToken, 'mutation($d:SetCatalogAppEnabledInput!){ setCatalogAppEnabled(data:$d) }', { d: { packageId: PACKAGE, enabled: true } })
    row = await catalogRow(nodeToken)
    expect(row.enabled).toBe(true)
  })

  it('продление: наступил срок — хаб списывает следующий месяц, подписка продлена ещё на месяц', async () => {
    const sub = await appSubscription()
    // Срок оплаты — сейчас: ждать месяц стенда незачем. Остальные строки счёта
    // кооператива срок не меняют — хаб платит только наступившее.
    const due = new Date(Date.now() + 20_000).toISOString()
    execSync(
      `docker exec postgres-provider psql -U provider -d provider -c "update subscriptions set expires_at='${due}', next_payment_due='${due}' where id=${Number(sub.id)}"`,
      { stdio: 'ignore' },
    )
    const paid = await waitFor('продление строки приложения хабом', 5 * 60_000, async () => {
      const payments = await paymentsOf(sub.id)
      return payments.length >= 2 ? payments : null
    })
    expect(paid, 'второй платёж').toHaveLength(2)
    expect(Number(paid[1].amount ?? paid[0].amount)).toBe(price)

    // Продление идёт от момента оплаты, когда прежний срок остался в прошлом;
    // здесь срок наступил только что — новый срок около месяца стенда вперёд.
    const after = await appSubscription()
    const extendedDays = (new Date(after.expires_at).getTime() - new Date(due).getTime()) / DAY_MS
    expect(extendedDays, 'срок продлён на месяц стенда').toBeGreaterThan(27)
    expect(await installedOnSlave(), 'приложение на узле не тронуто').toContain(PACKAGE)
  })

  it('отмена на узле: подписка отменена, узел partner1 снимает приложение', async () => {
    const res: any = await gqlOnSlave(
      nodeToken,
      'mutation($d:SubscribePackageInputDTO!){ unsubscribePackage(data:$d){ status packageId error } }',
      { d: { packageId: PACKAGE } },
    )
    expect(res.unsubscribePackage.status, res.unsubscribePackage.error ?? '').toBe('CANCELLED')
    expect(await appSubscription()).toBeNull()
    expect((await catalogRow(nodeToken)).subscription).toBeNull()

    await waitFor('приложение снято с узла partner1', 3 * 60_000, async () =>
      !(await installedOnSlave()).includes(PACKAGE))
  })
})
