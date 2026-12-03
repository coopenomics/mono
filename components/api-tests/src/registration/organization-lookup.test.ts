/**
 * Анкета организации и ИП по ИНН (registration.organization-lookup).
 *
 * С 01.12.2026 (487-48) коннектор России — приложение каталога «Анкета по ИНН»
 * (@voskhod/dadata), ядро спрашивает его портом приложений через посредника
 * оркестратора. На стенде CI приложений каталога нет, поэтому снаружи
 * проверяется поведение ядра без коннектора: страны в списке нет, поиск
 * отвечает пустым ответом, анкета заполняется вручную. Поиск с коннектором
 * проверяет сквозной набор репозитория приложения
 * (C9S/app-dadata, e2e/organization-lookup.test.ts) на узле partner1 сценария
 * two-coop, выбор коннектора — модульные тесты реестра поиска.
 *
 * Поиск открыт без входа и ограничен по частоте, поэтому каждый запрос идёт со
 * своего адреса.
 */
import { describe, expect, it } from 'vitest'
import { caseName } from '../core'
import { gqlOkFrom, uniqueIp } from '../coopid/coopid-b.helpers'

const COUNTRIES = `query{ getOrganizationLookupCountries }`
const LOOKUP_ORG = `query($d:LookupOrganizationInput!){ lookupOrganization(data:$d){ short_name details{ inn } } }`
const LOOKUP_IP = `query($d:LookupOrganizationInput!){ lookupEntrepreneur(data:$d){ last_name details{ inn } } }`

const countries = async (): Promise<string[]> =>
  (await gqlOkFrom<any>(uniqueIp(), null, COUNTRIES)).getOrganizationLookupCountries
const lookupOrg = async (inn: string, country: string) =>
  (await gqlOkFrom<any>(uniqueIp(), null, LOOKUP_ORG, { d: { country, inn } })).lookupOrganization
const lookupIp = async (inn: string, country: string) =>
  (await gqlOkFrom<any>(uniqueIp(), null, LOOKUP_IP, { d: { country, inn } })).lookupEntrepreneur

describe('анкета организации и ИП по ИНН без коннектора страны', () => {
  it(caseName('reg.orglookup.side.03', 'для страны анкеты коннектора нет — сведений нет, анкета вручную'), async () => {
    const list = await countries()
    expect(list).not.toContain('Belarus')
    expect(await lookupOrg('7700000000', 'Belarus')).toBeNull()
    expect(await lookupIp('770000000001', 'Belarus')).toBeNull()
    // Приложение «Анкета по ИНН» на стенде CI не стоит: России в списке нет,
    // поиск по ней тоже пустой, а не ошибка.
    if (!list.includes('Russia')) {
      expect(await lookupOrg('7700000000', 'Russia')).toBeNull()
      expect(await lookupIp('770000000001', 'Russia')).toBeNull()
    }
  })
})
