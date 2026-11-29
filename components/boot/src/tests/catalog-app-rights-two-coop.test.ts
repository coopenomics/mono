/**
 * Права ядра приложения каталога на связке двух кооперативов (487-37,
 * задание каталога Blackbox, 29.11.2026).
 *
 * Приложение @voskhod/exampleapp выпущено путём издателя
 * (src/two-coop/publish-exampleapp.ts): контейнер с бэкендом, четыре порта ядра
 * и действие цепи eosio::refund. Тест ведёт председателя partner1:
 *
 *   1. права приложения узел берёт у каталога до подписки — председатель
 *      видит, что запрашивает приложение;
 *   2. без согласия председателя ядро не выпускает приложению ключ: подписка
 *      оформлена, но приложение не устанавливается, страница показывает
 *      запрос прав;
 *   3. согласие на запрошенные права — узел устанавливает фронт, контейнер
 *      бэкенда и подграф в шлюзе;
 *   4. обновление без новых прав каталог активирует сразу, узел обновляет
 *      приложение сам;
 *   5. обновление с новым действием цепи при выключенном автоприёме ждёт
 *      председателя: работает прежняя версия, страница показывает запрос;
 *      согласие — узел обновляет (ручное обновление);
 *   6. при включённом автоприёме обновление с новым правом узел устанавливает сам
 *      (автоматическое обновление; признак включён всем приложениям по
 *      решению владельца 28.11.2026, переключатель на столе скрыт);
 *   7. отписка снимает фронт, контейнер и подграф.
 *
 * Приложение бесплатное: путь прав не зависит от оплаты (оплату проверяет
 * catalog-apps-two-coop).
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { partner1Keys } from '../init/partner1-key'
import { EXAMPLE_APP, publishExampleApp } from '../two-coop/publish-exampleapp'
import { waitFor } from './shared/stand'
import {
  appSubscription,
  catalogRow,
  containerRunning,
  frontendVersionOnSlave,
  gqlOnSlave,
  installedOnSlave,
  loginOnSlave,
  subgraphsOnSlave,
  subscribeOnSlave,
  unsubscribeOnSlave,
} from './shared/two-coop'

const PACKAGE = EXAMPLE_APP
const RIGHTS_FIELDS = 'packageId version requested { ports chainActions } granted { ports chainActions } pending { ports chainActions }'
/** Опрос оркестратора — раз в 15 секунд: четыре опроса без установки — ответ. */
const WATCHER_ROUNDS_MS = 60_000

async function rightsOf(token: string): Promise<any> {
  const res: any = await gqlOnSlave(token, `query($p:String!){ catalogAppRights(packageId:$p){ ${RIGHTS_FIELDS} } }`, { p: PACKAGE })
  return res.catalogAppRights
}

const hasSubgraph = async () => (await subgraphsOnSlave()).some(n => n.includes('exampleapp'))

async function setAutoAccept(token: string, enabled: boolean): Promise<void> {
  await gqlOnSlave(token, `mutation($d:SetCatalogAppRightsAutoAcceptInputDTO!){ setCatalogAppRightsAutoAccept(data:$d){ autoAccept } }`, {
    d: { packageId: PACKAGE, enabled },
  })
}

/** Узел обновил приложение до версии: оркестратор поставил фронт этой версии. */
function versionReached(version: string) {
  return waitFor(`${PACKAGE}@${version} на узле partner1`, 6 * 60_000, async () =>
    (await frontendVersionOnSlave(PACKAGE)) === version)
}

describe('права ядра приложения каталога: запрос → без согласия не устанавливается → согласие → установка → отписка', () => {
  let nodeToken: string
  let requested: { ports: string[], chainActions: string[] }

  beforeAll(async () => {
    nodeToken = await loginOnSlave((await partner1Keys()).privateKey)
    if (await appSubscription(PACKAGE))
      await unsubscribeOnSlave(nodeToken, PACKAGE)
  })

  it('до подписки узел показывает права, которые запрашивает выпуск в каталоге; согласия ещё нет', async () => {
    const row = await catalogRow(nodeToken, PACKAGE)
    expect(row, `${PACKAGE} на витрине узла partner1`).toBeTruthy()
    expect(row.subscription).toBeNull()

    const rights = await rightsOf(nodeToken)
    requested = rights.requested
    expect(requested, 'перечень прав получен из каталога').toBeTruthy()
    expect(requested.ports).toEqual(expect.arrayContaining(['accessToken', 'cooperativeVars', 'document', 'chain']))
    expect(requested.chainActions).toContain('eosio::refund')
    expect(rights.granted.ports).toEqual([])
    expect(rights.granted.chainActions).toEqual([])
  })

  it('без согласия: подписка оформлена, приложение не устанавливается, страница показывает запрос прав', async () => {
    const res: any = await subscribeOnSlave(nodeToken, PACKAGE)
    expect(res.subscribePackage.status, res.subscribePackage.error ?? '').toBe('ACTIVATED')
    expect(await appSubscription(PACKAGE), 'подписка у провайдера').toBeTruthy()

    // Отрицательное утверждение держится несколько опросов оркестратора.
    // timing: timeout — опрос подписок оркестратором идёт раз в 15 секунд
    await new Promise(r => setTimeout(r, WATCHER_ROUNDS_MS))
    expect(await installedOnSlave(), 'фронт без согласия не установлен').not.toContain(PACKAGE)
    expect(containerRunning(PACKAGE), 'контейнер без согласия не запущен').toBe(false)
    expect((await catalogRow(nodeToken, PACKAGE)).rightsPending, 'страница показывает запрос прав').toBe(true)
  })

  it('согласие председателя: узел устанавливает фронт, контейнер бэкенда и подграф в шлюзе', async () => {
    const granted: any = await gqlOnSlave(
      nodeToken,
      `mutation($d:GrantCatalogAppRightsInputDTO!){ grantCatalogAppRights(data:$d){ ${RIGHTS_FIELDS} } }`,
      { d: { packageId: PACKAGE, ports: requested.ports, chainActions: requested.chainActions } },
    )
    expect(granted.grantCatalogAppRights.granted.ports).toEqual(expect.arrayContaining(requested.ports))
    expect(granted.grantCatalogAppRights.granted.chainActions).toEqual(expect.arrayContaining(requested.chainActions))

    await waitFor('фронт приложения на узле partner1', 4 * 60_000, async () =>
      (await installedOnSlave()).includes(PACKAGE))
    await waitFor('контейнер бэкенда запущен', 4 * 60_000, async () => containerRunning(PACKAGE))
    await waitFor('подграф приложения в шлюзе', 4 * 60_000, hasSubgraph)
    const row = await catalogRow(nodeToken, PACKAGE)
    expect(row.installed).toBe(true)
    expect(row.rightsPending).toBe(false)
  })

  it('обновление без новых прав: каталог активирует выпуск сразу, узел обновляет приложение сам', async () => {
    const version = await publishExampleApp({ version: '0.3.1' })
    await versionReached(version)
    expect(containerRunning(PACKAGE), 'контейнер новой версии запущен').toBe(true)
    expect((await catalogRow(nodeToken, PACKAGE)).rightsPending).toBe(false)
  })

  it('ручное обновление: новое действие цепи при выключенном автоприёме ждёт председателя, работает прежняя версия; согласие — узел обновляет', async () => {
    await setAutoAccept(nodeToken, false)
    const version = await publishExampleApp({ version: '0.3.2', extraChainActions: ['eosio::powerup'] })

    await waitFor('узел записал запрос новых прав', 6 * 60_000, async () =>
      (await rightsOf(nodeToken)).pending?.chainActions?.includes('eosio::powerup'))
    expect((await catalogRow(nodeToken, PACKAGE)).rightsPending, 'страница показывает запрос').toBe(true)
    expect(await frontendVersionOnSlave(PACKAGE), 'работает прежняя версия').toBe('0.3.1')

    const pending = (await rightsOf(nodeToken)).pending
    await gqlOnSlave(nodeToken, `mutation($d:GrantCatalogAppRightsInputDTO!){ grantCatalogAppRights(data:$d){ packageId } }`, {
      d: { packageId: PACKAGE, ports: pending.ports, chainActions: pending.chainActions },
    })
    await versionReached(version)
    expect((await rightsOf(nodeToken)).granted.chainActions).toContain('eosio::powerup')
  })

  it('автоматическое обновление: при включённом автоприёме обновление с новым правом узел устанавливает сам', async () => {
    await setAutoAccept(nodeToken, true)
    const version = await publishExampleApp({ version: '0.3.3', extraChainActions: ['eosio::buyram'] })
    await versionReached(version)
    expect((await rightsOf(nodeToken)).granted.chainActions).toContain('eosio::buyram')
    expect((await catalogRow(nodeToken, PACKAGE)).rightsPending).toBe(false)
  })

  it('отписка: узел снимает фронт, контейнер и подграф', async () => {
    const res: any = await unsubscribeOnSlave(nodeToken, PACKAGE)
    expect(res.unsubscribePackage.status, res.unsubscribePackage.error ?? '').toBe('CANCELLED')
    await waitFor('фронт снят', 3 * 60_000, async () => !(await installedOnSlave()).includes(PACKAGE))
    await waitFor('контейнер остановлен', 3 * 60_000, async () => !containerRunning(PACKAGE))
    await waitFor('подграф снят', 3 * 60_000, async () => !(await hasSubgraph()))
  })
})
