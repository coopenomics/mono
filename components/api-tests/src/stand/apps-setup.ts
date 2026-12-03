/**
 * Подготовка сквозных тестов приложений каталога (vitest.apps.config.ts).
 *
 * Председатель кооператива узла входит по почте TEST_EMAIL стандартным ключом
 * стенда; его аккаунт тестам нужен в CHAIRMAN (src/core/roles.ts). У partner1
 * аккаунт председателя заводит установка узла, поэтому он узнаётся из ответа
 * входа и передаётся тестам переменной TEST_CHAIRMAN_ACCOUNT до запуска файлов.
 */
import process from 'node:process'
import ecc from 'eosjs-ecc'
import { gql } from '../core/client'
import { CHAIN_URL, DEFAULT_WIF } from '../core/env'

export default async function setup(): Promise<void> {
  const email = process.env.TEST_EMAIL
  if (!email || process.env.TEST_CHAIRMAN_ACCOUNT)
    return
  const info: any = await (await fetch(`${CHAIN_URL}/v1/chain/get_info`)).json()
  const now = info.head_block_time as string
  const signature = ecc.signHash(ecc.sha256(Buffer.from(now, 'utf8'), 'hex'), DEFAULT_WIF)
  const d = await gql<any>(
    null,
    'mutation($d:LoginInput!){ login(data:$d){ account{ username } } }',
    { d: { email, now, signature } },
  )
  const account = d.login.account.username as string
  process.env.TEST_CHAIRMAN_ACCOUNT = account
  console.log(`председатель узла: ${account} (${email})`)
}
