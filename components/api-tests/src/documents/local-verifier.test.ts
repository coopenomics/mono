/**
 * Локальный верификатор документов снаружи (35E-1):
 * проверяет GraphQL API `getPermissionIndexStatus` и `checkPermissionKey` (C6)
 * под правами `Document:verify` (председатель и пайщик), отказ гостю,
 * канонизацию форматов ключа (`EOS...` / `PUB_K1_...`), несовпадающий ключ,
 * неиндексированный аккаунт и валидацию даты подписи.
 */
import ecc from 'eosjs-ecc'
import { beforeAll, describe, expect, it } from 'vitest'
import { CHAIN_URL, CHAIRMAN, ROLES, caseName, expectAuthDenied, gql, gqlError, tokenOf } from '../core'

const GET_STATUS = `query {
  getPermissionIndexStatus {
    status
    head_block
    current_block
    current_block_time
    stream_lag
    indexed_accounts_count
    total_records_count
  }
}`

const CHECK_KEY = `query($d: CheckPermissionKeyInput!) {
  checkPermissionKey(data: $d) {
    status
    active
    username
    public_key
    at
    last_known_block
    last_known_block_time
    synced_to_block
    synced_to_time
  }
}`

const OTHER_KEY = ecc.privateToPublic('5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3')

async function fetchActiveChainKey(account: string): Promise<string> {
  const res = await fetch(`${CHAIN_URL}/v1/chain/get_account`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account_name: account }),
  })
  const data = (await res.json()) as {
    permissions?: Array<{ perm_name: string; required_auth?: { keys?: Array<{ key: string }> } }>
  }
  const active = data.permissions?.find(p => p.perm_name === 'active')
  const key = active?.required_auth?.keys?.[0]?.key
  if (!key)
    throw new Error(`у аккаунта ${account} не найден активный ключ в цепи`)
  return key
}

describe('локальный верификатор документов (C6)', () => {
  let chairToken: string
  let memberToken: string
  let memberAccount: string
  let memberPublicChain: string
  let memberPublicLegacy: string

  beforeAll(async () => {
    chairToken = await tokenOf(CHAIRMAN)
    const member = ROLES.member()
    memberToken = await tokenOf(member)
    memberAccount = member.account
    memberPublicChain = await fetchActiveChainKey(memberAccount)
    memberPublicLegacy = ecc.privateToPublic(member.wif)
  })

  it(caseName('documents.local-verifier.03', 'председатель и пайщик получают статус индекса и подтверждают действующий ключ в форматах PUB_K1 и EOS'), async () => {
    const { getPermissionIndexStatus: status } = await gql<any>(chairToken, GET_STATUS)
    expect(['SYNCED', 'LAGGING', 'OFFLINE']).toContain(status.status)
    expect(status.indexed_accounts_count).toBeGreaterThan(0)
    expect(status.total_records_count).toBeGreaterThan(0)

    // Момент подписи — время уже обработанного блока: новое `new Date()` обгоняет
    // индекс и даёт BEYOND_INDEX (белая зона), а не проверку активного ключа.
    const at = status.current_block_time
    expect(at, 'индекс отдаёт время обработанного блока').toBeTruthy()

    const { checkPermissionKey: modern } = await gql<any>(memberToken, CHECK_KEY, {
      d: { username: memberAccount, public_key: memberPublicChain, at },
    })
    expect(modern.status).toBe('CHECKED')
    expect(modern.active).toBe(true)
    expect(modern.username).toBe(memberAccount)

    const { checkPermissionKey: legacy } = await gql<any>(chairToken, CHECK_KEY, {
      d: { username: memberAccount, public_key: memberPublicLegacy, at },
    })
    expect(legacy.status).toBe('CHECKED')
    expect(legacy.active).toBe(true)
  })

  it(caseName('documents.local-verifier.04', 'чужой ключ даёт active=false, неизвестный аккаунт — NOT_INDEXED, неверная дата и гость отклоняются'), async () => {
    const { getPermissionIndexStatus: status } = await gql<any>(chairToken, GET_STATUS)
    const at = status.current_block_time
    expect(at, 'индекс отдаёт время обработанного блока').toBeTruthy()

    const { checkPermissionKey: wrongKey } = await gql<any>(memberToken, CHECK_KEY, {
      d: { username: memberAccount, public_key: OTHER_KEY, at },
    })
    expect(wrongKey.status).toBe('CHECKED')
    expect(wrongKey.active).toBe(false)

    const { checkPermissionKey: unknownAcc } = await gql<any>(memberToken, CHECK_KEY, {
      d: { username: 'zzzznonexist', public_key: OTHER_KEY, at },
    })
    expect(unknownAcc.status).toBe('NOT_INDEXED')
    expect(unknownAcc.active).toBe(false)

    const badDateErr = await gqlError(memberToken, CHECK_KEY, {
      d: { username: memberAccount, public_key: memberPublicChain, at: 'not-a-date' },
    })
    expect(badDateErr, 'некорректная дата должна отклоняться').not.toBeNull()

    expectAuthDenied(await gqlError(null, GET_STATUS))
    expectAuthDenied(await gqlError(null, CHECK_KEY, {
      d: { username: memberAccount, public_key: memberPublicChain, at },
    }))
  })
})
