import { webcrypto } from 'node:crypto';
import { PrivateKey, KeyType } from '@wharfkit/antelope';

(globalThis as any).window = { crypto: webcrypto };

import { Classes } from '@coopenomics/sdk';
import { DocumentValidationService } from '~/domain/document/services/document-validation.service';

function makeOriginal(overrides: Partial<any> = {}) {
  return {
    full_title: 'Заявление',
    html: '<p>Заявление</p>',
    hash: 'AB'.repeat(32),
    meta: { registry_id: 1001, coopname: 'voskhod', username: 'ant', block_num: 42 },
    binary: '',
    ...overrides,
  };
}

describe('DocumentValidationService — проверка подписей и сверка с оригиналом в базе', () => {
  it('happy: подлинный документ с хэшами цепи в нижнем регистре проходит проверку, findByHash получает block_num и meta', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const original = makeOriginal();
    const signed = await new Classes.Document(key.toWif()).signDocument(original as any, 'ant', 1);
    const fromChain = {
      ...signed,
      hash: signed.hash.toLowerCase(),
      doc_hash: signed.doc_hash.toLowerCase(),
      meta_hash: signed.meta_hash.toLowerCase(),
    };

    const repo = { findByHash: jest.fn(async () => original) } as any;
    const service = new DocumentValidationService(repo);
    const res = await service.validateSignedDocument('doc-1', fromChain as any);

    expect(res.is_valid).toBe(true);
    expect(res.original_found).toBe(true);
    expect(res.hash_matches).toBe(true);
    expect(res.signatures_valid).toBe(true);
    expect(repo.findByHash).toHaveBeenCalledWith(fromChain.doc_hash, 42, fromChain.meta);
  });

  it('break: подмена meta при том же doc_hash — отказ (hash_matches = false)', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const original = makeOriginal();
    const forgedDraft = { ...original, meta: { ...original.meta, username: 'intruder' } };
    const signedForged = await new Classes.Document(key.toWif()).signDocument(forgedDraft as any, 'intruder', 1);

    const repo = { findByHash: jest.fn(async () => original) } as any;
    const service = new DocumentValidationService(repo);
    const res = await service.validateSignedDocument('doc-2', signedForged as any);

    expect(res.is_valid).toBe(false);
    expect(res.original_found).toBe(true);
    expect(res.hash_matches).toBe(false);
  });

  it('break: подмена meta в подписанном документе при сохранённых хэшах и подписи — отказ (hash_matches = false)', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const original = makeOriginal();
    const signed = await new Classes.Document(key.toWif()).signDocument(original as any, 'ant', 1);
    const tampered = { ...signed, meta: { ...signed.meta, username: 'intruder' } };

    const repo = { findByHash: jest.fn(async () => original) } as any;
    const service = new DocumentValidationService(repo);
    const res = await service.validateSignedDocument('doc-2b', tampered as any);

    expect(res.is_valid).toBe(false);
    expect(res.original_found).toBe(true);
    expect(res.hash_matches).toBe(false);
  });

  it('break: подставлена валидная подпись от другого документа (чужой signed_hash) — отказ (signatures_valid = false)', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const original = makeOriginal();
    const otherDoc = makeOriginal({ hash: 'CD'.repeat(32) });
    const signedOriginal = await new Classes.Document(key.toWif()).signDocument(original as any, 'ant', 1);
    const signedOther = await new Classes.Document(key.toWif()).signDocument(otherDoc as any, 'ant', 1);

    const grafted = { ...signedOriginal, signatures: signedOther.signatures };
    const repo = { findByHash: jest.fn(async () => original) } as any;
    const service = new DocumentValidationService(repo);
    const res = await service.validateSignedDocument('doc-3', grafted as any);

    expect(res.is_valid).toBe(false);
    expect(res.signatures_valid).toBe(false);
  });

  it('break: оригинала нет в базе — отказ (original_found = false)', async () => {
    const key = PrivateKey.generate(KeyType.K1);
    const original = makeOriginal();
    const signed = await new Classes.Document(key.toWif()).signDocument(original as any, 'ant', 1);

    const repo = { findByHash: jest.fn(async () => null) } as any;
    const service = new DocumentValidationService(repo);
    const res = await service.validateSignedDocument('doc-4', signed as any);

    expect(res.is_valid).toBe(false);
    expect(res.original_found).toBe(false);
  });
});
