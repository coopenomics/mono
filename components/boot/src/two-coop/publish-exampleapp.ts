/**
 * Выпуск приложения в каталог стенда путём издателя (задание каталога
 * Blackbox, 29.11.2026). Пакет — любая папка с манифестом каталога:
 * exampleapp из кода каталога или приложение из своего репозитория
 * (`publishApp`, фаза apps сценария two-coop, 03.12.2026).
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
 * Тест прав зовёт `publishExampleApp` для выпусков обновлений: без новых прав
 * (активируется сразу) и с новым действием цепи (модерация).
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
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import process from 'node:process'
import { CHAIRMAN, gqlAs, loginAs } from '../tests/marketplace/chainHelpers'

export const EXAMPLE_APP = '@voskhod/exampleapp'
const CATALOG_URL = process.env.CATALOG_URL || 'http://127.0.0.1:3001'
/** Папка exampleapp в коде каталога. */
const PACKAGE_DIR = process.env.PACKAGE_DIR || ''
const CHAIN_ID = process.env.CHAIN_ID || ''
// Модуль ES: каталог файла — из import.meta.url.
const RELEASE_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../app-kit/scripts/catalog-release.sh')

/**
 * Запрос к узлу voskhod с одним повтором при сетевом отказе. Скрипт выпуска
 * идёт десятки секунд, и `fetch` после паузы берёт из пула соединение, которое
 * узел уже закрыл (keep-alive): первый запрос получает «fetch failed»
 * (29.11.2026, задание каталога Blackbox). Ответ узла с ошибкой не повторяется.
 */
async function gqlNode<T = any>(token: string, query: string, variables?: unknown): Promise<T> {
  try {
    return await gqlAs<T>(token, query, variables)
  }
  catch (e) {
    if (!(e instanceof TypeError))
      throw e
    console.warn(`повтор запроса к узлу после сетевого отказа: ${(e as any).cause?.code ?? e.message}`)
    return gqlAs<T>(token, query, variables)
  }
}

export interface PublishExampleAppOptions {
  /** Версия выпуска; по умолчанию — версия манифеста. */
  version?: string
  /** Действия цепи сверх манифеста: обновление с новыми правами. */
  extraChainActions?: string[]
}

/**
 * Выпустить версию exampleapp путём издателя. Первый выпуск пакета и выпуск с
 * новыми правами каталог отправляет на модерацию — модератор одобряет;
 * обновление без новых прав активируется сразу.
 *
 * @returns версия выпуска
 */
export async function publishExampleApp(opts: PublishExampleAppOptions = {}): Promise<string> {
  if (!PACKAGE_DIR)
    throw new Error('укажите PACKAGE_DIR')
  return publishApp(PACKAGE_DIR, opts)
}

/**
 * Выпустить версию пакета из папки `packageDir` путём издателя. Имя пакета —
 * из его манифеста.
 *
 * @returns версия выпуска
 */
/**
 * Готовый образ приложения `blackbox-app/<папка приложения>:latest`, если его
 * загрузила задача app-images; иначе `undefined` — выпуск соберёт образ сам.
 */
function prebuiltImage(packageDir: string): string | undefined {
  const ref = `blackbox-app/${basename(resolve(packageDir))}:latest`
  try {
    execFileSync('docker', ['image', 'inspect', ref], { stdio: 'ignore' })
    return ref
  }
  catch {
    return undefined
  }
}

export async function publishApp(packageDir: string, opts: PublishExampleAppOptions = {}): Promise<string> {
  if (!CHAIN_ID)
    throw new Error('укажите CHAIN_ID')

  // Подсеть стенда — в манифест: каталог показывает пакет только совместимым
  // подсетям. Версия и новые права — для выпусков обновлений.
  const manifestPath = join(packageDir, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const packageId: string = manifest.name
  manifest.catalog = { ...(manifest.catalog ?? {}), compatibleSubnets: [CHAIN_ID] }
  if (opts.version)
    manifest.version = opts.version
  if (opts.extraChainActions?.length) {
    const actions = new Set<string>([...(manifest.coopenomics.chainActions ?? []), ...opts.extraChainActions])
    manifest.coopenomics.chainActions = [...actions]
  }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  const version: string = manifest.version

  const token = await loginAs(CHAIRMAN)

  // Каталог узнаёт кооператив от провайдера его тактом: сразу после старта
  // провайдера каталог не выпускает узлу ключ доступа. Стол разработчика
  // открывается только с допуском каталога (белый список издателей, 29.11.2026),
  // поэтому назначение издателя и выпуск ключа повторяются до трёх минут.
  const deadline = Date.now() + 3 * 60_000
  for (;;) {
    try {
      await gqlNode(token, 'mutation($d:AppsPublisherAssignmentInputDTO!){ addAppsPublisher(data:$d){ username packageId } }', {
        d: { username: CHAIRMAN.account, packageId },
      })
      console.log(`✓ издатель ${packageId}: ${CHAIRMAN.account}`)
      break
    }
    catch (e) {
      // Повтор: назначение уже есть.
      if (/уже|already|exists|conflict/i.test(String(e)))
        break
      if (!/Недостаточно прав/.test(String(e)) || Date.now() > deadline)
        throw e
      // timing: backoff — каталог ещё не знает кооператив, узел спросит допуск повторно через 10 секунд
      await new Promise(r => setTimeout(r, 10_000))
    }
  }

  let publisherToken: string | null = null
  let lastError = ''
  while (!publisherToken) {
    const issued: any = await gqlNode(token, 'mutation($d:IssueMyPublisherTokenInputDTO!){ issueMyPublisherToken(data:$d){ status token error } }', {
      d: { packageIds: [packageId], allPackages: false, label: `blackbox ${version}` },
    })
    if (issued.issueMyPublisherToken.status === 'CREATED' && issued.issueMyPublisherToken.token) {
      publisherToken = issued.issueMyPublisherToken.token
      break
    }
    lastError = issued.issueMyPublisherToken.error ?? issued.issueMyPublisherToken.status
    if (Date.now() > deadline)
      throw new Error(`ключ издателя не выпущен: ${lastError}`)
    // timing: backoff — каталог ещё не знает кооператив, провайдер передаст его своим тактом
    await new Promise(r => setTimeout(r, 10_000))
  }

  execFileSync('bash', [RELEASE_SCRIPT], {
    stdio: 'inherit',
    env: {
      ...process.env,
      // Образ, собранный задачей app-images один раз на весь запуск blackbox
      // (C28-111): выпуск берёт его готовым, без docker build в каждом наборе.
      IMAGE_SOURCE: prebuiltImage(packageDir),
      CATALOG_URL,
      // Цикл выше выходит только с выпущенным ключом; null тип не исключает.
      CATALOG_PUBLISHER_TOKEN: publisherToken ?? undefined,
      PACKAGE_DIR: packageDir,
      RELEASE_BRIEF: `Blackbox: ${packageId}@${version}`,
    },
  })

  // Бесплатное приложение без пробного срока: путь прав не зависит от оплаты.
  await gqlNode(token, 'mutation($d:SetAppsPackagePricingInput!){ setAppsPackagePricing(data:$d){ packageId rubPerMonth } }', {
    d: { packageId, rubPerMonth: 0, trialDays: 0 },
  })

  const pending: any = await gqlNode(token, '{ appsCatalogPendingModerations { id packageId version status } }')
  const request = pending.appsCatalogPendingModerations.find((m: any) => m.packageId === packageId && m.version === version)
  if (request) {
    const approved: any = await gqlNode(token, 'mutation($d:ApproveModerationInputDTO!){ approveModeration(data:$d){ status error } }', {
      d: { moderationId: request.id, scope: { type: 'ALL' } },
    })
    if (!['APPLIED', 'PENDING_CHAIN'].includes(approved.approveModeration.status))
      throw new Error(`выпуск ${packageId}@${version} не одобрен: ${approved.approveModeration.error ?? approved.approveModeration.status}`)
    console.log(`✓ ${packageId}@${version} одобрен модератором: ${approved.approveModeration.status}`)
  }
  else {
    console.log(`✓ ${packageId}@${version} активирован без модерации`)
  }
  return version
}

// Запуск файлом (фаза exampleapp сценария): первый выпуск пакета.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  publishExampleApp().catch((e) => {
    console.error('✗', e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
