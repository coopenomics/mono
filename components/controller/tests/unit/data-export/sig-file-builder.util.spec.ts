import {
  buildCoopsigFile,
  canonicalSignedAt,
  coopsigFileNameFor,
  extractSignerSurnames,
  sanitizeArchiveSegment,
} from '~/application/data-export/services/utils/sig-file-builder.util';

describe('sig-file-builder.util', () => {
  it('нормализует signed_at без миллисекунд и суффикса Z', () => {
    expect(canonicalSignedAt('2026-12-30T12:34:56.789Z')).toBe('2026-12-30T12:34:56');
    expect(canonicalSignedAt('2026-12-30T12:34:56')).toBe('2026-12-30T12:34:56');
  });

  it('формирует канонический .coopsig (SigFile v2.0) с сохранением регистра хэшей', () => {
    const sig = buildCoopsigFile(
      {
        version: '1.1.0',
        doc_hash: 'ABCDEF0123',
        meta_hash: 'fedcba9876',
        hash: '112233aabb',
        meta: { title: 'Заявление', registry_id: 100 },
        signatures: [
          {
            signer: 'ivanov',
            public_key: 'EOS6MRyAjQq8ud7hVNYcfnVPJqcVpscN5So8BhtHuGYqET5GDW5CV',
            signature: 'SIG_K1_TestSig',
            signed_at: '2026-12-30T10:00:00.000Z',
            signed_hash: '998877',
            signer_certificate: { last_name: 'Иванов', first_name: 'Иван' },
          },
        ],
      },
      '01_Заявление_112233aabb_Иванов.pdf',
    );

    expect(sig.v).toBe('2.0');
    expect(sig.canonicalization).toBe('jcs-1.0');
    expect(sig.content.filename).toBe('01_Заявление_112233aabb_Иванов.pdf');
    expect(sig.content.mime).toBe('application/pdf');
    expect(sig.canonical).toEqual({
      doc_hash: 'ABCDEF0123',
      meta_hash: 'fedcba9876',
      hash: '112233aabb',
    });
    expect(sig.signatures[0].signed_at).toBe('2026-12-30T10:00:00');
    expect(coopsigFileNameFor('01_Заявление.pdf')).toBe('01_Заявление.coopsig');
  });

  it('санитизирует небезопасные символы и ограничивает длину сегментов пути', () => {
    expect(sanitizeArchiveSegment('Заявление: №1 / ООО "Восход"*?<>|')).toBe('Заявление_1_ООО_Восход');
    expect(sanitizeArchiveSegment('a'.repeat(120), 40).length).toBeLessThanOrEqual(40);
    expect(
      extractSignerSurnames({
        signatures: [
          { public_key: 'k', signature: 's', signed_hash: 'h', signer_certificate: { last_name: 'Петров' } },
          { public_key: 'k2', signature: 's2', signed_hash: 'h2', signer_certificate: { short_name: 'ПК «Восход»' } },
        ],
      }),
    ).toBe('Петров-ПК');
  });
});
