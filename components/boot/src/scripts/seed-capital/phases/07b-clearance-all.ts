/**
 * Фаза 07b — массовый автодопуск.
 *
 * Подписывает приложение к УХД (`getclearance` + `confirmapprv`) от лица
 * каждого пайщика-участника к Проекту-48 и Компоненту-49. После этой фазы
 * у всех трёх контрибьюторов (ant / ivanpetrov / ekaterina) подтверждён
 * допуск к обоим — пайщик считается «участником», `permissions.has_clearance`
 * на UI становится true, FAB на странице раскрывает действия (создать
 * артефакт, задачу и т.д.), голос фактически уходит в blockchain.
 *
 * Идемпотентно: signAppendixIfNeeded проверяет contributor.appendixes и
 * пропускает, если допуск уже есть.
 *
 * Зависит от фазы 07 (создан мастер + план; УХД-договоры всех пайщиков
 * `active`).
 */
import { Client } from '@coopenomics/sdk'
import { signedDocumentBy, withFixtureKeys } from '../signed-document'
import { appGraphql } from '../../lib/app-graphql'
import { loginChairman } from '../../lib/chairman-login'
import { CapitalContract, SovietContract } from 'cooptypes'
import { createHash } from 'node:crypto'
import Blockchain from '../../../blockchain'
import config from '../../../configs'

const log = (...a: unknown[]) => console.error('[seed-capital:07b]', ...a)

const COOPNAME = 'voskhod'
const CHAIRMAN = 'ant'

const PROJECT_HASH = createHash('sha256').update('blago:project:48').digest('hex')
const COMPONENT_HASH = createHash('sha256').update('blago:project:49').digest('hex')

// Все контрибьюторы, которым нужен допуск к проекту и компоненту.
const PARTICIPANTS = ['ant', 'ivanpetrov', 'ekaterina'] as const

const FAKE_HASH = '157192b276da23cc84ab078fc8755c051c5f0430bf4802e55718221e6b76c777'
function fakeDocumentSignedBy(signer: string) {
  return signedDocumentBy(signer, FAKE_HASH)
}

interface IContributorRow {
  username?: string
  status?: string
  appendixes?: string[]
}

function makeAppendixHash(username: string, projectHash: string, tag: string): string {
  return createHash('sha256').update(`appendix:${username}:${projectHash}:${tag}`).digest('hex')
}

async function signAppendixIfNeeded(
  blockchain: Blockchain,
  username: string,
  projectHash: string,
  tag: string,
): Promise<void> {
  const rows = await blockchain.getTableRows(
    CapitalContract.contractName.production,
    COOPNAME,
    'contributors',
    1,
    username,
    username,
    2,
    'i64',
  ) as IContributorRow[]
  const row = rows[0]
  if (!row) throw new Error(`Contributor ${username} не найден`)
  if (row.appendixes?.map((h) => h.toLowerCase()).includes(projectHash.toLowerCase())) {
    log(`${username} → ${projectHash.slice(0, 10)}... уже есть допуск, пропуск`)
    return
  }

  const appendixHash = makeAppendixHash(username, projectHash, tag)
  log(`capital::getclearance ${username} → ${projectHash.slice(0, 10)}...`)
  await blockchain.api.transact({
    actions: [{
      account: CapitalContract.contractName.production,
      name: CapitalContract.Actions.GetClearance.actionName,
      authorization: [{ actor: COOPNAME, permission: 'active' }],
      data: {
        coopname: COOPNAME,
        username,
        project_hash: projectHash,
        appendix_hash: appendixHash,
        document: fakeDocumentSignedBy(username),
      },
    }],
  }, { blocksBehind: 3, expireSeconds: 30 })

  // SHIP эмиттит дельту contract_row как net state change между блоками:
  // если строка вставлена и удалена внутри ОДНОГО блока — дельты не будет.
  // apprvappndx сразу же стирает appendix через delete_appendix(); если он
  // попадёт в тот же блок что и getclearance — parser не увидит ни insert,
  // ни delete, и UI/seed-await будут считать что допуск не получен.
  //
  // Эмпирически 700ms (1×block) не хватало: ~1 раз из 6 строка в
  // capital_appendixes теряется, мастер на UI видит «Принять участие» вместо
  // действий. 1500ms (≥3×block) разносит actions гарантированно.
  // См. memory project_parser_loses_appendix_deltas.md.
  await new Promise((resolve) => setTimeout(resolve, 1500))

  log(`soviet::confirmapprv приложение ${username} (${appendixHash.slice(0, 10)}...)`)
  await blockchain.api.transact({
    actions: [{
      account: SovietContract.contractName.production,
      name: SovietContract.Actions.Approves.ConfirmApprove.actionName,
      authorization: [{ actor: COOPNAME, permission: 'active' }],
      data: {
        coopname: COOPNAME,
        username: CHAIRMAN,
        approval_hash: appendixHash,
        approved_document: fakeDocumentSignedBy(CHAIRMAN),
      },
    }],
  }, { blocksBehind: 3, expireSeconds: 30 })
}

export async function phase07b(): Promise<void> {
  const blockchain = new Blockchain(config.network, config.private_keys)
  await blockchain.update_pass_instance()

  // Подписываем приложения для всех пайщиков к обоим хешам — проекту и компоненту.
  // Вход пайщика по паролю перевыпускает ключ аккаунта в цепи, поэтому на время
  // подписания возвращаем ключи фикстур и потом отдаём исходные.
  await withFixtureKeys(blockchain, [...PARTICIPANTS], async () => {
    for (const username of PARTICIPANTS) {
      for (const [hash, tag] of [[PROJECT_HASH, 'project-48'], [COMPONENT_HASH, 'mvp-v1']] as const) {
        await signAppendixIfNeeded(blockchain, username, hash, tag)
      }
    }
  })

  // Дельты `capital::appendixes` индексируются parser'ом и приложением
  // @voskhod/capital с заметной задержкой (race с action `apprvappndx`). UI
  // считает has_clearance по appendixes участника из приложения, поэтому
  // ждём, пока у всех трёх появятся оба допуска — но не дольше 90s. Таблица
  // живёт в базе приложения, а не контроллера, поэтому читаем через GraphQL
  // шлюза, а не напрямую из PostgreSQL.
  const expectedHashes = [PROJECT_HASH.toLowerCase(), COMPONENT_HASH.toLowerCase()]
  const info = await blockchain.getInfo()
  const chainUrl = `${config.network.protocol}://${config.network.host}${config.network.port}`
  const apiUrl = process.env.CONTROLLER_GRAPHQL_URL || 'http://127.0.0.1:2998/v1/graphql'
  const wif = config.private_keys[0]
  if (!wif) throw new Error('EOSIO_PRV_KEY не задан в env')
  const client = Client.create({
    api_url: apiUrl,
    chain_url: chainUrl,
    chain_id: info.chain_id,
    wif,
    username: CHAIRMAN,
  })
  const token = await loginChairman(client, 'ivanov@example.com', wif)

  log(`жду индексации допусков для ${PARTICIPANTS.length} участников...`)
  const deadline = Date.now() + 90_000
  let ready = 0
  while (Date.now() < deadline) {
    ready = 0
    for (const username of PARTICIPANTS) {
      try {
        const { capitalContributor } = await appGraphql<{
          capitalContributor?: { appendixes?: string[] | null } | null
        }>(
          token,
          `query Contributor($data: CapitalGetContributorInput!) {
            capitalContributor(data: $data) { appendixes }
          }`,
          { data: { username } },
        )
        const list = (capitalContributor?.appendixes ?? []).map((h) => h.toLowerCase())
        if (expectedHashes.every((h) => list.includes(h))) ready++
      } catch {
        // приложение ещё не подняло таблицу/подграф — повторим
      }
    }
    if (ready >= PARTICIPANTS.length) break
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  if (ready < PARTICIPANTS.length) {
    log(`предупреждение: допуски проиндексированы у ${ready}/${PARTICIPANTS.length} за 90s`)
  } else {
    log(`допуски проиндексированы: ${ready}/${PARTICIPANTS.length}`)
  }

  log('фаза 07b завершена')
}
