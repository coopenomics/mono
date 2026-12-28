import { PrivateKey } from '@wharfkit/antelope'
import { describe, expect, it } from 'vitest'
import { CURRENT_DOCUMENT_VERSION, Document, Vote } from './index'

/**
 * Подпись документа и голоса совета пакетом @coopenomics/signing (487-69,
 * 08.12.2026). Классы перенесены из @coopenomics/sdk без изменения поведения:
 * SDK отдаёт их дальше под прежними именами, приложения каталога берут этот
 * пакет без клиента API ядра.
 */

const generated = { hash: 'A'.repeat(64), meta: { registry_id: 100, coopname: 'voskhod', username: 'ant' } }

function key(): string {
  return PrivateKey.generate('K1').toString()
}

describe('@coopenomics/signing: подпись документа', () => {
  it('[platform.signing.document.happy.01] подписанный документ проходит проверку подписей', async () => {
    const signed = await new Document(key()).signDocument(generated, 'ant')
    expect(signed.version).toBe(CURRENT_DOCUMENT_VERSION)
    expect(signed.doc_hash).toBe(generated.hash)
    expect(signed.signatures).toHaveLength(1)
    expect(signed.signatures[0].signer).toBe('ant')
    expect(Document.validateDocument(signed)).toBe(true)
  })

  it('[platform.signing.document.side.01] вторая подпись присоединяется к первой, подписи идут по номеру', async () => {
    const first = await new Document(key()).signDocument(generated, 'ant')
    const both = await new Document(key()).signDocument({ ...generated, meta: generated.meta }, 'voskhod', 2, [
      { ...first, meta: generated.meta },
    ])
    expect(both.signatures.map(s => s.signer)).toEqual(['ant', 'voskhod'])
    expect(Document.validateDocument(both)).toBe(true)
  })

  it('[platform.signing.document.break.01] подмена подписи — документ не проходит проверку', async () => {
    const signed = await new Document(key()).signDocument(generated, 'ant')
    const other = await new Document(key()).signDocument(generated, 'ant')
    const forged = { ...signed, signatures: [{ ...signed.signatures[0], signature: other.signatures[0].signature }] }
    expect(Document.validateDocument(forged)).toBe(false)
  })

  it('[platform.signing.document.break.02] повтор номера подписи — отказ', async () => {
    const first = await new Document(key()).signDocument(generated, 'ant')
    await expect(new Document(key()).signDocument(generated, 'voskhod', 1, [first])).rejects.toThrow()
  })

  it('[platform.signing.document.side.02] форма цепи и обратно: метаданные строкой и объектом без потерь', async () => {
    const signed = await new Document(key()).signDocument(generated, 'ant')
    const chain = Document.finalize(signed)
    expect(typeof chain.meta).toBe('string')
    const parsed = Document.parse(chain)
    expect(parsed.meta).toEqual(generated.meta)
    expect(Document.validateDocument(parsed)).toBe(true)
  })

  it('[platform.signing.document.break.03] подпись без ключа — отказ', async () => {
    await expect(new Document().signDocument(generated, 'ant')).rejects.toThrow()
  })

  it('[platform.signing.document.side.03] compareDocuments принимает хэши цепи в нижнем регистре и отклоняет подмену meta', async () => {
    const signed = await new Document(key()).signDocument(generated, 'ant')
    const fromChain = {
      ...signed,
      hash: signed.hash.toLowerCase(),
      doc_hash: signed.doc_hash.toLowerCase(),
      meta_hash: signed.meta_hash.toLowerCase(),
    }
    expect((await Document.compareDocuments(fromChain, generated)).isValid).toBe(true)

    const tampered = { ...generated, meta: { ...generated.meta, username: 'intruder' } }
    const mismatch = await Document.compareDocuments(fromChain, tampered)
    expect(mismatch.isValid).toBe(false)
    expect(mismatch.differences.meta_hash).toBeDefined()
    expect(mismatch.differences.hash).toBeDefined()
  })
})

describe('@coopenomics/signing: голос совета', () => {
  it('[platform.signing.vote.happy.01] голос «за» проходит проверку подписи и хэша', async () => {
    const vote = await new Vote(key()).voteFor('voskhod', 'ant', 7)
    expect(vote.decision_id).toBe(7)
    expect(vote.permission).toBe('active')
    expect(Vote.validateVote(vote)).toBe(true)
    expect(await Vote.validateVoteWithHashCheck(vote, 'votefor')).toBe(true)
  })

  it('[platform.signing.vote.break.01] голос «против» не выдаётся за голос «за»', async () => {
    const vote = await new Vote(key()).voteAgainst('voskhod', 'ant', 7)
    expect(await Vote.validateVoteWithHashCheck(vote, 'voteagainst')).toBe(true)
    expect(await Vote.validateVoteWithHashCheck(vote, 'votefor')).toBe(false)
  })

  it('[platform.signing.vote.break.02] голос по другому решению не проходит проверку хэша', async () => {
    const vote = await new Vote(key()).voteFor('voskhod', 'ant', 7)
    expect(await Vote.validateVoteWithHashCheck({ ...vote, decision_id: 8 }, 'votefor')).toBe(false)
  })
})
