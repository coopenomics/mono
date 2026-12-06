/**
 * Приложения каталога из своих репозиториев на узле partner1 (фаза apps
 * сценария two-coop, 03.12.2026).
 *
 * Приложения, вынесенные из ядра (карта кооператора, стол связи, робот совета,
 * рассылки, анкета по ИНН, кооперативный участок), проверяются сквозными
 * тестами против установленного приложения. Стенд устанавливает их тем путём, каким
 * их получает кооператив:
 *
 *   1. издатель выпускает пакет в каталог стенда (`publishApp`: образ
 *      бэкенда, npm-пакет, заявка, одобрение модератора);
 *   2. председатель partner1 подписывается на пакет;
 *   3. председатель соглашается на права ядра, которые запрашивает выпуск;
 *   4. оркестратор узла запускает контейнер бэкенда, подграф в шлюзе и фронт.
 *
 * Вход: APPS_DIR — папка с клонами репозиториев приложений (по одному на
 * подпапку; фронт уже собран), список и порядок — по алфавиту подпапок; APPS —
 * необязательный список подпапок через пробел вместо всех. Прочие переменные —
 * как у publish-exampleapp.ts и tests/shared/two-coop.ts.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { partner1Keys } from '../init/partner1-key'
import { waitFor } from '../tests/shared/stand'
import {
  catalogRow,
  containerRunning,
  gqlOnSlave,
  installedOnSlave,
  loginOnSlave,
  subgraphsOnSlave,
  subscribeOnSlave,
} from '../tests/shared/two-coop'
import { publishApp } from './publish-exampleapp'
import { ROBOT_PACKAGE, delegateStandRobotKeys } from './robot-keys'

const APPS_DIR = process.env.APPS_DIR || ''

interface AppPackage {
  dir: string
  packageId: string
  hasFrontend: boolean
}

/** Пакеты приложений из клонов репозиториев. */
export function appPackages(): AppPackage[] {
  if (!APPS_DIR)
    throw new Error('укажите APPS_DIR')
  const only = (process.env.APPS || '').split(/\s+/).filter(Boolean)
  return readdirSync(APPS_DIR, { withFileTypes: true })
    .filter(e => e.isDirectory() && (!only.length || only.includes(e.name)))
    .map(e => join(APPS_DIR, e.name))
    .filter(dir => existsSync(join(dir, 'package.json')))
    .sort()
    .map((dir) => {
      const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
      return { dir, packageId: manifest.name as string, hasFrontend: Boolean(manifest.coopenomics?.frontend) }
    })
}

/** Короткое имя пакета — имя контейнера и подграфа. */
const shortName = (packageId: string) => packageId.slice(packageId.indexOf('/') + 1)

/** Подписка, согласие на права и ожидание установки на partner1. */
export async function installOnSlave(nodeToken: string, app: AppPackage): Promise<void> {
  const { packageId } = app
  // Витрина узла показывает пакет только с ценой провайдера подключения, а
  // провайдер забирает новые пакеты каталога раз в 10 минут (CatalogAppsService
  // .syncPackagesCron, '0 */10 * * * *'). Выпуск, одобренный сразу после забора,
  // ждёт следующего — предел ожидания больше периода (запуск CI 47119753914:
  // chatcoop одобрен в 14:20:22, забор шёл в 14:20:00, витрина ждала 180 с).
  const row = await waitFor(`${packageId} на витрине partner1`, 12 * 60_000, async () => catalogRow(nodeToken, packageId))
  if (!row.subscription) {
    const res: any = await subscribeOnSlave(nodeToken, packageId)
    if (!['ACTIVATED', 'ALREADY_ACTIVE'].includes(res.subscribePackage.status))
      throw new Error(`подписка partner1 на ${packageId}: ${res.subscribePackage.error ?? res.subscribePackage.status}`)
  }

  const rights: any = await gqlOnSlave(nodeToken, 'query($p:String!){ catalogAppRights(packageId:$p){ requested { ports chainActions } } }', { p: packageId })
  const requested = rights.catalogAppRights.requested
  await gqlOnSlave(
    nodeToken,
    'mutation($d:GrantCatalogAppRightsInput!){ grantCatalogAppRights(data:$d){ packageId } }',
    { d: { packageId, ports: requested.ports, chainActions: requested.chainActions } },
  )
  console.log(`✓ ${packageId}: права ядра согласованы (портов ${requested.ports.length}, действий цепи ${requested.chainActions.length})`)

  await waitFor(`контейнер ${packageId} на partner1`, 6 * 60_000, async () => containerRunning(packageId))
  await waitFor(`подграф ${packageId} в шлюзе partner1`, 4 * 60_000, async () =>
    (await subgraphsOnSlave()).some(n => n.includes(shortName(packageId))))
  if (app.hasFrontend)
    await waitFor(`фронт ${packageId} на partner1`, 4 * 60_000, async () => (await installedOnSlave()).includes(packageId))
  console.log(`✓ ${packageId} установлен на partner1`)
}

export async function installApps(): Promise<void> {
  const apps = appPackages()
  if (!apps.length)
    throw new Error(`в ${APPS_DIR} нет приложений`)
  // APPS_STEP=publish — только выпуск: основной стенд выпускает приложения до
  // старта провайдера, и провайдер забирает их из каталога при старте, без
  // ожидания своего забора раз в 10 минут. APPS_STEP=install — только
  // подписка и установка уже выпущенных.
  const step = process.env.APPS_STEP || 'all'
  if (step !== 'install') {
    for (const app of apps)
      await publishApp(app.dir)
  }
  if (step === 'publish')
    return
  // Ключ председателя узла: partner1 — свой ключ связки, ведущий voskhod
  // основного стенда — APPS_NODE_WIF.
  const nodeToken = await loginOnSlave(process.env.APPS_NODE_WIF || (await partner1Keys()).privateKey)
  for (const app of apps)
    await installOnSlave(nodeToken, app)
  // Основной стенд: ключи стенда роботу передают члены совета (robot-keys.ts).
  if (process.env.APPS_ROBOT_KEYS === '1' && apps.some(app => app.packageId === ROBOT_PACKAGE))
    await delegateStandRobotKeys()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  installApps().catch((e) => {
    console.error('✗', e instanceof Error ? e.message : e)
    process.exit(1)
  })
}
