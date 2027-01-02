/**
 * Свободное решение совета: подача только советом и от своего имени
 * (случаи sov.free.* в test-registry/soviet.free-decision.yaml).
 *
 * Член совета не может сгенерировать или опубликовать вопрос с чужим именем,
 * а документ, подписанный не инициатором, отклоняется до цепи.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import {
  CHAIRMAN,
  COOP,
  COUNCIL,
  caseName,
  gql,
  gqlError,
  signDocument,
  tokenOf,
} from '../core'

let councilToken: string

beforeAll(async () => {
  councilToken = await tokenOf(COUNCIL)
}, 120_000)

describe('свободное решение — инициатор только вошедший', () => {
  it(caseName('sov.free.side.01', 'чужое имя в запросе проекта свободного решения — отказ'), async () => {
    const err = await gqlError(councilToken, `mutation($d:ProjectFreeDecisionGenerateDocumentInput!){
      generateProjectOfFreeDecision(data:$d){ hash }
    }`, {
      d: { coopname: COOP, username: CHAIRMAN.account, project_id: 'another-initiator' },
    })
    expect(err?.code).toBe('FREE_DECISION_INITIATOR_MISMATCH')
  })

  it(caseName('sov.free.side.02', 'документ подписан не инициатором — отказ до цепи'), async () => {
    const project = await gql<any>(councilToken, `mutation($d:CreateProjectFreeDecisionInput!){
      createProjectOfFreeDecision(data:$d){ id }
    }`, {
      d: { question: 'Проверка подписи инициатора', decision: 'Принять к сведению' },
    })
    const projectId = project.createProjectOfFreeDecision.id
    const doc = await gql<any>(councilToken, `mutation($d:ProjectFreeDecisionGenerateDocumentInput!){
      generateProjectOfFreeDecision(data:$d){ full_title html hash meta binary }
    }`, {
      d: { coopname: COOP, username: COUNCIL.account, project_id: projectId },
    })
    const signed = await signDocument(CHAIRMAN.wif, doc.generateProjectOfFreeDecision, CHAIRMAN.account, 1)
    const err = await gqlError(councilToken, `mutation($d:PublishProjectFreeDecisionInput!){
      publishProjectOfFreeDecision(data:$d){ __typename }
    }`, {
      d: { coopname: COOP, username: COUNCIL.account, document: signed, meta: '' },
    })
    expect(err?.code).toBe('FREE_DECISION_SIGNER_MISMATCH')
  })
})
