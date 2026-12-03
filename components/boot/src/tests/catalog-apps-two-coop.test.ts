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
import { beforeAll, describe, expect, it } from 'vitest'
import { partner1Keys } from '../init/partner1-key'
import { ensureShareFunds, gqlAs, loginAs, signAs } from './marketplace/chainHelpers'
import { paymentsOf, provider, subscriptionsOf, waitFor } from './shared/stand'
import {
  COOP,
  OPERATOR,
  PARTNER1_EMAIL,
  appSubscription as appSubscriptionOf,
  catalogRow as catalogRowOf,
  gqlOnSlave,
  installedOnSlave,
  isAppSubscription,
  loginOnSlave,
  loginOnSlaveWithAccount,
  subscribeOnSlave,
  unsubscribeOnSlave,
} from './shared/two-coop'

const PACKAGE = process.env.CATALOG_PACKAGE || '@voskhod/demoapp'
// Ключ partner1 — тот, которым boot завёл аккаунт в цепи ведущего; им же
// входит председатель на узле partner1 (стандартный ключ dev-сети).
let PARTNER1_WIF = ''
/** Длина биллингового дня стенда, мс: месяц в 30 минут → день в минуту. */
const DAY_MS = Number(process.env.BILLING_PERIOD_MINUTES || 30) * 60_000 / 30

const APP_FIELDS = 'package_id title price period_days trial_days subscription { status amount_per_period started_at expires_at is_trial }'

const catalogRow = (token: string) => catalogRowOf(token, PACKAGE)
const appSubscription = () => appSubscriptionOf(PACKAGE)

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

const subscribe = (token: string) => subscribeOnSlave(token, PACKAGE)

/** Срок оплаты подписки приложения у провайдера — сейчас: ждать месяц стенда незачем. */
function dueNow(subscriptionId: number): string {
  const due = new Date(Date.now() + 20_000).toISOString()
  execSync(
    `docker exec postgres-provider psql -U provider -d provider -c "update subscriptions set expires_at='${due}', next_payment_due='${due}' where id=${Number(subscriptionId)}"`,
    { stdio: 'ignore' },
  )
  return due
}

/** Платежи подписки — дождаться заданного числа. */
function paymentsReach(subscriptionId: number, count: number, label: string) {
  return waitFor(label, 6 * 60_000, async () => {
    const payments = await paymentsOf(subscriptionId)
    return payments.length >= count ? payments : null
  })
}

/** Приложение остаётся на узле несколько опросов оркестратора. */
async function staysInstalled(): Promise<void> {
  // timing: timeout — опрос подписок оркестратором идёт раз в 15 секунд
  await new Promise(r => setTimeout(r, 45_000))
  expect(await installedOnSlave(), 'приложение на узле').toContain(PACKAGE)
}

describe('жизненный цикл подписки на приложение: пробный срок → оплата → отмена → оплата вперёд → продление → неоплата', () => {
  let hubToken: string
  let nodeToken: string
  let price: number
  let trialDays: number

  beforeAll(async () => {
    PARTNER1_WIF = (await partner1Keys()).privateKey
    hubToken = await loginAs({ email: PARTNER1_EMAIL, wif: PARTNER1_WIF, account: COOP })
    nodeToken = await loginOnSlave(PARTNER1_WIF)
    // Повторный запуск теста: прежнюю подписку снимаем.
    if (await appSubscription())
      await unsubscribeOnSlave(nodeToken, PACKAGE)
    await gqlOnSlave(nodeToken, 'mutation($d:SetCatalogAppEnabledInput!){ setCatalogAppEnabled(data:$d) }', { d: { packageId: PACKAGE, enabled: true } })
    // Счёт кооператива оплачивается целиком: пробный срок ЭДО partner1
    // кончается посреди сценария (месяц стенда — 30 минут), и его долг держал
    // бы списания за приложение. Остальные строки partner1 — 0 ₽.
    for (const s of await subscriptionsOf(COOP)) {
      if (!isAppSubscription(s, PACKAGE) && s.status !== 'CANCELLED')
        await provider('PATCH', `/subscriptions/${s.id}/price`, { amount_per_period: 0 })
    }
  })

  // mem.status.happy.01: установка узла создавала запись члена совета позже,
  // чем узел разбирал решение о его приёме, — председатель оставался
  // «зарегистрированным», и гарды «только действующим пайщикам» ему отказывали.
  it('председатель узла после установки — действующий пайщик', async () => {
    const { account } = await loginOnSlaveWithAccount(PARTNER1_WIF)
    expect(account.provider_account?.role).toBe('chairman')
    expect(account.provider_account?.status).toBe('Active')
  })

  it('витрина: цена провайдера и пробный срок, приложение не подключено; оператору оно видно среди предложений', async () => {
    const row = await catalogRow(nodeToken)
    expect(row, `${PACKAGE} на витрине узла partner1`).toBeTruthy()
    expect(row.rubPerMonth).toBeGreaterThan(0)
    expect(row.trialDays, 'фикстура публикует пакет с пробным сроком').toBeGreaterThan(0)
    expect(row.subscription).toBeNull()
    price = row.rubPerMonth
    trialDays = row.trialDays

    const res: any = await gqlAs(hubToken, `{ getProviderApps { ${APP_FIELDS} } }`)
    const app = res.getProviderApps.find((a: any) => a.package_id === PACKAGE)
    expect(app, `${PACKAGE} среди предложений провайдера у оператора`).toBeTruthy()
    expect(Number(app.price)).toBe(price)
  })

  it('пробный срок: подписка без денег на кошельке, приложение устанавливается сразу, списания нет', async () => {
    const res: any = await subscribe(nodeToken)
    expect(res.subscribePackage.status, res.subscribePackage.error ?? '').toBe('ACTIVATED')
    expect(res.subscribePackage.state).toBe('TRIAL')
    const sub = await appSubscription()
    expect(sub.is_trial).toBe(true)
    expect(await paymentsOf(sub.id)).toEqual([])

    await waitFor('приложение на узле в пробный срок', 3 * 60_000, async () => (await installedOnSlave()).includes(PACKAGE))
    const row = await catalogRow(nodeToken)
    expect(row.subscription?.status).toBe('TRIAL')
    expect(row.installed).toBe(true)
  })

  it('конец пробного срока: хаб списывает первый месяц вперёд, подписка оплачена на месяц, приложение работает', async () => {
    await topUpAtOperator(hubToken, Math.ceil(price) + 100)
    const sub = await appSubscription()
    // Пробный срок стенда — минуты: ждём его конца без подмены сроков.
    const paid = await paymentsReach(sub.id, 1, `первое списание после пробного срока (${trialDays} дн. стенда)`)
    expect(Number(paid[0].amount)).toBe(price)

    const after = await appSubscription()
    expect(after.status).toBe('ACTIVE')
    expect(after.is_trial).toBe(false)
    expect((new Date(after.expires_at).getTime() - Date.now()) / DAY_MS, 'оплачен месяц стенда вперёд').toBeGreaterThan(27)
    expect(await installedOnSlave()).toContain(PACKAGE)
  })

  it('выключение на узле: фронт столу не отдаётся, подписка идёт; включение возвращает фронт', async () => {
    await gqlOnSlave(nodeToken, 'mutation($d:SetCatalogAppEnabledInput!){ setCatalogAppEnabled(data:$d) }', { d: { packageId: PACKAGE, enabled: false } })
    let row = await catalogRow(nodeToken)
    expect(row.enabled).toBe(false)
    expect(row.subscription?.status).toBe('ACTIVE')
    expect(await installedOnSlave(), 'оркестратор фронт держит').toContain(PACKAGE)

    await gqlOnSlave(nodeToken, 'mutation($d:SetCatalogAppEnabledInput!){ setCatalogAppEnabled(data:$d) }', { d: { packageId: PACKAGE, enabled: true } })
    row = await catalogRow(nodeToken)
    expect(row.enabled).toBe(true)
  })

  // Отмена (слово владельца 29.11.2026): «отказался — всё равно до конца
  // периода работает, возврата денег не предусмотрено».
  it('отмена: деньги не возвращаются, приложение работает до конца оплаченного периода; возобновление до срока — без нового списания', async () => {
    const before = (await nodeBilling(nodeToken)).available
    const sub = await appSubscription()

    const res: any = await unsubscribeOnSlave(nodeToken, PACKAGE)
    expect(res.unsubscribePackage.status, res.unsubscribePackage.error ?? '').toBe('CANCELLED')
    const row = await catalogRow(nodeToken)
    expect(row.subscription?.status, 'узел показывает отменённую подписку до конца периода').toBe('CANCELLED')
    expect(row.subscription?.expiresAt).toBe(new Date(sub.expires_at).toISOString())
    expect((await nodeBilling(nodeToken)).available, 'деньги не возвращаются').toBe(before)
    await staysInstalled()

    const resumed: any = await subscribe(nodeToken)
    expect(resumed.subscribePackage.status, resumed.subscribePackage.error ?? '').toBe('ALREADY_ACTIVE')
    const again = await appSubscription()
    expect(again.id, 'та же подписка').toBe(sub.id)
    expect(again.status).toBe('ACTIVE')
    expect(await paymentsOf(sub.id), 'нового списания нет').toHaveLength(1)

    expect((await unsubscribeOnSlave(nodeToken, PACKAGE)).unsubscribePackage.status).toBe('CANCELLED')
  })

  it('конец оплаченного периода после отмены: каталог закрывает доступ, узел снимает приложение', async () => {
    const sub = (await subscriptionsOf(COOP)).find(s => isAppSubscription(s, PACKAGE) && s.status === 'CANCELLED')
    expect(sub, 'отменённая подписка').toBeTruthy()
    dueNow(sub.id)
    await waitFor('приложение снято после конца периода', 5 * 60_000, async () =>
      !(await installedOnSlave()).includes(PACKAGE))
    expect((await catalogRow(nodeToken)).subscription).toBeNull()
  })

  // Оплата вперёд (слово владельца 28.11.2026): без пробного срока первый
  // месяц списывается сразу, поэтому без остатка подписка не оформляется.
  it('повторная подписка: пробного срока нет, без остатка подписка не оформляется, отказ называет остаток и сумму', async () => {
    const row = await catalogRow(nodeToken)
    expect(row.trialDays, 'пробный срок одноразовый').toBe(0)
    const before = await nodeBilling(nodeToken)
    expect(before.available, 'после первого месяца остаток меньше цены').toBeLessThan(price)

    const res: any = await subscribe(nodeToken)
    expect(res.subscribePackage.status).toBe('FAILED')
    expect(res.subscribePackage.error).toContain(price.toFixed(2))
    expect(res.subscribePackage.error).toContain(before.available.toFixed(2))
    expect(await appSubscription(), 'провайдер подписку не заводит').toBeNull()
  })

  it('пополнение и подписка: строка счёта ждёт первого списания, до списания приложение не устанавливается', async () => {
    await topUpAtOperator(hubToken, Math.ceil(price) * 2)
    await waitFor('остаток у оператора покрывает месяц', 2 * 60_000, async () =>
      (await nodeBilling(nodeToken)).available >= price)

    const res: any = await subscribe(nodeToken)
    expect(res.subscribePackage.status, res.subscribePackage.error ?? '').toBe('ACTIVATED')
    const sub = await appSubscription()
    expect(sub.is_trial).toBe(false)
    if ((await paymentsOf(sub.id)).length === 0)
      expect(await installedOnSlave(), 'до списания доступа нет').not.toContain(PACKAGE)
  })

  it('первое списание: хаб списывает месяц вперёд, узел устанавливает приложение; в счёте нет хостинга', async () => {
    const sub = await appSubscription()
    const paid = await paymentsReach(sub.id, 1, 'первое списание новой подписки')
    expect(Number(paid[0].amount)).toBe(price)
    expect(paid[0].extended_days).toBe(30)
    await waitFor('приложение на узле после списания', 3 * 60_000, async () => (await installedOnSlave()).includes(PACKAGE))

    const nodeLine = (await nodeBilling(nodeToken)).lines.find((s: any) => s.packageId === PACKAGE)
    expect(Number(nodeLine?.price)).toBe(price)
    // 28.11.2026 стенд выставил partner1 долг 3 500 ₽ за сервер, которого у
    // провайдера нет, и приложение за 100 ₽ требовало 3 600 ₽.
    const bill = await provider<any>('GET', `/subscriptions/billing-summary/${COOP}`)
    expect(bill.items.filter((i: any) => /хостинг/i.test(i.subscription_type_name)), 'хостинга в счёте нет').toEqual([])
  })

  it('продление: наступил срок — хаб списывает следующий месяц, подписка продлена ещё на месяц', async () => {
    const sub = await appSubscription()
    const due = dueNow(sub.id)
    const paid = await paymentsReach(sub.id, 2, 'продление хабом')
    expect(Number(paid[paid.length - 1].amount)).toBe(price)
    const after = await appSubscription()
    expect((new Date(after.expires_at).getTime() - new Date(due).getTime()) / DAY_MS, 'срок продлён на месяц стенда').toBeGreaterThan(27)
    expect(await installedOnSlave()).toContain(PACKAGE)
  })

  it('неоплата: остатка не хватает, срок наступил — подписка просрочена, после льготного срока каталог закрывает доступ и узел снимает приложение', async () => {
    expect((await nodeBilling(nodeToken)).available, 'остаток меньше цены месяца').toBeLessThan(price)
    const sub = await appSubscription()
    dueNow(sub.id)
    await waitFor('подписка просрочена', 3 * 60_000, async () =>
      (await appSubscription())?.status === 'EXPIRED')
    expect(await paymentsOf(sub.id), 'хаб не списал').toHaveLength(2)
    expect((await catalogRow(nodeToken)).subscription?.status).toBe('EXPIRED')

    await waitFor('приложение снято после льготного срока', 10 * 60_000, async () =>
      !(await installedOnSlave()).includes(PACKAGE))
  }, 15 * 60_000)
})
