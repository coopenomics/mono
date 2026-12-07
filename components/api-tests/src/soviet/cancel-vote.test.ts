/**
 * Снятие голоса членом совета (случаи sov.cancel.* в test-registry/soviet.cancel-vote.yaml,
 * задача C28-104).
 *
 * Член совета, нажавший не ту кнопку, нажимает её ещё раз — голос снят, и
 * можно голосовать заново. Сменить сторону, не сняв голос, нельзя. Протокол
 * решения считает только действующие голоса: снятый голос в нём не виден,
 * член совета до нового голоса записан воздержавшимся.
 *
 * Свободное решение заводит председатель через API, как на столе. Голоса и
 * снятия направляются в цепь ключом члена совета — так их отправляет стол.
 * Проверяемое читается через API узла: повестку и протокол из фабрики.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import type { Who } from '../core'
import {
  CHAIRMAN,
  COOP,
  DEFAULT_WIF,
  cancelVoteOnChain,
  caseName,
  chainMessage,
  decisionRow,
  gql,
  signDocument,
  standCouncil,
  tokenOf,
  transact,
  voteOnDecision,
  votingBoardMembers,
  waitFor,
} from '../core'
import { agendaByHash, plain } from '../documents/docs-reports.helpers'

let chairToken: string
let council: Who[]
let boardSize: number
let decisionId: number
let projectId: string
let decisionHash: string

/** Голоса члена совета в повестке узла — то, что видит стол. */
async function agendaVotes(): Promise<{ for: string[], against: string[] }> {
  const row = await agendaByHash(chairToken, decisionHash)
  return { for: row?.votes_for ?? [], against: row?.votes_against ?? [] }
}

/** Повестка узла дошла до состояния цепи после голоса или снятия. */
async function waitAgenda(ok: (v: { for: string[], against: string[] }) => boolean, label: string): Promise<{ for: string[], against: string[] }> {
  return waitFor(async () => {
    const v = await agendaVotes()
    return ok(v) ? v : null
  }, { timeoutMs: 60_000, intervalMs: 1_000, label })
}

async function refusalOf(action: () => Promise<unknown>): Promise<string> {
  try {
    await action()
  }
  catch (e) {
    return chainMessage(e)
  }
  throw new Error('цепь приняла действие, ожидался отказ')
}

/** Число в строке итогов протокола («ЗА», «ПРОТИВ», «ВОЗДЕРЖАЛСЯ»). */
function tally(html: string, label: string): number {
  const m = plain(html).match(new RegExp(`${label}</th>\\s*<td>\\s*(\\d+)`))
  if (!m)
    throw new Error(`в протоколе нет строки итогов «${label}»`)
  return Number(m[1])
}

async function protocolHtml(): Promise<string> {
  const gen = await gql<any>(chairToken, `mutation($d:FreeDecisionGenerateDocumentInput!,$o:GenerateDocumentOptionsInput){
    generateFreeDecision(data:$d, options:$o){ html }
  }`, { d: { coopname: COOP, username: CHAIRMAN.account, decision_id: decisionId, project_id: projectId }, o: { lang: 'ru' } })
  return gen.generateFreeDecision.html as string
}

beforeAll(async () => {
  chairToken = await tokenOf(CHAIRMAN)
  council = await standCouncil(2)
  boardSize = (await votingBoardMembers()).length

  // Свободное решение — как на столе председателя: проект, документ, подпись, публикация.
  const project = await gql<any>(chairToken, 'mutation($d:CreateProjectFreeDecisionInput!){ createProjectOfFreeDecision(data:$d){ id } }', {
    d: { question: 'Проверка снятия голоса членом совета', decision: 'Принять к сведению' },
  })
  projectId = project.createProjectOfFreeDecision.id
  const doc = await gql<any>(chairToken, `mutation($d:ProjectFreeDecisionGenerateDocumentInput!){
    generateProjectOfFreeDecision(data:$d){ full_title html hash meta binary }
  }`, { d: { coopname: COOP, username: CHAIRMAN.account, project_id: projectId } })
  const signed = await signDocument(CHAIRMAN.wif, doc.generateProjectOfFreeDecision, CHAIRMAN.account, 1)
  await gql(chairToken, 'mutation($d:PublishProjectFreeDecisionInput!){ publishProjectOfFreeDecision(data:$d){ __typename } }', {
    d: { coopname: COOP, username: CHAIRMAN.account, document: signed, meta: '' },
  })
  decisionHash = signed.hash
  const agenda = await waitFor(() => agendaByHash(chairToken, decisionHash), { timeoutMs: 60_000, intervalMs: 1_000, label: 'свободное решение в повестке' })
  decisionId = agenda.id
}, 240_000)

describe('совет: снятие голоса членом совета', () => {
  it(caseName('sov.cancel.happy.01', 'голос «против» снят повторным нажатием, член совета голосует «за»'), async () => {
    const member = council[0].account
    await voteOnDecision(decisionId, 'against', [member])
    await waitAgenda(v => v.against.includes(member), 'голос «против» в повестке')

    await cancelVoteOnChain(decisionId, member)
    const cleared = await waitAgenda(v => !v.against.includes(member), 'голос «против» снят в повестке')
    expect(cleared.for, 'снятый голос не перешёл в «за»').not.toContain(member)

    await voteOnDecision(decisionId, 'for', [member])
    const after = await waitAgenda(v => v.for.includes(member), 'новый голос «за» в повестке')
    expect(after.against).not.toContain(member)
  }, 180_000)

  it(caseName('sov.cancel.side.01', 'сменить сторону, не сняв голос, нельзя'), async () => {
    const member = council[0].account
    const { Classes } = await import('@coopenomics/sdk')
    const signer: any = new (Classes as any).Vote(DEFAULT_WIF)
    const data = await signer.voteAgainst(COOP, member, decisionId, 'active')
    const message = await refusalOf(() => transact({ account: member, email: '', wif: DEFAULT_WIF }, [{ account: 'soviet', name: 'voteagainst', data }]))
    expect(message).toContain('уже голосовал')
    expect((await decisionRow(decisionId))?.votes_for).toContain(member)
  }, 120_000)

  it(caseName('sov.cancel.side.02', 'снять голос, которого нет, — отказ с кодом SOVIET_VOTE_NOT_FOUND'), async () => {
    const member = council[1].account
    const message = await refusalOf(() => cancelVoteOnChain(decisionId, member))
    expect(message).toMatch(/^SOVIET_VOTE_NOT_FOUND:/)
  }, 120_000)

  it(caseName('sov.cancel.side.03', 'чужой голос член совета снять не может'), async () => {
    const owner = council[0].account
    const other = council[1].account
    const message = await refusalOf(() => cancelVoteOnChain(decisionId, owner, other))
    expect(message).toMatch(/missing authority/i)
    expect((await decisionRow(decisionId))?.votes_for).toContain(owner)
  }, 120_000)

  it(caseName('sov.cancel.happy.02', 'снятый голос «за» пересчитывает консенсус по составу совета'), async () => {
    const chairman = CHAIRMAN.account
    await voteOnDecision(decisionId, 'for', [chairman])
    const withChair = await decisionRow(decisionId)
    const majority = (votes: number): boolean => votes * 100 > boardSize * 50
    expect(Boolean(Number(withChair.approved))).toBe(majority(withChair.votes_for.length))

    await cancelVoteOnChain(decisionId, chairman)
    const without = await decisionRow(decisionId)
    expect(without.votes_for).not.toContain(chairman)
    expect(Boolean(Number(without.approved))).toBe(majority(without.votes_for.length))

    await voteOnDecision(decisionId, 'for', [chairman])
    expect((await decisionRow(decisionId))?.votes_for).toContain(chairman)
  }, 180_000)

  it(caseName('sov.cancel.happy.03', 'протокол решения считает только действующие голоса'), async () => {
    // Второй член совета голосует «против» и снимает голос: в протоколе он воздержался.
    const second = council[1].account
    await voteOnDecision(decisionId, 'against', [second])
    await cancelVoteOnChain(decisionId, second)
    await waitAgenda(v => !v.against.includes(second), 'голос второго члена совета снят')

    // История действий: первый член совета — «против», снятие, «за»; председатель —
    // «за», снятие, «за»; второй — «против», снятие. Простой счёт действий дал бы
    // два голоса «против»; в протоколе — только голоса из строки решения.
    const row = await decisionRow(decisionId)
    expect(row.votes_for).toEqual(expect.arrayContaining([council[0].account, CHAIRMAN.account]))
    expect(row.votes_against).not.toContain(council[0].account)
    expect(row.votes_against).not.toContain(second)
    const expected = {
      for: row.votes_for.length,
      against: row.votes_against.length,
      abstained: boardSize - row.votes_for.length - row.votes_against.length,
    }

    const html = await waitFor(async () => {
      const h = await protocolHtml().catch(() => null)
      if (!h)
        return null
      return tally(h, 'ЗА') === expected.for && tally(h, 'ПРОТИВ') === expected.against ? h : null
    }, { timeoutMs: 90_000, intervalMs: 3_000, label: 'протокол с действующими голосами' })

    expect(tally(html, 'ЗА')).toBe(expected.for)
    expect(tally(html, 'ПРОТИВ')).toBe(expected.against)
    expect(tally(html, 'ВОЗДЕРЖАЛСЯ')).toBe(expected.abstained)
  }, 180_000)
})
