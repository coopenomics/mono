import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BranchContract, GatewayContract, RegistratorContract, SovietContract } from 'cooptypes'
import { PrivateKey, sha256 } from 'eosjs/dist/eosjs-key-conversions'
import Blockchain from '../blockchain'
import config from '../configs'
import { getTotalRamUsage, globalRamStats } from '../utils/getTotalRamUsage'
import { addUser } from '../init/participant'
import { generateRandomUsername } from '../utils/randomUsername'
import { generateRandomSHA256 } from '../utils/randomHash'
import { computeSignedHash } from '../utils/signedHash'
import { buildDocumentHashes } from '../utils/documentMeta'
import { signWalletAgreement } from './wallet/signWalletAgreement'
import { depositToWallet } from './wallet/depositToWallet'
import { processDecision } from './soviet/processDecision'
import { getParticipant } from './registrator/getParticipant'
import { registerUser } from './registrator/registerUser'

const blockchain = new Blockchain(config.network, config.private_keys)
let tester1: string
const walletProgramStates1: any[] = []

const fakeDocument = {
  hash: '157192B276DA23CC84AB078FC8755C051C5F0430BF4802E55718221E6B76C777',
  public_key: 'PUB_K1_5JhMfxbsNebajHcTEK8yC9uNN9Dit9hEmzE8ri8yMhhzzEtUA4',
  signature: 'SIG_K1_KmKWPBC8dZGGDGhbKEoZEzPr3h5crRrR2uLdGRF5DJbeibY1MY1bZ9sPwHsgmPfiGFv9psfoCVsXFh9TekcLuvaeuxRKA8',
  meta: '{}',
}

beforeAll(async () => {
  await blockchain.update_pass_instance()
}, 500_000)

afterAll(() => {
  console.log('\n📊 **RAM USAGE SUMMARY** 📊')
  let totalGlobalRam = 0

  for (const [key, ramUsed] of Object.entries(globalRamStats)) {
    console.log(`  ${key} = ${(ramUsed / 1024).toFixed(2)} kb`)
    totalGlobalRam += ramUsed
  }

  console.log(`\n💾 **TOTAL RAM USED IN TESTS**: ${(totalGlobalRam / 1024).toFixed(2)} kb\n`)
})

describe('тест Registrator', () => {
  it('регистируем пайщика 1', async () => {
    const coopname = 'voskhod'
    const tester1 = generateRandomUsername()

    await registerUser(blockchain, coopname, tester1)
  })

  it('регистируем пайщика 2', async () => {
    const coopname = 'voskhod'
    const tester2 = generateRandomUsername()

    await registerUser(blockchain, coopname, tester2)
  })

  it('отказ оплаты освобождает карточку для повторной подачи', async () => {
    const coopname = 'voskhod'
    const { registerWith } = await createRegistrant(coopname)
    const firstHash = generateRandomSHA256()
    await registerWith(firstHash)

    await transactAsCoop(coopname, GatewayContract.contractName.production, GatewayContract.Actions.DeclineIncome.actionName, {
      coopname,
      income_hash: firstHash,
      reason: 'проверка возврата карточки',
    })

    await expect(registerWith(generateRandomSHA256())).resolves.toBeTruthy()
  }, 240_000)

  it('повторный registration_hash отклоняется среди активных кандидатов', async () => {
    const coopname = 'voskhod'
    const first = await createRegistrant(coopname)
    const second = await createRegistrant(coopname)
    const registrationHash = generateRandomSHA256()

    await first.registerWith(registrationHash)
    await expect(second.registerWith(registrationHash))
      .rejects
      .toThrow(/REGISTRATOR_REGISTRATION_HASH_DUPLICATE/)
  }, 240_000)

  it('совет не подтверждает и не отклоняет неоплаченного кандидата', async () => {
    const coopname = 'voskhod'
    const { makeStatement, registerWith } = await createRegistrant(coopname)
    const registrationHash = generateRandomSHA256()
    await registerWith(registrationHash)

    await expect(transactAs('soviet', RegistratorContract.contractName.production, 'confirmreg', {
      coopname,
      registration_hash: registrationHash,
      authorization: makeStatement(),
    })).rejects.toThrow(/REGISTRATOR_CANDIDATE_NOT_PAYED/)

    await expect(transactAs('soviet', RegistratorContract.contractName.production, 'declinereg', {
      coopname,
      registration_hash: registrationHash,
      reason: 'проверка статуса кандидата',
    })).rejects.toThrow(/REGISTRATOR_CANDIDATE_NOT_PAYED/)
  }, 240_000)

  it('организация может повторно подать reguser в другой кооператив без дублей в storages, individual по-прежнему блокируется (99D-3)', async () => {
    const coopA = 'voskhod'
    const coopB = generateRandomUsername()
    const orgUser = generateRandomUsername()

    // Создаём второй активный кооператив coopB в той же подсети
    const coopBKey = await blockchain.generateKeypair(coopB, undefined, 'Второй кооператив теста')
    await blockchain.addUser({
      coopname: coopA,
      referer: '',
      username: coopB,
      type: 'organization',
      created_at: '2026-01-15T10:00:00',
      initial: '100.0000 RUB',
      minimum: '300.0000 RUB',
      spread_initial: true,
      meta: '',
      registration_hash: generateRandomSHA256(),
    })
    await blockchain.changeKey({ coopname: coopA, changer: coopA, username: coopB, public_key: coopBKey.publicKey })
    const regCoopHash = generateRandomSHA256()
    await blockchain.registerCooperative({
      username: coopB,
      coopname: coopB,
      params: {
        is_cooperative: true,
        coop_type: 'conscoop',
        announce: `${coopB}.test.coop`,
        description: 'Тестовый кооператив B',
        initial: '100.0000 RUB',
        minimum: '300.0000 RUB',
        org_initial: '100.0000 RUB',
        org_minimum: '300.0000 RUB',
      },
      document: {
        hash: regCoopHash,
        signatures: [],
        meta: '{}',
        version: '1.0.0',
        doc_hash: regCoopHash,
        meta_hash: regCoopHash,
      } as any,
    })
    await blockchain.preInit({ coopname: coopB, username: coopA, status: 'active' })

    // Создаём аккаунт организации и регистрируем сначала в coopA, затем в coopB
    const orgAccount = await blockchain.generateKeypair(orgUser, undefined, 'Организация-член двух кооперативов')
    const orgPriv = PrivateKey.fromString(orgAccount.privateKey)
    const makeOrgStatement = () => {
      const meta = '{}'
      const docHash = generateRandomSHA256()
      const { hash, meta_hash } = buildDocumentHashes(meta, docHash, '1.0.0')
      const signed_at = new Date().toISOString().slice(0, 19)
      const signed_hash = computeSignedHash(hash, signed_at)
      return {
        version: '1.0.0',
        hash,
        doc_hash: docHash,
        meta_hash,
        meta,
        signatures: [{
          id: 1,
          signer: orgUser,
          public_key: orgPriv.getPublicKey().toString(),
          signature: orgPriv.sign(Buffer.from(signed_hash, 'hex'), false).toString(),
          signed_hash,
          signed_at,
          meta: '{}',
        }],
      }
    }

    await transactAsCoop(coopA, RegistratorContract.contractName.production, RegistratorContract.Actions.CreateAccount.actionName, {
      coopname: coopA,
      referer: '',
      username: orgUser,
      public_key: orgAccount.publicKey,
      meta: '',
    })

    await transactAsCoop(coopA, RegistratorContract.contractName.production, RegistratorContract.Actions.RegisterUser.actionName, {
      coopname: coopA,
      braname: '',
      username: orgUser,
      type: 'organization',
      statement: makeOrgStatement(),
      registration_hash: generateRandomSHA256(),
    })

    const orgRegHashB = generateRandomSHA256()
    await transactAsCoop(coopB, RegistratorContract.contractName.production, RegistratorContract.Actions.RegisterUser.actionName, {
      coopname: coopB,
      braname: '',
      username: orgUser,
      type: 'organization',
      statement: makeOrgStatement(),
      registration_hash: orgRegHashB,
    })

    const rows = await blockchain.getTableRows(
      RegistratorContract.contractName.production,
      RegistratorContract.contractName.production,
      'accounts',
      1,
      orgUser,
      orgUser,
    )
    const storages = (rows[0]?.storages ?? []) as string[]
    expect(storages).toContain(coopA)
    expect(storages).toContain(coopB)
    expect(new Set(storages).size).toBe(storages.length)

    // Отказ оплаты в coopB удаляет только coopB из storages, сохраняя членство/карточку в coopA
    await transactAsCoop(coopB, GatewayContract.contractName.production, GatewayContract.Actions.DeclineIncome.actionName, {
      coopname: coopB,
      income_hash: orgRegHashB,
      reason: 'проверка точечного сброса storages для организации',
    })

    const rowsAfterDecline = await blockchain.getTableRows(
      RegistratorContract.contractName.production,
      RegistratorContract.contractName.production,
      'accounts',
      1,
      orgUser,
      orgUser,
    )
    expect(rowsAfterDecline[0]?.type).toBe('organization')
    expect(rowsAfterDecline[0]?.storages).toContain(coopA)
    expect(rowsAfterDecline[0]?.storages).not.toContain(coopB)

    // Для individual повторная подача reguser в другой кооператив по-прежнему заблокирована
    const individual = await createRegistrant(coopA)
    await individual.registerWith(generateRandomSHA256())
    await expect(transactAsCoop(coopB, RegistratorContract.contractName.production, RegistratorContract.Actions.RegisterUser.actionName, {
      coopname: coopB,
      braname: '',
      username: individual.username,
      type: 'individual',
      statement: individual.makeStatement(),
      registration_hash: generateRandomSHA256(),
    })).rejects.toThrow(/повторное получение невозможно/)
  }, 240_000)
})

async function transactAs(actor: string, account: string, name: string, data: unknown) {
  return blockchain.api.transact({
    actions: [{ account, name, authorization: [{ actor, permission: 'active' }], data }],
  }, { blocksBehind: 3, expireSeconds: 30 })
}

async function transactAsCoop(coopname: string, account: string, name: string, data: unknown) {
  return transactAs(coopname, account, name, data)
}

async function createRegistrant(coopname: string) {
  const username = generateRandomUsername()
  const account = await blockchain.generateKeypair(username, undefined, 'Аккаунт теста регистратора')
  const key = PrivateKey.fromString(account.privateKey)

  await transactAsCoop(coopname, RegistratorContract.contractName.production, RegistratorContract.Actions.CreateAccount.actionName, {
    coopname,
    referer: '',
    username,
    public_key: account.publicKey,
    meta: '',
  })

  const makeStatement = () => {
    const meta = '{}'
    const docHash = generateRandomSHA256()
    const { hash, meta_hash } = buildDocumentHashes(meta, docHash, '1.0.0')
    const signed_at = new Date().toISOString().slice(0, 19)
    const signed_hash = computeSignedHash(hash, signed_at)
    return {
      version: '1.0.0',
      hash,
      doc_hash: docHash,
      meta_hash,
      meta,
      signatures: [{
        id: 1,
        signer: username,
        public_key: key.getPublicKey().toString(),
        signature: key.sign(Buffer.from(signed_hash, 'hex'), false).toString(),
        signed_hash,
        signed_at,
        meta: '{}',
      }],
    }
  }

  const registerWith = (registration_hash: string, statement = makeStatement()) =>
    transactAsCoop(coopname, RegistratorContract.contractName.production, RegistratorContract.Actions.RegisterUser.actionName, {
      coopname,
      braname: '',
      username,
      type: 'individual',
      statement,
      registration_hash,
    })

  return { username, makeStatement, registerWith }
}

function verifyOnBranch(coopname: string, braname: string, verificator: string, username: string) {
  const data: RegistratorContract.Actions.VerifyAccount.IVerifyAccount = {
    coopname,
    braname,
    verificator,
    username,
    procedure: 'passport',
  }
  return transactAsCoop(coopname, RegistratorContract.contractName.production, RegistratorContract.Actions.VerifyAccount.actionName, data)
}

describe('верификация по паспорту на кооперативном участке', () => {
  const coopname = 'voskhod'
  const trustee = generateRandomUsername()
  const participant = generateRandomUsername()
  const braname = generateRandomUsername()

  beforeAll(async () => {
    await registerUser(blockchain, coopname, trustee)
    await registerUser(blockchain, coopname, participant)
    const data: BranchContract.Actions.CreateBranch.ICreateBranch = { coopname, braname, trustee }
    await transactAsCoop(coopname, BranchContract.contractName.production, BranchContract.Actions.CreateBranch.actionName, data)
  }, 500_000)

  it('председатель участка не сверяет свою личность', async () => {
    await expect(verifyOnBranch(coopname, braname, trustee, trustee))
      .rejects
      .toThrow('Свою личность на участке не сверяют')
  })

  it('председатель участка сверяет другого пайщика', async () => {
    await verifyOnBranch(coopname, braname, trustee, participant)
  })
})
