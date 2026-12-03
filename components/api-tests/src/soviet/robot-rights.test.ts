/**
 * Права «Робота совета» снаружи (случаи robot.rights.* в test-registry/soviet.robot.yaml).
 *
 * Робот — приложение каталога @voskhod/autoboard на узле стенда
 * (scripts/blackbox/core-apps.list). Таблицу прав держит приложение
 * (backend/src/platform/kit.ts: член совета читает реестр и журнал и ведёт свой
 * ключ, председатель дополнительно видит ключи совета, повторяет решения и
 * делегирует подпись протоколов); рабочий стол ядра права приложения больше не
 * отдаёт. Поэтому права проверяются операциями приложения через шлюз узла: то,
 * что таблица даёт, проходит, остальное получает отказ приложения.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { CHAIRMAN, COUNCIL, ROLES, caseName, gqlGatewayError, tokenOf } from '../core'

const REGISTRY = 'query{ autoboardRegistry{ type } }'
const JOURNAL = 'query{ autoboardJournal{ totalCount } }'
const KEY_STATUS = 'query{ autoboardKeyStatus{ member } }'
const KEYS = 'query{ autoboardKeys{ member } }'

const NO_RIGHT = 'SOVIET_ROBOT_INSUFFICIENT_RIGHTS'

let chairman = ''
let council = ''
let member = ''

/** Код отказа операции; null — операция прошла. */
async function denied(token: string, query: string): Promise<string | null> {
  const err = await gqlGatewayError(token, query)
  return err ? String(err.code) : null
}

beforeAll(async () => {
  chairman = await tokenOf(CHAIRMAN)
  council = await tokenOf(COUNCIL)
  member = await tokenOf(ROLES.member())
}, 120_000)

describe('Робот совета: права по таблице', () => {
  it(caseName('robot.rights.happy.02', 'член совета получает права стола: реестр и журнал, свой голос и свой ключ'), async () => {
    for (const query of [REGISTRY, JOURNAL, KEY_STATUS])
      expect(await denied(council, query), query).toBeNull()
    // Ключи всего совета — право председателя.
    expect(await denied(council, KEYS)).toBe(NO_RIGHT)
  })

  it(caseName('robot.rights.happy.03', 'председатель дополнительно получает подпись протоколов, ключи совета и повтор решений'), async () => {
    for (const query of [REGISTRY, JOURNAL, KEY_STATUS, KEYS])
      expect(await denied(chairman, query), query).toBeNull()
  })

  it(caseName('robot.rights.side.05', 'рядовой пайщик прав стола не получает'), async () => {
    for (const query of [REGISTRY, JOURNAL])
      expect(await denied(member, query), query).toBe(NO_RIGHT)
  })

  it(caseName('robot.rights.side.01', 'рядовой пайщик получает отказ на операции стола'), async () => {
    for (const query of [REGISTRY, KEY_STATUS, KEYS])
      expect(await denied(member, query), query).toBe(NO_RIGHT)
  })

  it(caseName('robot.rights.side.02', 'ключи всех членов совета видит председатель; члену совета отказ, свой ключ он читает'), async () => {
    expect(await denied(council, KEYS)).toBe(NO_RIGHT)
    expect(await denied(council, KEY_STATUS)).toBeNull()
    expect(await denied(chairman, KEYS)).toBeNull()
    expect(await denied(council, REGISTRY)).toBeNull()
  })
})
