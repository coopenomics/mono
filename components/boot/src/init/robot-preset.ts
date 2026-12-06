/* eslint-disable node/prefer-global/process */
import { SovietContract } from 'cooptypes'
import { IDecisionTypeInfo, decisionTypesRegistry } from '@coopenomics/docs-templates'
import type Blockchain from '../blockchain'
import { GOVERN_SYMBOL, provider } from '../configs'

/** Разрешение аккаунта, ключом которого робот подписывает голоса. */
const ROBOT_PERMISSION = 'robot'

/**
 * Решения, которые на стенде проходят полностью без людей: приём пайщика в
 * кооператив и решения Стола заказов — выдача имущества пайщику, отмена сделки
 * по гарантийному возврату, списание скоропорта. Весь совет вместе с
 * председателем голосует «за» сразу, протоколы подписывает робот: от подачи
 * заявления до исполнения решения не нужно ни одного входа в кабинет. Так
 * видно, за сколько платформа принимает пайщика, выдаёт имущество и отменяет
 * сделку; на боевом контуре режим по каждому типу решения совет выбирает сам.
 *
 * Приём пайщика назван прямо — это решение есть у любого кооператива. Решения
 * Стола заказов берутся из общего реестра, а не перечисляются здесь: появится
 * новое — предустановка подхватит его сама.
 */
function automatedDecisions(): IDecisionTypeInfo[] {
  const registry = decisionTypesRegistry
  return [
    registry.joincoop,
    ...Object.values(registry).filter(info => info.extension === 'market'),
  ]
}

/**
 * Ключ робота для стенда выводится из строки, а не случаен: после перезагрузки
 * цепи он тот же самый и восстанавливается, не заглядывая в базу. Годится
 * только для стендов — на боевом контуре ключ создаёт член совета у себя на
 * устройстве и роботу отдаёт только копию.
 */
export async function standRobotKey(member: string): Promise<{ wif: string, pub: string }> {
  const ecc = (await import('eosjs-ecc')).default ?? (await import('eosjs-ecc'))
  const wif: string = ecc.seedPrivate(`soviet-robot:${provider}:${member}`)
  return { wif, pub: ecc.privateToPublic(wif) }
}

/** Отдельное разрешение аккаунта с ключом робота и привязка к голосованию. */
async function issueRobotPermission(bc: Blockchain, member: string, pub: string) {
  await bc.update_pass_instance()
  await bc.api.transact({
    actions: [{
      account: 'eosio',
      name: 'updateauth',
      authorization: [{ actor: member, permission: 'active' }],
      data: {
        account: member,
        permission: ROBOT_PERMISSION,
        parent: 'active',
        auth: { threshold: 1, keys: [{ key: pub, weight: 1 }], accounts: [], waits: [] },
      },
    }],
  }, { blocksBehind: 3, expireSeconds: 30 })

  for (const type of SovietContract.robotLinkedActions) {
    try {
      await bc.api.transact({
        actions: [{
          account: 'eosio',
          name: 'linkauth',
          authorization: [{ actor: member, permission: 'active' }],
          data: { account: member, code: SovietContract.contractName.production, type, requirement: ROBOT_PERMISSION },
        }],
      }, { blocksBehind: 3, expireSeconds: 30 })
    }
    catch (e: any) {
      // Повторная загрузка на той же цепи: привязка уже стоит.
      if (!/same as old/.test(String(e?.message ?? e)))
        throw e
    }
  }
}

/** Запись в реестре автоматизаций контракта совета. */
async function automate(
  bc: Blockchain,
  boardId: number,
  member: string,
  voteTypes: string[],
  authorizeTypes: string[],
) {
  await bc.update_pass_instance()
  await bc.api.transact({
    actions: [{
      account: SovietContract.contractName.production,
      name: SovietContract.Actions.Decisions.Automate.actionName,
      authorization: [{ actor: member, permission: 'active' }],
      data: {
        coopname: provider,
        board_id: boardId,
        member,
        permission_name: ROBOT_PERMISSION,
        vote_types: voteTypes,
        // Режим повтора за другим членом совета на стенде не нужен: каждый
        // голосует сам и сразу, ждать первого голоса не за кем.
        follow_rules: [],
        authorize_types: authorizeTypes,
        limit: `0.0000 ${GOVERN_SYMBOL}`,
        expires_at: '1970-01-01T00:00:00',
      },
    }],
  }, { blocksBehind: 3, expireSeconds: 30 })
}

/** Совет кооператива: идентификатор, председатель и остальные голосующие члены. */
async function readSoviet(bc: Blockchain) {
  const boards: any[] = await bc.getTableRows(SovietContract.contractName.production, provider, 'boards', 100)
  const board = boards.find(b => String(b.type) === 'soviet')
  if (!board)
    throw new Error('Совет кооператива не найден: предустановка робота невозможна')

  const members: any[] = board.members ?? []
  const chairman = members.find(m => String(m.position) === 'chairman')
  if (!chairman)
    throw new Error('В совете нет председателя: предустановка робота невозможна')

  return {
    boardId: Number(board.id),
    chairman: String(chairman.username),
    voters: members
      .filter(m => m.is_voting && String(m.username) !== String(chairman.username))
      .map(m => String(m.username)),
  }
}

/**
 * Предустановка робота решений совета для стенда.
 *
 * Совет из пяти человек — это пять входов в кабинет на каждое решение. После
 * предустановки их нет вовсе: приём пайщика, выдача имущества пайщику и отмена
 * сделки по гарантийному возврату проходят целиком на роботе — весь совет
 * вместе с председателем голосует сразу, протоколы подписывает робот.
 *
 * Робот — приложение каталога @voskhod/autoboard (487-49). Предустановка
 * готовит разрешения и реестр автоматизаций в цепи и ключи стенда; решения
 * считает приложение, когда председатель установит его из каталога.
 */
export async function installRobotPreset(blockchain: Blockchain): Promise<void> {
  if (!process.env.SERVER_SECRET) {
    console.log('SERVER_SECRET не задан — предустановка робота пропущена')
    return
  }

  const { boardId, chairman, voters } = await readSoviet(blockchain)
  for (const member of [chairman, ...voters]) {
    const key = await standRobotKey(member)
    await issueRobotPermission(blockchain, member, key.pub)
  }

  const decisions = automatedDecisions()
  const types = decisions.map(info => info.type)

  // Голосуют все и сразу — и председатель, и остальные члены совета; протоколы
  // подписывает робот ключом председателя. Решение проходит от появления
  // повестки до исполнения без единого живого голоса.
  await automate(blockchain, boardId, chairman, types, types)
  for (const member of voters)
    await automate(blockchain, boardId, member, types, [])

  // Ключ стенда роботу передают члены совета после установки приложения
  // «Робот совета» — мутацией приложения, как с рабочего стола
  // (two-coop/robot-keys.ts). Ядро ключей робота не хранит.

  console.log(`
Робот совета предустановлен — решения проходят без людей:
 - голосуют сразу председатель ${chairman} и остальные члены совета ${voters.join(', ')};
 - протоколы подписывает робот ключом председателя;
 - автоматизированы: ${decisions.map(info => `${info.title} (${info.type})`).join('; ')}.
Решения стенд считает после установки приложения «Робот совета» (@voskhod/autoboard) из каталога.
`)
}
