/**
 * Контрактный уровень: защитные проверки контракта совета (ночной аудит
 * зоны mono:contract:soviet, решения владельца 29.12.2026).
 *
 * Проверяются: право председателя на адреса, неизменяемость шаблона
 * программы, минимальный состав совета, знак и валюта операций кошелька,
 * идемпотентность утверждения решения и запрет его отмены после утверждения.
 *
 * Требует стенда после `reboot:extra` с выложенным обновлённым контрактом
 * soviet; состояние совета/программ читается из цепи, поэтому тест не
 * зависит от числа членов совета на стенде.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import Blockchain from '../blockchain'
import config from '../configs'
import { signProtocol } from './shared/signProtocol'
import { signVote } from './shared/signVote'

const COOP = 'voskhod'
const CHAIRMAN = 'ant'
const bc = new Blockchain(config.network, config.private_keys)

let txSeq = 0
async function transact(actions: any[]) {
  await bc.update_pass_instance()
  txSeq = (txSeq + 1) % 600
  return bc.api.transact({ actions }, { blocksBehind: 3, expireSeconds: 30 + txSeq })
}

function action(name: string, data: any, actor = COOP) {
  return {
    account: 'soviet',
    name,
    authorization: [{ actor, permission: 'active' }],
    data,
  }
}

async function sovietRows(table: string, limit = 200): Promise<any[]> {
  return bc.getTableRows('soviet', COOP, table, limit)
}

async function sovietBoard(): Promise<any> {
  const boards = await sovietRows('boards', 10)
  const board = boards.find(b => b.type === 'soviet')
  expect(board, 'на стенде есть совет').toBeTruthy()
  return board
}

async function decisionRow(id: number): Promise<any> {
  const rows = await sovietRows('decisions', 200)
  return rows.find(r => Number(r.id) === id)
}

async function newFreeDecision(): Promise<number> {
  const before = await sovietRows('decisions', 200)
  const maxBefore = before.reduce((max, r) => Math.max(max, Number(r.id)), 0)
  const statement = await signProtocol(CHAIRMAN, `audit-guard-${Date.now()}-${txSeq}`)
  await transact([action('freedecision', {
    coopname: COOP,
    username: CHAIRMAN,
    document: statement,
    meta: '{}',
  }, CHAIRMAN)])
  const after = await sovietRows('decisions', 200)
  const created = after.find(r => Number(r.id) > maxBefore)
  expect(created, 'свободное решение создано').toBeTruthy()
  return Number(created.id)
}

async function approveDecision(id: number): Promise<void> {
  const board = await sovietBoard()
  const voters = (board.members as any[]).filter(m => m.is_voting).map(m => m.username)
  for (const voter of voters) {
    const row = await decisionRow(id)
    if (Number(row?.approved)) return
    if (row?.votes_for?.includes(voter)) continue
    await transact([action('votefor', await signVote(COOP, voter, id), voter)])
  }
  expect(Boolean(Number((await decisionRow(id))?.approved)), 'решение одобрено голосами совета').toBe(true)
}

async function authorizeDecision(id: number) {
  const protocol = await signProtocol(CHAIRMAN, id)
  return transact([action('authorize', {
    coopname: COOP,
    chairman: CHAIRMAN,
    decision_id: id,
    document: protocol,
    permission: 'active',
  })])
}

describe('контракт совета: защитные проверки', () => {
  beforeAll(async () => {
    await bc.update_pass_instance()
  })

  it('адреса кооператива меняет только действующий председатель', async () => {
    const marker = `audit-${Date.now()}`
    const data = {
      full_address: marker,
      latitude: '',
      longitude: '',
      country: '',
      state: '',
      city: '',
      district: '',
      street: '',
      house_number: '',
      building_section: '',
      unit_number: '',
      directions: '',
      phone_number: '',
      email: `${marker}@example.com`,
      business_hours: '',
      meta: '{}',
    }

    await expect(transact([action('creaddress', {
      coopname: COOP,
      chairman: 'petr',
      braname: '',
      data,
    }, 'petr')])).rejects.toThrow(/SOVIET_CHAIRMAN_ONLY/)

    await transact([action('creaddress', {
      coopname: COOP,
      chairman: CHAIRMAN,
      braname: '',
      data,
    }, CHAIRMAN)])
    const created = (await sovietRows('addresses', 500)).find(a => a.data?.full_address === marker)
    expect(created, 'адрес создан председателем').toBeTruthy()
    const addressId = Number(created.id)

    await expect(transact([action('editaddress', {
      coopname: COOP,
      chairman: 'petr',
      braname: '',
      address_id: addressId,
      data: { ...data, full_address: `${marker}-hacked` },
    }, 'petr')])).rejects.toThrow(/SOVIET_CHAIRMAN_ONLY/)

    await expect(transact([action('deladdress', {
      coopname: COOP,
      chairman: 'petr',
      address_id: addressId,
    }, 'petr')])).rejects.toThrow(/SOVIET_CHAIRMAN_ONLY/)

    await transact([action('editaddress', {
      coopname: COOP,
      chairman: CHAIRMAN,
      braname: '',
      address_id: addressId,
      data: { ...data, full_address: `${marker}-edit` },
    }, CHAIRMAN)])
    await transact([action('deladdress', {
      coopname: COOP,
      chairman: CHAIRMAN,
      address_id: addressId,
    }, CHAIRMAN)])
    const left = (await sovietRows('addresses', 500)).find(a => Number(a.id) === addressId)
    expect(left, 'адрес удалён председателем').toBeUndefined()
  }, 240_000)

  it('шаблон оферты программы нельзя подменить через editprog', async () => {
    const programs = await sovietRows('programs', 20)
    expect(programs.length, 'на стенде есть программа').toBeGreaterThan(0)
    const program = programs[0]

    await expect(transact([action('editprog', {
      coopname: COOP,
      username: CHAIRMAN,
      program_id: Number(program.id),
      draft_id: Number(program.draft_id) + 1,
      title: program.title,
      announce: program.announce,
      description: program.description,
      preview: program.preview,
      images: program.images,
      meta: program.meta,
    }, CHAIRMAN)])).rejects.toThrow(/SOVIET_PROGRAM_TEMPLATE_FIXED/)
  }, 120_000)

  it('updateboard не позволяет оставить совет меньше минимума', async () => {
    const board = await sovietBoard()
    await expect(transact([action('updateboard', {
      coopname: COOP,
      username: CHAIRMAN,
      board_id: Number(board.id),
      members: [],
      name: board.name,
      description: board.description,
    }, CHAIRMAN)])).rejects.toThrow(/SOVIET_BOARD_TOO_SMALL/)
  }, 120_000)

  it('действия кошелька отклоняют отрицательную сумму и чужую валюту', async () => {
    const programs = await sovietRows('programs', 20)
    expect(programs.length, 'на стенде есть программа').toBeGreaterThan(0)
    const programId = Number(programs[0].id)
    const common = {
      coopname: COOP,
      username: CHAIRMAN,
      program_id: programId,
      memo: '',
    }
    const walletActions: Array<[string, Record<string, unknown>]> = [
      ['addbal', {}],
      ['subbal', { skip_available_check: false }],
      ['blockbal', {}],
      ['unblockbal', {}],
      ['addmemberfee', {}],
      ['submemberfee', {}],
    ]

    for (const [name, extra] of walletActions) {
      await expect(transact([{
        account: 'soviet',
        name,
        authorization: [{ actor: 'wallet', permission: 'active' }],
        data: { ...common, quantity: '-1.0000 RUB', ...extra },
      }])).rejects.toThrow(/SOVIET_WALLET_AMOUNT_NOT_POSITIVE/)
    }

    await expect(transact([{
      account: 'soviet',
      name: 'addbal',
      authorization: [{ actor: 'wallet', permission: 'active' }],
      data: { ...common, quantity: '1.0000 AXON' },
    }])).rejects.toThrow(/SOVIET_WALLET_SYMBOL_MISMATCH/)
  }, 240_000)

  it('повторная публикация того же документа свободного решения отклоняется', async () => {
    const statement = await signProtocol(CHAIRMAN, `audit-dup-${Date.now()}-${txSeq}`)
    const act = () => action('freedecision', {
      coopname: COOP,
      username: CHAIRMAN,
      document: statement,
      meta: '{}',
    }, CHAIRMAN)

    await transact([act()])
    await expect(transact([act()])).rejects.toThrow(/SOVIET_FREE_DECISION_DUPLICATE/)
  }, 120_000)

  it('повторное утверждение отклоняется, а утверждённое решение нельзя отменить по сроку или большинством против', async () => {
    const id = await newFreeDecision()
    await approveDecision(id)
    await authorizeDecision(id)
    expect(Boolean(Number((await decisionRow(id))?.authorized)), 'решение утверждено').toBe(true)

    await expect(authorizeDecision(id)).rejects.toThrow(/SOVIET_DECISION_ALREADY_AUTHORIZED/)
    expect(Boolean(Number((await decisionRow(id))?.authorized)), 'повтор не снял утверждение').toBe(true)

    await expect(transact([action('cancelexprd', { coopname: COOP, decision_id: id })]))
      .rejects.toThrow(/SOVIET_DECISION_AUTHORIZED/)
    await expect(transact([action('declinedec', { coopname: COOP, decision_id: id })]))
      .rejects.toThrow(/SOVIET_DECISION_AUTHORIZED/)

    await transact([action('exec', { executer: CHAIRMAN, coopname: COOP, decision_id: id })])
    expect(await decisionRow(id), 'утверждённое решение исполнено и удалено').toBeUndefined()
  }, 240_000)
})
