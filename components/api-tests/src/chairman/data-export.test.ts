/**
 * Экспорт реестров и документов кооператива снаружи (случаи data-export.* и
 * core.rights.chairman.data-export в test-registry/).
 *
 * Проверяет изоляцию права DataExport:manage на Столе Председателя,
 * недоступность операций экспорта для совета и пайщика, а также безопасный
 * ответ 410 Gone на недействительный одноразовый токен скачивания.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import type { Who } from '../core'
import { BACKEND_URL, CHAIRMAN, COUNCIL, ROLES, caseName, gql, tokenOf } from '../core'
import type { RightsProbe } from '../rights/probe'
import { NO_RIGHT, loadRightsProbe } from '../rights/probe'

const DESKTOP = 'query{ getDesktop{ workspaces{ name extension_name grants } } }'
const CONFIG_QUERY = 'query{ dataExportConfig{ verificationAvailable verificationMethod attachmentsAvailable fileTtlSeconds downloadTokenTtlSeconds availableSections } }'
const JOBS_QUERY = 'query{ dataExportJobs{ totalCount items{ id status } } }'

const member: Who = ROLES.member()
const tokens: Record<string, string> = {}
let probe: RightsProbe

async function chairmanDeskGrants(token: string): Promise<string[]> {
  const desk = (await gql<any>(token, DESKTOP)).getDesktop
  const workspace = (desk.workspaces as any[]).find(w => w.extension_name === 'chairman')
  return (workspace?.grants as string[] | undefined) ?? []
}

beforeAll(async () => {
  for (const who of [CHAIRMAN, COUNCIL, member])
    tokens[who.account] = await tokenOf(who)
  probe = await loadRightsProbe(tokens[CHAIRMAN.account])
}, 180_000)

describe('стол председателя: экспорт данных кооператива', () => {
  it(caseName('core.rights.chairman.data-export', 'право DataExport:manage есть только у председателя'), async () => {
    expect(await chairmanDeskGrants(tokens[CHAIRMAN.account])).toContain('DataExport:manage')
    expect(await chairmanDeskGrants(tokens[COUNCIL.account])).not.toContain('DataExport:manage')
    expect(await chairmanDeskGrants(tokens[member.account])).not.toContain('DataExport:manage')

    for (const op of ['dataExportConfig', 'dataExportJobs', 'requestDataExportChallenge', 'confirmDataExport', 'issueDataExportDownloadToken', 'deleteDataExportJob']) {
      expect(await probe.denial(tokens[COUNCIL.account], op), `${op}: член совета`).toBe(NO_RIGHT)
      expect(await probe.denial(tokens[member.account], op), `${op}: пайщик`).toBe(NO_RIGHT)
    }

    const cfg = (await gql<any>(tokens[CHAIRMAN.account], CONFIG_QUERY)).dataExportConfig
    expect(cfg.fileTtlSeconds).toBeGreaterThan(0)
    expect(cfg.availableSections.length).toBeGreaterThanOrEqual(7)

    const jobs = (await gql<any>(tokens[CHAIRMAN.account], JOBS_QUERY)).dataExportJobs
    expect(jobs.totalCount).toBeGreaterThanOrEqual(0)
  }, 90_000)

  it(caseName('data-export.download.01', 'недействительный токен скачивания архива возвращает 410 Gone'), async () => {
    const res = await fetch(`${BACKEND_URL}/v1/data-export/download/0000000000000000000000000000000000000000000000000000000000000000`)
    expect(res.status).toBe(410)
  }, 30_000)
})
