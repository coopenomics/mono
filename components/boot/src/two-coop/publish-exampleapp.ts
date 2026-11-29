/**
 * Выпуск приложения @voskhod/exampleapp в каталог стенда путём издателя
 * (задание каталога Blackbox, 29.11.2026).
 *
 * Демо-приложение кладётся фикстурой прямо в базу каталога, а exampleapp идёт
 * тем же путём, каким его выпускает издатель:
 *
 *   1. председатель ВОСХОДа на столе разработчика назначает себя издателем
 *      пакета (addAppsPublisher) и выпускает ключ издателя (issueMyPublisherToken);
 *   2. scripts/catalog-release.sh набора издателя (components/app-kit) собирает
 *      образ бэкенда, кладёт его в каталог (`docker push` ключом издателя),
 *      публикует npm-пакет и подаёт заявку на выпуск;
 *   3. издатель назначает цену (setAppsPackagePricing);
 *   4. модератор одобряет заявку (approveModeration) с областью «все».
 *
 * У exampleapp есть права ядра (четыре порта и действие цепи) и контейнер с
 * бэкендом: на нём тест проверяет согласие председателя на права.
 *
 * Переменные: API_URL (GraphQL узла voskhod), CATALOG_URL (catalog-delivery
 * стенда), PACKAGE_DIR (папка exampleapp в коде каталога), CHAIN_ID (подсеть
 * стенда — в манифест пакета).
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { CHAIRMAN, gqlAs, loginAs } from '../tests/marketplace/chainHelpers'

const PACKAGE = '@voskhod/exampleapp'
const CATALOG_URL = process.env.CATALOG_URL || 'http://127.0.0.1:3001'
const PACKAGE_DIR = process.env.PACKAGE_DIR || ''
const CHAIN_ID = process.env.CHAIN_ID || ''
const RELEASE_SCRIPT = resolve(__dirname, '../../../app-kit/scripts/catalog-release.sh')

async function main(): Promise<void> {
  if (!PACKAGE_DIR || !CHAIN_ID)
    throw new Error('укажите PACKAGE_DIR и CHAIN_ID')

  // Подсеть стенда — в манифест: каталог показывает пакет только совместимым подсетям.
  const manifestPath = join(PACKAGE_DIR, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.catalog = { ...(manifest.catalog ?? {}), compatibleSubnets: [CHAIN_ID] }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)

  const token = await loginAs(CHAIRMAN)

  try {
    await gqlAs(token, 'mutation($d:AppsPublisherAssignmentInputDTO!){ addAppsPublisher(data:$d){ username packageId } }', {
      d: { username: CHAIRMAN.account, packageId: PACKAGE },
    })
    console.log(`✓ издатель ${PACKAGE}: ${CHAIRMAN.account}`)
  }
  catch (e) {
    // Повтор на том же стенде: назначение уже есть.
    if (!/уже|already|exists|conflict/i.test(String(e)))
      throw e
  }

  const issued: any = await gqlAs(token, 'mutation($d:IssueMyPublisherTokenInputDTO!){ issueMyPublisherToken(data:$d){ status token error } }', {
    d: { packageIds: [PACKAGE], allPackages: false, label: 'blackbox' },
  })
  const publisherToken = issued.issueMyPublisherToken.token
  if (issued.issueMyPublisherToken.status !== 'CREATED' || !publisherToken)
    throw new Error(`ключ издателя не выпущен: ${issued.issueMyPublisherToken.error ?? issued.issueMyPublisherToken.status}`)
  console.log('✓ ключ издателя выпущен')

  execFileSync('bash', [RELEASE_SCRIPT], {
    stdio: 'inherit',
    env: {
      ...process.env,
      CATALOG_URL,
      CATALOG_PUBLISHER_TOKEN: publisherToken,
      PACKAGE_DIR,
      RELEASE_BRIEF: 'Blackbox: приложение с правами ядра и контейнером',
    },
  })

  // Бесплатное приложение без пробного срока: путь прав не зависит от оплаты.
  await gqlAs(token, 'mutation($d:SetAppsPackagePricingInputDTO!){ setAppsPackagePricing(data:$d){ packageId rubPerMonth } }', {
    d: { packageId: PACKAGE, rubPerMonth: 0, trialDays: 0 },
  })
  console.log('✓ цена: бесплатно')

  const pending: any = await gqlAs(token, '{ appsCatalogPendingModerations { id packageId version status } }')
  const request = pending.appsCatalogPendingModerations.find((m: any) => m.packageId === PACKAGE)
  if (!request)
    throw new Error(`заявки ${PACKAGE} на модерации нет`)
  const approved: any = await gqlAs(token, 'mutation($d:ApproveModerationInputDTO!){ approveModeration(data:$d){ status error } }', {
    d: { moderationId: request.id, scope: { type: 'ALL' } },
  })
  if (!['APPLIED', 'PENDING_CHAIN'].includes(approved.approveModeration.status))
    throw new Error(`выпуск ${PACKAGE}@${request.version} не одобрен: ${approved.approveModeration.error ?? approved.approveModeration.status}`)
  console.log(`✓ ${PACKAGE}@${request.version} одобрен: ${approved.approveModeration.status}`)
}

main().catch((e) => {
  console.error('✗', e instanceof Error ? e.message : e)
  process.exit(1)
})
