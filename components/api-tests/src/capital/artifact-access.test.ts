/**
 * Благорост: кто читает документы проекта и его переписку
 * (test-registry/capital.artifact-access.yaml).
 *
 * Документы проекта — карточка, задачи, требования — читают председатель,
 * член совета, ведущий, соавтор и пайщик с подтверждённым допуском.
 * Переписку и записи звонков — только совет и ведущий: допуск к работам
 * переписку не открывает. Роль на проекте распространяется на его
 * компоненты.
 *
 * Мир теста: проект P в цепи с компонентом K и чужой проект Q; ведущий M,
 * допущенный C и соавтор A — свежие пайщики с договором УХД и допуском к P;
 * посторонний O — пайщик без роли. Всё проверяемое читается через API.
 *
 * Переписку и записи звонков хранит приложение каталога «Стол связи»
 * (@voskhod/chatcoop, 487-42): право READ_COMMUNICATION решает ядро (порт
 * capitalProjectRooms), сквозную проверку ведут тесты приложения. Здесь —
 * документы проекта.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import type { Who } from '../core'
import { CHAIRMAN, COUNCIL, ROLES, caseName, freshMember, tokenOf } from '../core'
import { gqlGatewayError as gqlError } from '../core/client'
import { classify } from '../rights/classify'
import {
  addAuthor,
  admitted,
  createChainProject,
  createIssue,
  createStory,
  ensureCapitalChainReady,
  issuesAs,
  projectAs,
  setMaster,
  storiesAs,
  storyAs,
  tag,
} from './cap-access.helpers'

let P = ''
let K = ''
let Q = ''
let M: Who
let C: Who
let A: Who
let O: Who
let T = ''
let issueP: any
let issueK: any
let issueQ: any
let storyP: any
let storyK: any
async function canViewArtifacts(who: Who, hash: string): Promise<boolean> {
  return (await projectAs(who, hash))!.permissions.can_view_artifacts
}

beforeAll(async () => {
  await ensureCapitalChainReady()
  T = tag('acc')
  P = await createChainProject(`Доступ ${T}`)
  K = await createChainProject(`Доступ ${T} — компонент`, { parent_hash: P })
  Q = await createChainProject(`Чужой ${T}`)

  M = freshMember({ prefix: 'capm' })
  C = freshMember({ prefix: 'capc' })
  A = freshMember({ prefix: 'capa' })
  O = ROLES.otherMember()

  await admitted(M, [P])
  await setMaster(P, M)
  await admitted(C, [P])
  await admitted(A, [P])
  await addAuthor(P, A)

  // Одинаковое название — по нему свои задачи и требования находятся в общих
  // списках, где стенд полон чужих.
  issueP = await createIssue(CHAIRMAN, { title: T, project_hash: P })
  issueK = await createIssue(CHAIRMAN, { title: T, project_hash: K })
  issueQ = await createIssue(CHAIRMAN, { title: T, project_hash: Q })
  storyP = await createStory(CHAIRMAN, { title: T, project_hash: P })
  storyK = await createStory(CHAIRMAN, { title: T, project_hash: K })
}, 1_200_000)

describe('Благорост — документы проекта: таблица ролей', () => {
  it(caseName('cap.access.happy.01', 'ведущий читает документы своего проекта'), async () => {
    expect(await canViewArtifacts(M, P)).toBe(true)
    expect((await storiesAs(M, { project_hash: P })).items.map(s => s.story_hash)).toContain(storyP.story_hash)
    expect(await storyAs(M, storyP.story_hash)).not.toBeNull()
    const issues = await issuesAs(M, { project_hash: P }, { page: 1, limit: 50 })
    expect(issues.errors).toEqual([])
    expect(issues.data.capitalIssues.items.map((i: any) => i.issue_hash)).toContain(issueP.issue_hash)
  })

  it(caseName('cap.access.happy.02', 'пайщик с подтверждённым допуском читает документы проекта'), async () => {
    const p = await projectAs(C, P)
    expect(p!.permissions.has_clearance).toBe(true)
    expect(p!.permissions.can_view_artifacts).toBe(true)
    expect((await storiesAs(C, { project_hash: P })).items.map(s => s.story_hash)).toContain(storyP.story_hash)
    expect(await storyAs(C, storyP.story_hash)).not.toBeNull()
    const issues = await issuesAs(C, { project_hash: P }, { page: 1, limit: 50 })
    expect(issues.data.capitalIssues.items.map((i: any) => i.issue_hash)).toContain(issueP.issue_hash)
  })

  it(caseName('cap.access.side.02', 'соавтор читает документы проекта'), async () => {
    expect(await canViewArtifacts(A, P)).toBe(true)
    expect(await storyAs(A, storyP.story_hash)).not.toBeNull()
  })

  it(caseName('cap.access.break.01', 'посторонний пайщик не читает документы проекта'), async () => {
    expect(await canViewArtifacts(O, P)).toBe(false)
    expect((await storiesAs(O, { project_hash: P })).items).toEqual([])
    expect(await storyAs(O, storyP.story_hash)).toBeNull()
    const issues = await issuesAs(O, { project_hash: P }, { page: 1, limit: 50 })
    expect(issues.data.capitalIssues.totalCount).toBe(0)
    expect(issues.data.capitalIssues.items).toEqual([])
  })
})

describe('Благорост — каскад по иерархии', () => {

  it(caseName('cap.access.side.05', 'допуск к проекту открывает документы компонента'), async () => {
    expect(await canViewArtifacts(C, K)).toBe(true)
    expect(await storyAs(C, storyK.story_hash)).not.toBeNull()
    expect((await storiesAs(C, { project_hash: K })).items.map(s => s.story_hash)).toContain(storyK.story_hash)
  })
})

describe('Благорост — общие списки без указания проекта', () => {
  it(caseName('cap.access.happy.03', 'председатель видит задачи и требования всего кооператива'), async () => {
    const issues = await issuesAs(CHAIRMAN, { title: T }, { page: 1, limit: 50 })
    expect(issues.errors).toEqual([])
    const hashes = issues.data.capitalIssues.items.map((i: any) => i.issue_hash)
    expect(hashes).toEqual(expect.arrayContaining([issueP.issue_hash, issueK.issue_hash, issueQ.issue_hash]))
    expect(issues.data.capitalIssues.totalCount).toBe(3)
    const stories = await storiesAs(CHAIRMAN, { title: T })
    expect(stories.items.map(s => s.story_hash)).toEqual(expect.arrayContaining([storyP.story_hash, storyK.story_hash]))
  })

  it(caseName('cap.access.side.06', 'ведущему общий список сужается до его проектов и их компонентов'), async () => {
    const issues = await issuesAs(M, { title: T }, { page: 1, limit: 50 })
    expect(issues.errors).toEqual([])
    const hashes = issues.data.capitalIssues.items.map((i: any) => i.issue_hash).sort()
    expect(hashes).toEqual([issueP.issue_hash, issueK.issue_hash].sort())
    expect(issues.data.capitalIssues.totalCount).toBe(2)
    const stories = await storiesAs(M, { title: T })
    expect(stories.items.map(s => s.story_hash).sort()).toEqual([storyP.story_hash, storyK.story_hash].sort())
  })

  it(caseName('cap.access.break.04', 'список задач с фильтром по чужому проекту — пусто с нулевым счётчиком, число чужих задач не раскрывается'), async () => {
    const foreign = await issuesAs(M, { project_hash: Q }, { page: 1, limit: 50 })
    expect(foreign.errors).toEqual([])
    expect(foreign.data.capitalIssues.items).toEqual([])
    expect(foreign.data.capitalIssues.totalCount).toBe(0)

    const outsider = await issuesAs(O, { project_hash: P }, { page: 1, limit: 50 })
    expect(outsider.errors).toEqual([])
    expect(outsider.data.capitalIssues.items).toEqual([])
    expect(outsider.data.capitalIssues.totalCount).toBe(0)
  })

  it(caseName('cap.access.side.08', 'страницы задач у пайщика с доступом к части проектов — счётчик и страницы по доступному, без дыр'), async () => {
    const first = await issuesAs(M, { title: T }, { page: 1, limit: 1 })
    expect(first.errors).toEqual([])
    expect(first.data.capitalIssues.items).toHaveLength(1)
    expect(first.data.capitalIssues.totalCount).toBe(2)
    expect(first.data.capitalIssues.totalPages).toBe(2)

    const second = await issuesAs(M, { title: T }, { page: 2, limit: 1 })
    expect(second.errors).toEqual([])
    expect(second.data.capitalIssues.items).toHaveLength(1)
    const seen = [first.data.capitalIssues.items[0].issue_hash, second.data.capitalIssues.items[0].issue_hash].sort()
    expect(seen).toEqual([issueP.issue_hash, issueK.issue_hash].sort())

    const third = await issuesAs(M, { title: T }, { page: 3, limit: 1 })
    expect(third.data.capitalIssues.items, 'за последней страницей пусто').toEqual([])
  })

  it(caseName('cap.rev.side.06', 'историю редакций требования читает только допущенный к проекту — постороннему отказ'), async () => {
    const REVISIONS = 'query($d:CapitalGetContentRevisionsInput!){ capitalGetContentRevisions(data:$d){ rev origin author } }'
    const data = { d: { entity_type: 'STORY', entity_hash: storyP.story_hash } }
    const err = await gqlError(await tokenOf(O), REVISIONS, data)
    expect(String(err?.code)).toBe('CAPITAL_CONTENT_REVISION_HISTORY_FORBIDDEN')
    // Ведущему проекта история открыта.
    expect(await gqlError(await tokenOf(M), REVISIONS, data)).toBeNull()
  })

  it(caseName('cap.access.break.03', 'общий список без авторизации — отказ, а не весь кооператив'), async () => {
    const issues = await issuesAs(null, { title: T }, { page: 1, limit: 50 })
    expect(issues.data?.capitalIssues ?? null).toBeNull()
    expect(classify(issues.errors[0] ?? null)).toBe('deny-auth')
    const stories = await gqlError(null, 'query($f:CapitalStoryFilter){ capitalStories(filter:$f){ totalCount } }', { f: { title: T } })
    expect(classify(stories)).toBe('deny-auth')
  })
})

describe('Благорост — очистка текста на сервере', () => {
  it(caseName('cap.artacc.show.01', 'скрипт в описании задачи вырезается при записи'), async () => {
    const table = '| а | б |\n|---|---|\n| 1 | 2 |'
    const dirty = `Описание<script>fetch("/steal")</script> задачи\n\n${table}`
    const issue = await createIssue(CHAIRMAN, { title: `${T} очистка`, project_hash: P, description: dirty })
    expect(issue.description).not.toContain('<script')
    expect(issue.description).toContain('Описание')
    expect(issue.description).toContain(table)
  })
})
