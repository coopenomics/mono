/**
 * Одобрения председателя снаружи (chairman_approvals).
 *
 * Одобрение заводит контракт: пайщик регистрируется в Благоросте
 * (capital::regcontrib), и договор УХД уходит председателю на одобрение
 * (soviet::createapprv). Таблицу узла заполняет разбор дельт цепи; мутация
 * регистрации отвечает после разбора своего блока, так что одобрение видно
 * сразу. Председатель одобряет встречной подписью того же документа или
 * отклоняет с причиной.
 *
 * Заявители — свежие пайщики: их договоры больше нигде не участвуют.
 */
import crypto from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Who } from '../core'
import { CHAIRMAN, COOP, COUNCIL, caseName, expectAuthDenied, expectCode, freshMember, gql, gqlError, gqlGateway, login, signDocument, tokenOf } from '../core'


const DOC = 'full_title html hash meta binary'
const SIGNED = 'version hash doc_hash meta_hash meta signatures{ id signer public_key signature signed_at signed_hash meta }'
const APPROVAL = `_id id coopname username approval_hash status callback_contract callback_action_approve callback_action_decline present
  document{ hash rawDocument{ ${DOC} } document{ ${SIGNED} } }
  approved_document{ hash document{ ${SIGNED} } }`

const GEN_REG = `mutation($d:CapitalGenerateCapitalRegistrationDocumentsInputDTO!){ capitalGenerateRegistrationDocuments(data:$d){
  generation_contract{ ${DOC} } storage_agreement{ ${DOC} } blagorost_agreement{ ${DOC} } generator_offer{ ${DOC} } } }`
const COMPLETE_REG = 'mutation($d:CapitalCompleteCapitalRegistrationInputDTO!){ capitalCompleteRegistration(data:$d){ __typename } }'
const LIST = `query($f:ApprovalFilter,$o:PaginationInput){ chairmanApprovals(filter:$f, options:$o){ totalCount items{ ${APPROVAL} } } }`
const ONE = `query($id:String!){ chairmanApproval(id:$id){ ${APPROVAL} } }`
const CONFIRM = `mutation($d:ConfirmApproveInput!){ chairmanConfirmApprove(data:$d){ ${APPROVAL} } }`
const DECLINE = `mutation($d:DeclineApproveInput!){ chairmanDeclineApprove(data:$d){ ${APPROVAL} } }`

const PAGE = { page: 1, limit: 50, sortOrder: 'DESC' }

/** Предел ожидания разбора блока транзакции (BLOCKCHAIN_WRITE_WAIT_DELTA_MS). */
const WRITE_WAIT_MS = 3_000

/** Регистрация пайщика в Благоросте тем же путём, что страница регистрации рабочего стола. */
async function registerInCapital(who: Who, token: string): Promise<void> {
  const docs = (await gqlGateway<any>(token, GEN_REG, { d: { coopname: COOP, username: who.account } })).capitalGenerateRegistrationDocuments
  expect(docs.storage_agreement, 'соглашение о хранении сгенерировано').toBeTruthy()
  const sign = async (d: any) => d ? signDocument(who.wif, d, who.account, 1) : undefined
  await gqlGateway(token, COMPLETE_REG, {
    d: {
      coopname: COOP,
      username: who.account,
      generation_contract: await sign(docs.generation_contract),
      storage_agreement: await sign(docs.storage_agreement),
      blagorost_agreement: await sign(docs.blagorost_agreement),
      generator_offer: await sign(docs.generator_offer),
    },
  })
}

async function approvalsOf(token: string, username: string, statuses?: string[]): Promise<any[]> {
  const d = (await gql<any>(token, LIST, { f: { coopname: COOP, username, ...(statuses ? { statuses } : {}) }, o: PAGE })).chairmanApprovals
  return d.items
}

let approvedWho: Who
let declinedWho: Who
let approvedToken: string
let declinedToken: string
let chairToken: string
let councilToken: string
let pendingApproval: any
let declinedApproval: any

beforeAll(async () => {
  approvedWho = freshMember({ prefix: 'apa' })
  declinedWho = freshMember({ prefix: 'apd' })
  approvedToken = await login(approvedWho)
  declinedToken = await login(declinedWho)
  chairToken = await tokenOf(CHAIRMAN)
  councilToken = await tokenOf(COUNCIL)
})

describe('одобрения председателя', () => {
  it(caseName('chair.appr.happy.01', 'регистрация в Благоросте заводит одобрение — председатель видит его с подписанным договором'), async () => {
    await registerInCapital(approvedWho, approvedToken)
    const [a] = await approvalsOf(chairToken, approvedWho.account, ['PENDING'])
    expect(a, 'одобрение по договору пайщика').toBeTruthy()
    expect(a).toMatchObject({ coopname: COOP, username: approvedWho.account, status: 'PENDING', present: true, callback_contract: 'capital' })
    expect(a.document.rawDocument, 'исходник документа для встречной подписи').toBeTruthy()
    expect(a.document.document.signatures.map((s: any) => s.signer)).toEqual([approvedWho.account])
    expect(a.approved_document).toBeNull()
    pendingApproval = a

    const byId = (await gql<any>(chairToken, ONE, { id: a._id })).chairmanApproval
    expect(byId).toMatchObject({ _id: a._id, approval_hash: a.approval_hash, status: 'PENDING' })
  })

  it(caseName('chair.appr.side.01', 'список одобрений: совету открыт, пайщику — только свои, гостю закрыт'), async () => {
    expect((await approvalsOf(councilToken, approvedWho.account)).map(a => a._id)).toContain(pendingApproval._id)
    expect((await approvalsOf(approvedToken, approvedWho.account)).map(a => a._id)).toEqual([pendingApproval._id])
    expectCode(await gqlError(declinedToken, LIST, { f: { coopname: COOP, username: approvedWho.account }, o: PAGE }), 'KIT_RIGHT_SCOPE_OWN')
    expectCode(await gqlError(declinedToken, LIST, { f: { coopname: COOP }, o: PAGE }), 'KIT_RIGHT_SCOPE_OWN')
    expectCode(await gqlError(declinedToken, ONE, { id: pendingApproval._id }), 'KIT_INSUFFICIENT_RIGHTS')
    expectAuthDenied(await gqlError(null, LIST, { f: { coopname: COOP }, o: PAGE }))
  })

  it(caseName('chair.appr.side.02', 'решение по одобрению принимает только председатель; неизвестное одобрение — отказ'), async () => {
    const d = { d: { coopname: COOP, approval_hash: pendingApproval.approval_hash, reason: 'не председатель' } }
    expectCode(await gqlError(councilToken, DECLINE, d), 'KIT_INSUFFICIENT_RIGHTS')
    expectCode(await gqlError(approvedToken, DECLINE, d), 'KIT_INSUFFICIENT_RIGHTS')
    expectCode(await gqlError(councilToken, CONFIRM, { d: { coopname: COOP, approval_hash: pendingApproval.approval_hash } }), 'KIT_INSUFFICIENT_RIGHTS')
    expectAuthDenied(await gqlError(null, CONFIRM, { d: { coopname: COOP, approval_hash: pendingApproval.approval_hash } }))
    expectCode(await gqlError(chairToken, CONFIRM, { d: { coopname: COOP, approval_hash: crypto.randomBytes(32).toString('hex') } }), 'CHAIRMAN_APPROVAL_NOT_FOUND')
    expect((await approvalsOf(chairToken, approvedWho.account))[0].status).toBe('PENDING')
  })

  it(caseName('chair.appr.happy.02', 'председатель одобряет встречной подписью — одобрение закрыто'), async () => {
    const approved_document = await signDocument(CHAIRMAN.wif, pendingApproval.document.rawDocument, CHAIRMAN.account, 2, [pendingApproval.document.document])
    const r = (await gql<any>(chairToken, CONFIRM, {
      d: { coopname: COOP, approval_hash: pendingApproval.approval_hash.toLowerCase(), approved_document },
    })).chairmanConfirmApprove
    expect(r).toMatchObject({ _id: pendingApproval._id, status: 'APPROVED' })

    const [a] = await approvalsOf(chairToken, approvedWho.account, ['APPROVED'])
    expect(a?._id).toBe(pendingApproval._id)
    expect(await approvalsOf(chairToken, approvedWho.account, ['PENDING'])).toEqual([])
  })

  it(caseName('chair.appr.side.03', 'повторное одобрение закрытого — отказ цепи с кодом, статус прежний'), async () => {
    // До 25.09.2026 отказ контракта приходил ответом 500 без кода (C28-80).
    const approved_document = await signDocument(CHAIRMAN.wif, pendingApproval.document.rawDocument, CHAIRMAN.account, 2, [pendingApproval.document.document])
    const err = await gqlError(chairToken, CONFIRM, {
      d: { coopname: COOP, approval_hash: pendingApproval.approval_hash.toLowerCase(), approved_document },
    })
    expect(err?.code).toBe('CHAIN_ASSERT')
    // plt.i18n.side.06: до клиента доходит текст контракта, без обёртки
    // виртуальной машины цепи.
    expect(err?.message).toMatch(/[А-Яа-яЁё]/)
    expect(err?.message).not.toMatch(/assertion failure|eosio_assert|pending console output/i)
    const [a] = await approvalsOf(chairToken, approvedWho.account, ['APPROVED'])
    expect(a?._id).toBe(pendingApproval._id)
  })

  it(caseName('chair.appr.side.05', 'одобрение подтверждено — одобренный документ с двумя подписями отдаётся'), async () => {
    const [a] = await approvalsOf(chairToken, approvedWho.account, ['APPROVED'])
    expect(a.approved_document).not.toBeNull()
    expect(a.approved_document.document.signatures).toHaveLength(2)
  })

  it(caseName('chair.appr.side.06', 'одобрение закрыто — строки в цепи больше нет, признак «в цепи» снят'), async () => {
    const [a] = await approvalsOf(chairToken, approvedWho.account, ['APPROVED'])
    expect(a.present).toBe(false)
  })

  it(caseName('chair.appr.happy.03', 'председатель отклоняет одобрение с причиной — статус отклонён'), async () => {
    await registerInCapital(declinedWho, declinedToken)
    const [a] = await approvalsOf(chairToken, declinedWho.account, ['PENDING'])
    expect(a, 'одобрение второго пайщика').toBeTruthy()
    declinedApproval = a
    const r = (await gql<any>(chairToken, DECLINE, { d: { coopname: COOP, approval_hash: a.approval_hash.toLowerCase(), reason: 'Проверка отклонения' } })).chairmanDeclineApprove
    expect(r).toMatchObject({ _id: a._id, status: 'DECLINED' })
    const [after] = await approvalsOf(chairToken, declinedWho.account, ['DECLINED'])
    expect(after?._id).toBe(a._id)
    expect(after.present).toBe(false)
  })

  it(caseName('sync.wwd.happy.02', 'решение председателя отвечает после факта из цепи: ответ уже без строки в цепи, адресат уже изменён'), async () => {
    const who = freshMember({ prefix: 'apw' })
    const token = await login(who)
    await registerInCapital(who, token)
    const [a] = await approvalsOf(chairToken, who.account, ['PENDING'])
    expect(a?.present, 'одобрение ждёт решения в цепи').toBe(true)
    const contributorStatus = async (): Promise<string | null> => {
      const d = await gqlGateway<any>(chairToken, 'query($d:CapitalGetContributorInput!){ capitalContributor(data:$d){ status } }', { d: { username: who.account } })
      return d.capitalContributor?.status ?? null
    }
    const before = await contributorStatus()

    const approved_document = await signDocument(CHAIRMAN.wif, a.document.rawDocument, CHAIRMAN.account, 2, [a.document.document])
    const started = Date.now()
    const r = (await gql<any>(chairToken, CONFIRM, { d: { coopname: COOP, approval_hash: a.approval_hash.toLowerCase(), approved_document } })).chairmanConfirmApprove
    const elapsedMs = Date.now() - started
    // sync.wwd.happy.01: ожидание разбужено дельтой своей строки из блока
    // транзакции — сам ответ уже несёт её: строка одобрения из цепи снята.
    expect(r).toMatchObject({ _id: a._id, status: 'APPROVED', present: false })
    // sync.wwd.side.05: транзакция уже дождалась своего блока, и ожидание
    // дельты после неё отвечает сразу. Иначе оно ждало бы дельту, которая
    // прошла до его регистрации, и ответ уходил бы только по пределу.
    expect(elapsedMs, 'ответ не упёрся в предел ожидания дельты').toBeLessThan(WRITE_WAIT_MS)
    // Контракт-адресат (Благорост) отработал в той же транзакции — участник
    // сменил статус к моменту ответа, без ожиданий и повторов.
    const after = await contributorStatus()
    expect(after).not.toBeNull()
    expect(after, `статус участника до решения — ${before}`).not.toBe(before)
  })

  it(caseName('chair.appr.side.04', 'фильтр по статусу отдаёт только этот статус'), async () => {
    const declined = await approvalsOf(chairToken, declinedWho.account, ['DECLINED'])
    expect(declined.map(a => a._id)).toEqual([declinedApproval._id])
    expect(await approvalsOf(chairToken, declinedWho.account, ['APPROVED', 'PENDING'])).toEqual([])
  })
})
