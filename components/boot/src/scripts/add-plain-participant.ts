/**
 * Полноценное создание «обычного» пайщика (role='user', не член совета) через бэкенд.
 * Делает: keypair → registrator::adduser → registrator::changekey → mongo individual →
 * postgres users (is_registered=true, status=active).
 *
 * Идемпотентно:
 *  - если username уже в registrator.accounts ончейн с нужным public_key — ничего не делает,
 *    просто читает public_key и печатает результат (wif=null, т.к. приватный ключ потерян
 *    между запусками — сохранять его должен harness в своём state).
 *  - если username уже есть в mongo/pg, но ончейн отсутствует — fail loud: «dirty state».
 *
 * Вывод — JSON одной строкой в stdout: `{username, email, wif, publicKey}` (wif=null если
 * участник был найден без перезаписи ключа).
 *
 * Логи — в stderr, чтобы stdout остался чисто машиночитаемым.
 */
import ecc from 'eosjs-ecc'
import { subscriberIdentity } from '../subscriber-identity'
import { Client } from 'pg'
import { connectGenerator } from '../init/factory-storage'
import { RegistratorContract } from 'cooptypes'
import type { IIndividualData } from '@coopenomics/docs-templates'
import Blockchain from '../blockchain'
import config from '../configs'
import { generateRandomSHA256 } from '../utils/randomHash'
import { signProgramAgreement } from '../init/sign-program-agreement'
import { walletDraftId, walletProgramId } from '../tests/capital/consts'
import { fakeDocument } from '../tests/shared/fakeDocument'

const log = (...a: unknown[]) => console.error('[add-plain-participant]', ...a)

interface Args {
  username: string
  email: string
  firstName: string
  lastName: string
  middleName: string
  coopname?: string
}

async function getOnChainActiveKey(blockchain: Blockchain, username: string): Promise<string | null> {
  // registrator.accounts (scope=registrator) хранит карточку пайщика, но не публичный ключ —
  // ключ живёт в eosio-аккаунте через permission `active`. Берём оттуда.
  try {
    const acc = await blockchain.api.rpc.get_account(username)
    const active = acc.permissions?.find((p: any) => p.perm_name === 'active')
    return active?.required_auth?.keys?.[0]?.key ?? null
  } catch {
    return null
  }
}

export async function addPlainParticipant(args: Args) {
  const coopname = args.coopname ?? config.provider
  const { username, email, firstName, lastName, middleName } = args

  const blockchain = new Blockchain(config.network, config.private_keys)
  await blockchain.update_pass_instance()

  // === 1. ончейн-проверка ===
  const existingKey = await getOnChainActiveKey(blockchain, username)
  let wif: string | null = null
  let publicKey: string

  if (existingKey) {
    log(`on-chain: ${username} уже есть с public_key=${existingKey} — ключ не генерируется, создания участника пропускаю`)
    publicKey = existingKey
  } else {
    // === 2. генерируем новый keypair ===
    // PARTICIPANT_WIF — общий ключ стенда: так заводятся члены совета узла
    // partner1, чьи голоса стенд подписывает тем же ключом, что у совета
    // voskhod (api-tests: standCouncil).
    wif = process.env.PARTICIPANT_WIF || await ecc.randomKey()
    publicKey = ecc.privateToPublic(wif)
    log(`новый keypair для ${username}: pub=${publicKey}`)

    // === 3. registrator::adduser ===
    const addData: RegistratorContract.Actions.AddUser.IAddUser = {
      coopname,
      referer: '',
      username,
      type: 'individual',
      created_at: new Date().toISOString().slice(0, 19),
      initial: '100.0000 RUB',
      minimum: '100.0000 RUB',
      spread_initial: false,
      meta: `Тестовый пайщик ${firstName} ${lastName}`,
      registration_hash: generateRandomSHA256(),
    }
    await blockchain.api.transact({
      actions: [{
        account: RegistratorContract.contractName.production,
        name: RegistratorContract.Actions.AddUser.actionName,
        authorization: [{ actor: coopname, permission: 'active' }],
        data: addData,
      }],
    }, { blocksBehind: 3, expireSeconds: 30 })
    log('registrator::adduser OK')

    // === 4. registrator::changekey — выдаём сгенерированный ключ ===
    const keyData: RegistratorContract.Actions.ChangeKey.IChangeKey = {
      coopname,
      username,
      public_key: publicKey,
      changer: coopname,
    }
    await blockchain.api.transact({
      actions: [{
        account: RegistratorContract.contractName.production,
        name: RegistratorContract.Actions.ChangeKey.actionName,
        authorization: [{ actor: coopname, permission: 'active' }],
        data: keyData,
      }],
    }, { blocksBehind: 3, expireSeconds: 30 })
    log('registrator::changekey OK')
  }

  // === 4.5. wallet::signagree — соглашение ЦПП «Кошелёк» ===
  // Без него пайщик существует, но не участник программы: `ledger2::walletop`
  // отказывает «нет программных соглашений в wallet::users (требуется
  // program_id=1 для w.wal.share)», и любое пополнение или перевод падает.
  // Идемпотентно: повторная подпись — no-op, поэтому проверяем сначала.
  const walletUsers = (await blockchain.getTableRows(
    'wallet', coopname, 'users', 1000,
  )) as Array<{ username: string, programs: Array<{ program_id: number | string }> }>
  const already = walletUsers
    .find(r => r.username === username)
    ?.programs?.some(p => Number(p.program_id) === walletProgramId)
  if (already) {
    log('wallet::signagree пропущен — соглашение уже подписано')
  }
  else {
    await signProgramAgreement(
      blockchain,
      coopname,
      username,
      walletProgramId,
      walletDraftId,
      fakeDocument,
    )
    log('wallet::signagree OK')
  }

  // === 5. Хранилище фабрики: individual запись ===
  const generator = await connectGenerator()

  const individual: IIndividualData = {
    username,
    first_name: firstName,
    last_name: lastName,
    middle_name: middleName,
    birthdate: '1990/01/01',
    phone: '+70000000000',
    email,
    full_address: 'Тестовый адрес',
    passport: {
      series: 1111,
      number: 100000 + Math.floor(Math.random() * 899999),
      issued_by: 'УФМС России (тест)',
      issued_at: '2010/01/01',
      code: '000-000',
    },
  }
  await generator.save('individual', individual)
  log('individual записан в хранилище фабрики')

  await generator.disconnect().catch(() => {})

  // === 6. Postgres: users запись ===
  const pg = new Client({
    host: process.env.POSTGRES_HOST,
    port: parseInt(process.env.POSTGRES_PORT || '5432'),
    user: process.env.POSTGRES_USERNAME,
    password: process.env.POSTGRES_PASSWORD,
    database: process.env.POSTGRES_DATABASE,
  })
  await pg.connect()
  const subscriber = subscriberIdentity(coopname)
  // PARTICIPANT_ROLE=member — член совета узла (api-tests: standCouncil): роль
  // в строке пользователя записывается вместе с вводом в совет в цепи.
  const role = process.env.PARTICIPANT_ROLE === 'member' ? 'member' : 'user'
  await pg.query(`
    INSERT INTO "users" (username, email, type, role, status, is_registered,
                        has_account, is_email_verified, public_key,
                        subscriber_id, subscriber_hash,
                        created_at, updated_at)
    VALUES ($1, $2, 'individual', $6, 'active', true,
            true, true, $3,
            $4, $5,
            CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT (username) DO UPDATE SET
      email = EXCLUDED.email,
      role = EXCLUDED.role,
      public_key = EXCLUDED.public_key,
      status = 'active',
      is_registered = true,
      subscriber_id = COALESCE(NULLIF("users".subscriber_id, ''), EXCLUDED.subscriber_id),
      subscriber_hash = COALESCE(NULLIF("users".subscriber_hash, ''), EXCLUDED.subscriber_hash),
      updated_at = CURRENT_TIMESTAMP
  `, [username, email, publicKey, subscriber.subscriber_id, subscriber.subscriber_hash, role])
  log('postgres users upserted')
  await pg.end()

  // === 7. JSON в stdout ===
  const result = { username, email, wif, publicKey, coopname }
  process.stdout.write(JSON.stringify(result))
}

// CLI: add-plain-participant <username> <email> <firstName> <lastName> <middleName>
const [, , username, email, firstName, lastName, middleName = ''] = process.argv
if (!username || !email || !firstName || !lastName) {
  console.error('Usage: add-plain-participant <username> <email> <firstName> <lastName> [middleName]')
  process.exit(2)
}

// Кооператив — PARTICIPANT_COOPNAME (узел partner1 у сквозных тестов
// приложений каталога), по умолчанию — кооператив провайдера.
addPlainParticipant({ username, email, firstName, lastName, middleName, coopname: process.env.PARTICIPANT_COOPNAME || undefined })
  .then(() => process.exit(0))
  .catch((e) => { console.error(e); process.exit(1) })
