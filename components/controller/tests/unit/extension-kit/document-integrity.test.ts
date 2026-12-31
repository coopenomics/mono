import { createHash } from 'node:crypto';
import {
  assertSignedDocumentIntegrity,
  DomainToBlockchainUtils,
  serializeSignedDocumentMeta,
} from '@coopenomics/extension-kit';

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function signedDoc(meta: Record<string, unknown>, version = '1.1.0') {
  const metaJson = serializeSignedDocumentMeta(meta, version);
  const meta_hash = sha256(metaJson);
  const doc_hash = 'A'.repeat(64);
  const hash = sha256(meta_hash + doc_hash);
  return {
    version,
    hash,
    doc_hash,
    meta_hash,
    meta,
    signatures: [{ id: 1, signer: 'ant' }],
  };
}

describe('целостность подписанного документа', () => {
  const utils = new DomainToBlockchainUtils();

  it('приводит meta к каноническому JSON и отдаёт его в цепь', () => {
    const meta = { z: 1, convert_amount: '1 500,00 RUB', registry_id: 1095 };
    const doc = signedDoc(meta);

    const chain = utils.convertSignedDocumentToBlockchainFormat(doc as any);

    expect(chain.meta).toBe(serializeSignedDocumentMeta(meta, '1.1.0'));
    expect(sha256(chain.meta)).toBe(doc.meta_hash);
  });

  it('отклоняет подмену meta при сохранённых подписи и хэшах', () => {
    const doc = signedDoc({ convert_amount: '1 500,00 RUB', registry_id: 1095 });
    const tampered = { ...doc, meta: { ...doc.meta, convert_amount: '999 999,00 RUB' } };

    expect(() => assertSignedDocumentIntegrity(tampered as any)).toThrow(
      expect.objectContaining({ code: 'KIT_DOCUMENT_META_HASH_MISMATCH' }),
    );
    expect(() => utils.convertSignedDocumentToBlockchainFormat(tampered as any)).toThrow();
  });

  it('отклоняет общий хэш, не соответствующий meta_hash и doc_hash', () => {
    const doc = signedDoc({ convert_amount: '1 500,00 RUB' });
    const tampered = { ...doc, hash: '0'.repeat(64) };

    expect(() => assertSignedDocumentIntegrity(tampered as any)).toThrow(
      expect.objectContaining({ code: 'KIT_DOCUMENT_HASH_CHAIN_MISMATCH' }),
    );
  });

  it('принимает legacy-документ версии 1.0.0 с JSON.stringify meta', () => {
    const meta = { registry_id: 1095, convert_amount: '1500 RUB' };
    const doc = signedDoc(meta, '1.0.0');

    expect(() => assertSignedDocumentIntegrity(doc as any)).not.toThrow();
  });

  it('отклоняет несериализуемую meta (undefined) кодом KIT_DOCUMENT_META_HASH_MISMATCH, без TypeError', () => {
    const doc = signedDoc({ convert_amount: '1500 RUB' }, '1.0.0');
    const broken = { ...doc, meta: undefined };

    expect(() => assertSignedDocumentIntegrity(broken as any)).toThrow(
      expect.objectContaining({ code: 'KIT_DOCUMENT_META_HASH_MISMATCH' }),
    );
  });

  it('принимает цепочку hash от meta_hash в верхнем регистре (паритет с контрактом)', () => {
    const meta = { registry_id: 1095, convert_amount: '1500 RUB' };
    const metaJson = serializeSignedDocumentMeta(meta, '1.1.0');
    const meta_hash = sha256(metaJson).toUpperCase();
    const doc_hash = 'A'.repeat(64);
    const hash = sha256(meta_hash + doc_hash);
    const doc = { version: '1.1.0', hash, doc_hash, meta_hash, meta, signatures: [] };

    expect(() => assertSignedDocumentIntegrity(doc as any)).not.toThrow();
  });
});
