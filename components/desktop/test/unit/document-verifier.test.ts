import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { zipSync, strToU8 } from 'fflate';
import { Checksum256, PrivateKey } from '@wharfkit/antelope';
import {
  canonicalizeMeta,
  checkCertificatePresence,
  checkCompositeHash,
  checkIntegrity,
  checkMetaHash,
  checkSignature,
  DocumentParseError,
  parseSingle,
  parseZipBytes,
  recoverUtf8Name,
  signedAtForHash,
  type CanonicalizationMode,
  type Sha256Hex,
  type SigFile,
} from 'src/shared/lib/document-verifier';

const nodeSha256: Sha256Hex = async (data: Uint8Array) =>
  createHash('sha256').update(data).digest('hex');

const deps = { sha256: nodeSha256 };
const TEST_PRIV = PrivateKey.from('5KQwrPbwdL6PhXujxW37FSSQZ1JiwsST4cqQzDeyXtP79zkvFD3');
const TEST_PUB = TEST_PRIV.toPublic().toString();

async function buildSignedFixture(mode: CanonicalizationMode = 'jcs-1.0'): Promise<{
  pdf: Uint8Array;
  sig: SigFile;
}> {
  const pdf = new TextEncoder().encode('%PDF-1.4\nfixture content\n%%EOF');
  const meta = { title: 'Заявление о вступлении', registry_id: 100, coopname: 'voskhod' };
  const docHash = (await nodeSha256(pdf)).toUpperCase();
  const metaHash = await nodeSha256(new TextEncoder().encode(canonicalizeMeta(meta, mode)));
  const compositeHash = await nodeSha256(new TextEncoder().encode(metaHash.toLowerCase() + docHash.toUpperCase()));
  const signedAt = '2026-06-01T12:34:56.000';
  const signedHash = await nodeSha256(
    new TextEncoder().encode(compositeHash.toLowerCase() + signedAtForHash(signedAt))
  );
  const signature = TEST_PRIV.signDigest(Checksum256.from(signedHash)).toString();

  const sig: SigFile = {
    v: '2.0',
    canonicalization: mode,
    algorithm: { name: 'ecdsa-secp256k1', oid: '1.3.132.0.10' },
    hash: { name: 'sha256', oid: '2.16.840.1.101.3.4.2.1' },
    content: { filename: 'statement.pdf', mime: 'application/pdf' },
    canonical: {
      doc_hash: docHash,
      meta_hash: metaHash,
      hash: compositeHash,
    },
    meta,
    signatures: [
      {
        public_key: TEST_PUB,
        signature,
        signed_at: signedAt,
        signed_hash: signedHash,
        signer_certificate: {
          type: 'individual',
          username: 'member1',
          first_name: 'Иван',
          last_name: 'Иванов',
          middle_name: 'Иванович',
        },
        issuer_signature: null,
      },
    ],
  };

  return { pdf, sig };
}

describe('document-verifier checks (C1–C5)', () => {
  it('проходит C1–C5 на подлинном документе с jcs-1.0 и legacy-node-stringify', async () => {
    for (const mode of ['jcs-1.0', 'legacy-node-stringify'] as const) {
      const { pdf, sig } = await buildSignedFixture(mode);
      expect((await checkIntegrity(pdf, sig, deps)).status).toBe('pass');
      expect((await checkMetaHash(sig, deps)).status).toBe('pass');
      expect((await checkCompositeHash(sig, deps)).status).toBe('pass');
      expect((await checkSignature(sig, deps)).status).toBe('pass');
      expect(checkCertificatePresence(sig).status).toBe('pass');
    }
  });

  it('отклоняет изменённый PDF (C1 fail) и изменённые метаданные (C2 fail)', async () => {
    const { pdf, sig } = await buildSignedFixture('jcs-1.0');
    const tamperedPdf = new Uint8Array(pdf);
    tamperedPdf[0] ^= 0xff;

    const c1 = await checkIntegrity(tamperedPdf, sig, deps);
    expect(c1.status).toBe('fail');
    expect(c1.detailCode).toBe('c1Mismatch');

    const tamperedSig: SigFile = {
      ...sig,
      meta: { ...sig.meta, title: 'Подменённый заголовок' },
    };
    const c2 = await checkMetaHash(tamperedSig, deps);
    expect(c2.status).toBe('fail');
    expect(c2.detailCode).toBe('c2Mismatch');
  });

  it('отклоняет подпись при неверном signed_hash или битой криптоподписи (C4 fail)', async () => {
    const { sig } = await buildSignedFixture('jcs-1.0');
    const wrongTimeSig: SigFile = {
      ...sig,
      signatures: [{ ...sig.signatures[0]!, signed_at: '2026-06-02T00:00:00.000' }],
    };
    const c4Time = await checkSignature(wrongTimeSig, deps);
    expect(c4Time.status).toBe('fail');
    expect(c4Time.detailCode).toBe('c4SignedHashMismatch');

    const otherPriv = PrivateKey.generate('K1');
    const badCryptoSig: SigFile = {
      ...sig,
      signatures: [
        {
          ...sig.signatures[0]!,
          signature: otherPriv.signDigest(Checksum256.from(sig.signatures[0]!.signed_hash)).toString(),
        },
      ],
    };
    const c4Bad = await checkSignature(badCryptoSig, deps);
    expect(c4Bad.status).toBe('fail');
    expect(c4Bad.detailCode).toBe('c4InvalidSignature');
  });

  it('отклоняет сертификат без username или обязательных полей (C5 fail)', async () => {
    const { sig } = await buildSignedFixture('jcs-1.0');
    const noUserSig: SigFile = {
      ...sig,
      signatures: [
        {
          ...sig.signatures[0]!,
          signer_certificate: { ...sig.signatures[0]!.signer_certificate, username: '' },
        },
      ],
    };
    const c5 = checkCertificatePresence(noUserSig);
    expect(c5.status).toBe('fail');
    expect(c5.detailCode).toBe('c5MissingUsername');

    const incompleteSig: SigFile = {
      ...sig,
      signatures: [
        {
          ...sig.signatures[0]!,
          signer_certificate: {
            type: 'individual',
            username: 'member1',
            first_name: 'Иван',
            last_name: '',
          } as SigFile['signatures'][number]['signer_certificate'],
        },
      ],
    };
    const c5Incomplete = checkCertificatePresence(incompleteSig);
    expect(c5Incomplete.status).toBe('fail');
    expect(c5Incomplete.detailCode).toBe('c5Incomplete');
  });
});

describe('document-verifier parse (PDF + .coopsig и ZIP)', () => {
  it('разбирает одиночную пару PDF + .coopsig', async () => {
    const { pdf, sig } = await buildSignedFixture('jcs-1.0');
    const pdfFile = new File([pdf as BlobPart], 'statement.pdf', { type: 'application/pdf' });
    const sigFile = new File([JSON.stringify(sig)], 'statement.coopsig', { type: 'application/json' });

    const res = await parseSingle(pdfFile, sigFile);
    expect(res.isPackage).toBe(false);
    expect(res.documents).toHaveLength(1);
    expect(res.documents[0]!.name).toBe('statement');
  });

  it('разбирает ZIP с manifest.json и кириллическими именами', async () => {
    const { pdf, sig } = await buildSignedFixture('jcs-1.0');
    const manifest = {
      v: '1.0',
      generator: 'test',
      created_at: '2026-06-01T12:00:00Z',
      documents: [
        {
          name: 'Заявление пайщика',
          document: 'Заявление.pdf',
          signature: 'Заявление.coopsig',
        },
      ],
    };
    const zipBytes = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      'Заявление.pdf': pdf,
      'Заявление.coopsig': strToU8(JSON.stringify(sig)),
    });

    const res = parseZipBytes(zipBytes);
    expect(res.isPackage).toBe(true);
    expect(res.documents).toHaveLength(1);
    expect(res.documents[0]!.name).toBe('Заявление пайщика');
  });

  it('разбирает ZIP без manifest.json и восстанавливает UTF-8 из latin1-мохибейка', async () => {
    const { pdf, sig } = await buildSignedFixture('jcs-1.0');
    const utf8Bytes = new TextEncoder().encode('Протокол_12');
    const mojibake = Array.from(utf8Bytes, (b) => String.fromCharCode(b)).join('');
    expect(recoverUtf8Name(mojibake)).toBe('Протокол_12');

    const zipBytes = zipSync({
      [`${mojibake}.pdf`]: pdf,
      [`${mojibake}.coopsig`]: strToU8(JSON.stringify(sig)),
    });

    const res = parseZipBytes(zipBytes);
    expect(res.documents).toHaveLength(1);
    expect(res.documents[0]!.name).toBe('Протокол_12');
  });

  it('выбрасывает DocumentParseError на архиве без пар PDF + .coopsig', () => {
    const zipBytes = zipSync({ 'readme.txt': strToU8('empty') });
    expect(() => parseZipBytes(zipBytes)).toThrow(DocumentParseError);
  });
});
