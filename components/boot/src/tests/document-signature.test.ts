import { beforeAll, describe, expect, it } from 'vitest'
import { PrivateKey, generateKeyPair } from 'eosjs/dist/eosjs-key-conversions'
import { KeyType } from 'eosjs/dist/eosjs-numeric'
import { RegistratorContract } from 'cooptypes'
import Blockchain from '../blockchain'
import config from '../configs'
import { generateRandomUsername } from '../utils/randomUsername'
import { generateRandomSHA256 } from '../utils/randomHash'
import { computeSignedHash } from '../utils/signedHash'
import { buildDocumentHashes } from '../utils/documentMeta'

/**
 * Подпись пайщика под документом сделана ключом его аккаунта.
 *
 * Транзакции во все контракты отправляет кооператив своим ключом, а подписи
 * внутри документа до 17.09.2026 сверялись только с приложенным к ним же
 * открытым ключом. Значит любой ключ, поставленный рядом с чужим именем,
 * проходил как подпись этого человека: заявление о вступлении, выходе, акт
 * приёма результата — всё это можно было оформить за пайщика.
 *
 * Проверяется общий механизм (`verify_signer_keys_or_fail` в document_core),
 * одинаковый во всех контрактах; здесь он берётся на самом коротком пути —
 * заявлении о вступлении.
 */
const blockchain = new Blockchain(config.network, config.private_keys)

const COOP = 'voskhod'
const OWN_KEY = PrivateKey.fromString(process.env.EOSIO_PRV_KEY as string)

beforeAll(async () => {
  await blockchain.update_pass_instance()
}, 500_000)

function signedStatement(signer: string, key: PrivateKey, mode: 'modern' | 'legacy' | 'foreign' = 'modern') {
  const meta = '{}'
  const docHash = generateRandomSHA256()
  const { hash, meta_hash } = buildDocumentHashes(meta, docHash, '1.0.0')
  const signed_at = new Date().toISOString().slice(0, 19)
  const signed_hash = mode === 'modern'
    ? computeSignedHash(hash, signed_at)
    : mode === 'foreign'
      ? generateRandomSHA256()
      : hash
  return {
    hash,
    doc_hash: docHash,
    meta_hash,
    version: '1.0.0',
    meta,
    signatures: [
      {
        id: 1,
        signer,
        public_key: key.getPublicKey().toString(),
        // Подписывается уже готовый дайджест документа, второй аргумент выключает повторное хэширование.
        signature: key.sign(Buffer.from(signed_hash, 'hex'), false).toString(),
        signed_hash,
        signed_at,
        meta: '{}',
      },
    ],
  }
}

async function createAccount(username: string, key: PrivateKey) {
  const data: RegistratorContract.Actions.CreateAccount.ICreateAccount = {
    coopname: COOP,
    referer: '',
    username,
    public_key: key.getPublicKey().toString(),
    meta: '{}',
  }
  return blockchain.api.transact({
    actions: [{
      account: RegistratorContract.contractName.production,
      name: RegistratorContract.Actions.CreateAccount.actionName,
      authorization: [{ actor: COOP, permission: 'active' }],
      data,
    }],
  }, { blocksBehind: 3, expireSeconds: 30 })
}

async function regUser(username: string, statement: unknown) {
  return blockchain.api.transact({
    actions: [{
      account: RegistratorContract.contractName.production,
      name: RegistratorContract.Actions.RegisterUser.actionName,
      authorization: [{ actor: COOP, permission: 'active' }],
      data: {
        coopname: COOP,
        braname: '',
        username,
        type: 'individual',
        statement,
        registration_hash: generateRandomSHA256(),
      },
    }],
  }, { blocksBehind: 3, expireSeconds: 30 })
}

describe('подпись под документом принадлежит аккаунту подписанта', () => {
  it('заявление, подписанное чужим ключом, отклоняется', async () => {
    const username = generateRandomUsername()
    await createAccount(username, OWN_KEY)

    const foreign = generateKeyPair(KeyType.k1, { secureEnv: true }).privateKey
    await expect(regUser(username, signedStatement(username, foreign))).rejects.toThrow(
      /Public key does not belong to account/,
    )
  }, 120_000)

  it('заявление, подписанное ключом своего аккаунта, принимается', async () => {
    const username = generateRandomUsername()
    await createAccount(username, OWN_KEY)

    await expect(regUser(username, signedStatement(username, OWN_KEY))).resolves.toBeTruthy()
  }, 120_000)

  it('подмена meta при сохранённой подписи отклоняется', async () => {
    const username = generateRandomUsername()
    await createAccount(username, OWN_KEY)

    const valid = signedStatement(username, OWN_KEY)
    const tampered = {
      ...valid,
      meta: JSON.stringify({ convert_amount: '999999.0000 RUB' }),
    }
    await expect(regUser(username, tampered)).rejects.toThrow(/DOCUMENT_META_HASH_MISMATCH/)
  }, 120_000)

  it('легаси-подпись (signed_hash == hash без signed_at) отклоняется', async () => {
    const username = generateRandomUsername()
    await createAccount(username, OWN_KEY)

    await expect(regUser(username, signedStatement(username, OWN_KEY, 'legacy'))).rejects.toThrow(
      /DOCUMENT_SIGNED_HASH_MISMATCH/,
    )
  }, 120_000)

  it('документ без подписей отклоняется', async () => {
    const username = generateRandomUsername()
    await createAccount(username, OWN_KEY)

    const empty = { ...signedStatement(username, OWN_KEY), signatures: [] }
    await expect(regUser(username, empty)).rejects.toThrow(/DOCUMENT_SIGNATURES_REQUIRED/)
  }, 120_000)

  it('подпись над чужим дайджестом отклоняется, даже если криптографически верна', async () => {
    const username = generateRandomUsername()
    await createAccount(username, OWN_KEY)

    const foreign = signedStatement(username, OWN_KEY, 'foreign')
    await expect(regUser(username, foreign)).rejects.toThrow(/DOCUMENT_SIGNED_HASH_MISMATCH/)
  }, 120_000)

  it('документ с нулевым хэшем отклоняется, даже если подписан своим ключом', async () => {
    const username = generateRandomUsername()
    await createAccount(username, OWN_KEY)

    const zero = '0'.repeat(64)
    const signed_at = new Date().toISOString().slice(0, 19)
    const signed_hash = computeSignedHash(zero, signed_at)
    const zeroDoc = {
      hash: zero,
      doc_hash: zero,
      meta_hash: zero,
      version: '1.0.0',
      meta: '{}',
      signatures: [
        {
          id: 1,
          signer: username,
          public_key: OWN_KEY.getPublicKey().toString(),
          signature: OWN_KEY.sign(Buffer.from(signed_hash, 'hex'), false).toString(),
          signed_hash,
          signed_at,
          meta: '{}',
        },
      ],
    }
    await expect(regUser(username, zeroDoc)).rejects.toThrow(/DOCUMENT_HASH_REQUIRED/)
  }, 120_000)
})
