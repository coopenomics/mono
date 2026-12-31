import { createHash } from 'node:crypto';
import { serializeDocumentMeta } from '@coopenomics/signing';
import { SignedDigitalDocumentInputDTO } from './signed-digital-document-input.dto';

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

describe('SignedDigitalDocumentInputDTO.toDocument', () => {
  it('отдаёт канонический JSON meta, по которому посчитан meta_hash', () => {
    const meta = { z: 1, convert_amount: '1 500,00 RUB', registry_id: 1095 };
    const metaJson = serializeDocumentMeta(meta, '1.1.0');
    const meta_hash = sha256(metaJson);
    const doc_hash = 'A'.repeat(64);
    const hash = sha256(meta_hash + doc_hash);
    const dto = new SignedDigitalDocumentInputDTO({
      version: '1.1.0',
      hash,
      doc_hash,
      meta_hash,
      meta,
      signatures: [],
    } as any);

    const chain = dto.toDocument();
    expect(chain.meta).toBe(metaJson);
    expect(sha256(chain.meta)).toBe(meta_hash);
  });

  it('принимает meta строкой и всё равно отдаёт канонический JSON объекта', () => {
    const meta = { z: 1, convert_amount: '1 500,00 RUB', registry_id: 1095 };
    const metaJson = serializeDocumentMeta(meta, '1.1.0');
    const meta_hash = sha256(metaJson);
    const dto = new SignedDigitalDocumentInputDTO({
      version: '1.1.0',
      hash: sha256(meta_hash + 'B'.repeat(64)),
      doc_hash: 'B'.repeat(64),
      meta_hash,
      meta: JSON.stringify({ ...meta, z: 1 }),
      signatures: [],
    } as any);

    expect(dto.toDocument().meta).toBe(metaJson);
  });
});
