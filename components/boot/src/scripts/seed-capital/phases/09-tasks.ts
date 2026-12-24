/**
 * Фаза 09 — задачи (issues) в компоненте «MVP v1».
 *
 * Создаёт через controller GraphQL (capitalCreateIssue) набор задач разных
 * статусов от имени мастера `ant`:
 *   1) ivanpetrov, 30 ч, status=DONE  («выполнена»)  → 30 ч available_hours для коммита
 *   2) ekaterina,  20 ч, status=DONE  («выполнена»)  → 20 ч available_hours для коммита
 *   3) ivanpetrov, 4 ч,  status=IN_PROGRESS         → ещё «в работе», часы недоступны
 *
 * Идея — после этой фазы каждый из двух исполнителей видит на странице
 * «Моё время» свои задачи и может зафиксировать коммит. Новый учёт времени
 * (app-capital) считает часы по записям worklog (capitalTimeEntries), а
 * авто-начисление оценки отключено (562-14), поэтому каждой задаче кладём
 * ручную запись времени: выполненные — в «Доступно», в работе — «В работе».
 *
 * Идемпотентно: если задача с таким title в проекте уже есть — пропуск.
 *
 * Зависит от:
 *   - phase 07 — компонент имеет мастера `ant` и план (без плана task создание
 *     валидируется по-другому, и applyExplicitEstimateToTimeEntries не сработает).
 *   - phases 04, 05 — все три участника зарегистрированы как Contributor с
 *     активным договором УХД.
 *
 * НЕ создаёт сами коммиты — это задача сценария blagorost/commits.mjs (UI-документация).
 */
import { Client } from '@coopenomics/sdk'
import { appGraphql } from '../../lib/app-graphql'
import { loginChairman } from '../../lib/chairman-login'
import { createHash } from 'node:crypto'
import Blockchain from '../../../blockchain'
import config from '../../../configs'

const log = (...a: unknown[]) => console.error('[seed-capital:09]', ...a)

const COOPNAME = 'voskhod'
const CHAIRMAN = 'ant'
const CHAIRMAN_EMAIL = 'ivanov@example.com'
const COMPONENT_HASH = createHash('sha256').update('blago:project:49').digest('hex')

// GraphQL-enum IssueStatus принимает значения в верхнем регистре (BACKLOG, TODO,
// IN_PROGRESS, ON_REVIEW, DONE, CANCELED). Внутреннее значение в БД — 'done',
// 'in_progress' и т.д. (lowercase), но в API только UPPERCASE.
type IssueStatusEnum = 'BACKLOG' | 'TODO' | 'IN_PROGRESS' | 'ON_REVIEW' | 'DONE' | 'CANCELED'

interface ITaskSeed {
  title: string
  description: string
  estimate: number
  creators: string[]
  status: IssueStatusEnum
  /** Ручная запись фактического времени (часы) исполнителю задачи. */
  worklog?: number
}

const TASKS: ITaskSeed[] = [
  {
    title: 'Поднять Vue-каркас кошелька',
    description: 'Базовая навигация, маршруты, layout главной страницы — без реальной логики кошельков.',
    estimate: 30,
    creators: ['ivanpetrov'],
    status: 'DONE',
    worklog: 30,
  },
  {
    title: 'Виджет балансов и истории операций',
    description: 'Компонент отображения двух кошельков (Генерация / Благорост) и списка последних операций.',
    estimate: 20,
    creators: ['ekaterina'],
    status: 'DONE',
    worklog: 20,
  },
  {
    title: 'Документация модулей',
    description: 'README + jsdoc по основным модулям; черновая, без скриншотов.',
    estimate: 4,
    creators: ['ivanpetrov'],
    status: 'IN_PROGRESS',
    worklog: 4,
  },
  // Задача без estimate — иллюстрирует «время по факту»: cron каждый час
  // добавляет 1ч / число активных задач без estimate у contributor'а.
  // На странице «Моё время» по этой задаче часы должны тикать сами без
  // явной оценки. Используется в инструкции tasks.md (двойной режим time-tracking).
  {
    title: 'Исследование альтернативных адаптеров кошелька',
    description: 'Без чёткой оценки: пробуем подходы, фиксируем что нашли. Время по факту.',
    estimate: 0,
    creators: ['ekaterina'],
    status: 'IN_PROGRESS',
    worklog: 3,
  },
]

interface IIssueRow {
  issue_hash: string
  title: string
  status: string
  estimate?: number
  creators?: string[]
}

/** Идемпотентно добавляет ручную запись времени по задаче от имени исполнителя. */
async function ensureWorklog(
  token: string,
  username: string,
  issueHash: string,
  hours: number,
): Promise<void> {
  const existing = await appGraphql<{ capitalTimeEntries: { totalCount: number } | null }>(
    token,
    `query Worklogs($filter: CapitalTimeEntriesFilter, $options: PaginationInput) {
      capitalTimeEntries(filter: $filter, options: $options) { totalCount }
    }`,
    {
      filter: { coopname: COOPNAME, username, issue_hash: issueHash },
      options: { page: 1, limit: 1 },
    },
  )
  if ((existing.capitalTimeEntries?.totalCount ?? 0) > 0) {
    log(`запись времени ${username} по задаче ${issueHash.slice(0, 8)} уже есть — пропуск`)
    return
  }
  log(`capitalAddWorklog ${username} ${hours}ч → ${issueHash.slice(0, 8)}`)
  await appGraphql(
    token,
    `mutation AddWorklog($data: CapitalAddWorklogInput!) {
      capitalAddWorklog(data: $data) { issue_hash hours }
    }`,
    { data: { coopname: COOPNAME, username, issue_hash: issueHash, hours } },
  )
}

export async function phase09(): Promise<void> {
  const blockchain = new Blockchain(config.network, config.private_keys)
  await blockchain.update_pass_instance()

  const info = await blockchain.getInfo()
  const chainId = info.chain_id
  const chainUrl = `${config.network.protocol}://${config.network.host}${config.network.port}`
  const apiUrl = process.env.CONTROLLER_GRAPHQL_URL || 'http://127.0.0.1:2998/v1/graphql'

  const wif = config.private_keys[0]
  if (!wif) throw new Error('EOSIO_PRV_KEY не задан в env')

  const client = Client.create({
    api_url: apiUrl,
    chain_url: chainUrl,
    chain_id: chainId,
    wif,
    username: CHAIRMAN,
  })
  log(`логин ${CHAIRMAN_EMAIL} (мастер компонента)...`)
  const token = await loginChairman(client, CHAIRMAN_EMAIL, wif)

  // Список существующих задач компонента — для идемпотентности
  let existing: IIssueRow[] = []
  try {
    const resp = await appGraphql<{ capitalIssues: { items?: IIssueRow[] } | null }>(
      token,
      `query Issues($filter: CapitalIssueFilter, $options: PaginationInput) {
        capitalIssues(filter: $filter, options: $options) { items { issue_hash title } }
      }`,
      {
        filter: { coopname: COOPNAME, project_hash: COMPONENT_HASH },
        options: { page: 1, limit: 100 },
      },
    )
    const out = resp.capitalIssues
    existing = out?.items ?? []
  } catch (e) {
    log(`Query Issues упал (это ок при первом запуске): ${(e as Error).message?.slice(0, 100)}`)
  }
  const existingByTitle = new Map(existing.map((x) => [x.title, x]))

  // Роль «Исполнитель» компонента в @voskhod/capital выдаётся приглашением
  // (capitalInviteToProject): при подтверждённом допуске она назначается сразу.
  // Без неё capitalCreateIssue отказывает «не обладает ролью Исполнитель».
  log('назначаю исполнителей компонента: ivanpetrov, ekaterina')
  await appGraphql(
    token,
    `mutation InviteToProject($data: CapitalInviteToProjectInput!) {
      capitalInviteToProject(data: $data) {
        invited_count assigned_immediately_count awaiting_approval_count skipped_count
      }
    }`,
    {
      data: {
        project_hash: COMPONENT_HASH,
        usernames: ['ivanpetrov', 'ekaterina'],
        roles: ['EXECUTOR'],
      },
    },
  )

  for (const t of TASKS) {
    let issueHash = existingByTitle.get(t.title)?.issue_hash
    if (issueHash) {
      log(`задача «${t.title}» уже есть — пропуск`)
    } else {
      log(`создаю задачу «${t.title}» (creator=${t.creators[0]}, ${t.estimate}ч, status=${t.status})`)
      const created = await appGraphql<{ capitalCreateIssue: { issue_hash: string } }>(
        token,
        `mutation CreateIssue($data: CapitalCreateIssueInput!) {
          capitalCreateIssue(data: $data) { id issue_hash }
        }`,
        {
          data: {
            coopname: COOPNAME,
            title: t.title,
            description: t.description,
            estimate: t.estimate,
            creators: t.creators,
            status: t.status,
            project_hash: COMPONENT_HASH,
          },
        },
      )
      issueHash = created.capitalCreateIssue.issue_hash
    }
    if (t.worklog && issueHash) {
      await ensureWorklog(token, t.creators[0]!, issueHash, t.worklog)
    }
  }

  log('фаза 09 завершена')
}
