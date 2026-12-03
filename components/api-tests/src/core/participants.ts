/**
 * Свежий пайщик под тест. Общих участников (ant, фикстуры) тесты не портят:
 * их состояние видят все следующие файлы прогона, а порядок файлов — не
 * контракт. Кто меняет состояние пайщика (подписи, кошельки, выход), берёт
 * своего.
 *
 * Создаёт его тот же скрипт стенда, что и фикстуры docs-harness
 * (boot add-plain-participant): регистрация в цепи с ключом, соглашение
 * «Кошелёк», карточка и строка пользователя. Это подготовка стенда, а не
 * проверяемое поведение, поэтому она идёт мимо API — как сид.
 */
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import ecc from 'eosjs-ecc'
import type { Who } from './auth'
import { ApiError, gqlRaw } from './client'
import { CHAIN_URL, COOP, DEFAULT_WIF, REPO_ROOT } from './env'
import { transact } from './chain'
import { chainDoc } from './documents'

/** Имя аккаунта: 12 символов из a-z1-5, начинается с префикса теста. */
export function randomAccount(prefix = 'at'): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz12345'
  const bytes = crypto.randomBytes(12)
  let s = prefix.toLowerCase().replace(/[^a-z1-5]/g, '').slice(0, 4)
  for (let i = 0; s.length < 12; i++)
    s += alphabet[bytes[i] % alphabet.length]
  return s
}

export interface FreshMemberOptions {
  /** Префикс имени — по нему видно в логах стенда, какой тест завёл пайщика. */
  prefix?: string
  firstName?: string
  lastName?: string
  middleName?: string
  /**
   * Без адреса получателя уведомлений: фабрика заводит его той же формулой,
   * что контроллер, а без секрета узла — не заводит. Для случаев «адреса нет».
   */
  withoutNotificationAddress?: boolean
  /**
   * Общий ключ стенда вместо своего: члены совета стенда голосуют одной
   * транзакцией этим ключом (council.ts, standCouncil).
   */
  standKey?: boolean
  /** Роль узла в строке пользователя: член совета (`member`) вместо пайщика. */
  role?: 'member'
}

/** Новый пайщик кооператива (role=user) с собственным ключом. */
export function freshMember(opts: FreshMemberOptions = {}): Who {
  const account = randomAccount(opts.prefix)
  const email = `${account}@api-tests.coop`
  const r = spawnSync(
    'pnpm',
    [
      '--filter', '@coopenomics/boot', 'exec', 'esno', 'src/scripts/add-plain-participant.ts',
      account, email, opts.firstName ?? 'Тест', opts.lastName ?? 'Внешнийслой', opts.middleName ?? 'Проверочный',
    ],
    {
      cwd: REPO_ROOT,
      // Кооператив пайщика — кооператив стенда (partner1 у тестов приложений).
      env: { ...process.env, CHAIN_URL, PARTICIPANT_COOPNAME: COOP, ...(opts.standKey ? { PARTICIPANT_WIF: DEFAULT_WIF } : {}), ...(opts.role ? { PARTICIPANT_ROLE: opts.role } : {}), ...(opts.withoutNotificationAddress ? { SERVER_SECRET: '' } : {}) },
      encoding: 'utf8',
    },
  )
  if (r.status !== 0)
    throw new Error(`add-plain-participant ${account} упал:\n${(r.stderr || r.stdout).slice(-2000)}`)
  const last = (r.stdout || '').split('\n').filter(l => l.trim()).pop() ?? ''
  const j = JSON.parse(last)
  if (!j.wif)
    throw new Error(`add-plain-participant ${account} не вернул ключ`)
  return { account, email, wif: j.wif }
}

export interface Candidate {
  username: string
  email: string
  /** Ключ кандидата: им он входит заново, когда сессия закрыта. */
  wif: string
  token: string
  subscriberId: string
  isEmailVerified: boolean
}

const REGISTER = `mutation($d:RegisterAccountInput!){ registerAccount(data:$d){
  tokens{ access{ token } } account{ username provider_account{ email subscriber_id is_email_verified } } } }`

/**
 * Кандидат открытой регистрации — как с формы вступления: учётная запись и
 * токен есть, советом пайщик ещё не принят. `ip` — адрес клиента для лимитов
 * по IP (X-Forwarded-For).
 */
export async function registerCandidate(opts: { prefix?: string, email?: string, ip?: string } = {}): Promise<Candidate> {
  const username = randomAccount(opts.prefix ?? 'cand')
  const wif = await ecc.randomKey()
  const r = await gqlRaw<any>(null, REGISTER, {
    d: {
      email: opts.email ?? `${username}@api-tests.coop`,
      type: 'individual',
      username,
      public_key: ecc.privateToPublic(wif),
      individual_data: {
        first_name: 'Тест',
        last_name: 'Кандидатов',
        middle_name: 'Проверочный',
        birthdate: '1990-01-01',
        phone: '+70000000000',
        full_address: 'г. Москва, ул. Тестовая, 1',
      },
    },
  }, opts.ip ? { 'X-Forwarded-For': opts.ip } : {})
  if (r.errors.length)
    throw new ApiError(r.errors, r.status)
  const pa = r.data.registerAccount.account.provider_account
  return {
    username,
    email: pa.email,
    wif,
    token: r.data.registerAccount.tokens.access.token,
    subscriberId: pa.subscriber_id,
    isEmailVerified: pa.is_email_verified,
  }
}

/**
 * Решение о приёме кандидата в цепи: registrator::adduser от кооператива —
 * кандидат становится пайщиком цепи (тем путём, каким его принимает совет).
 */
export async function admitCandidate(username: string, createdAt = new Date().toISOString().slice(0, 19)): Promise<void> {
  await transact({ account: COOP, email: '', wif: DEFAULT_WIF }, [{
    account: 'registrator',
    name: 'adduser',
    authorization: [{ actor: COOP, permission: 'active' }],
    data: {
      coopname: COOP,
      referer: '',
      username,
      type: 'individual',
      created_at: createdAt,
      initial: '100.0000 RUB',
      minimum: '100.0000 RUB',
      spread_initial: false,
      meta: 'api-tests: приём кандидата',
      registration_hash: crypto.randomBytes(32).toString('hex'),
    },
  }])
}

/**
 * Ключ принятого пайщика в цепи. `adduser` заводит аккаунт без ключа пайщика —
 * им управляет кооператив; документ, подписанный пайщиком, цепь примет только
 * после выдачи ключа (так же делает boot-скрипт add-plain-participant).
 */
export async function grantMemberKey(username: string, publicKey: string): Promise<void> {
  await transact({ account: COOP, email: '', wif: DEFAULT_WIF }, [{
    account: 'registrator',
    name: 'changekey',
    authorization: [{ actor: COOP, permission: 'active' }],
    data: { coopname: COOP, changer: COOP, username, public_key: publicKey },
  }])
}

/**
 * Соглашение пайщика с программой кошелька (wallet::signagree). Без него цепь
 * не проводит операции по паевому кошельку пайщика — в том числе выплату
 * паевого при выходе. Принятым через `adduser` его подписывает кооператив.
 */
export async function signWalletAgreement(who: Who): Promise<void> {
  await transact({ account: COOP, email: '', wif: DEFAULT_WIF }, [{
    account: 'wallet',
    name: 'signagree',
    authorization: [{ actor: COOP, permission: 'active' }],
    data: { coopname: COOP, username: who.account, program_id: 1, document: chainDoc([who]), draft_id: 1 },
  }])
}
