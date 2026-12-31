import { webcrypto } from 'node:crypto';
import { PrivateKey } from '@wharfkit/antelope';
import { MemoryFactoryStorage, documentMetaKey } from '@coopenomics/docs-factory';
import {
  canonicalJcs,
  edgeIdOf,
  edgeKeyOf,
  GENESIS_LEDGER_HASH,
  IntercoopDocumentFormatVersion,
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  type DocumentBundle,
} from '@coopenomics/intercoop';

(globalThis as unknown as { window?: { crypto: typeof webcrypto } }).window = { crypto: webcrypto };

import { Classes } from '@coopenomics/sdk';
import { Cooperative } from 'cooptypes';
import config from '~/config/config';
import { IntercoopDocumentsController } from '~/application/intercoop/controllers/intercoop-documents.controller';
import type {
  AuthenticatedIntercoopPeer,
  IntercoopAuthenticatedRequest,
} from '~/application/intercoop/guards/intercoop-auth.guard';
import { DocumentBundleService } from '~/application/intercoop/services/document-bundle.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import type { IntercoopLinkRepository } from '~/domain/intercoop/repositories/intercoop-link.repository';
import type { VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import { DocumentInnercoopAdapter } from '~/infrastructure/innercoop/document-innercoop.adapter';
import { fastSha256Hex } from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import type { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';
import type { PgFactoryStorage } from '~/infrastructure/generator/pg-factory-storage';
import type { WinstonLoggerService } from '~/application/logger/logger-app.service';

const PEER_CHAIN = 'b'.repeat(64);
const PEER_ACCOUNT = 'coopbeta';
const EDGE_KEY = edgeKeyOf(PEER_CHAIN, PEER_ACCOUNT);

const STATUS_TO_BC: Record<IntercoopLinkStatus, number> = {
  [IntercoopLinkStatus.PROPOSED]: 0,
  [IntercoopLinkStatus.ACTIVE]: 1,
  [IntercoopLinkStatus.DEGRADED]: 2,
  [IntercoopLinkStatus.PAUSED]: 3,
  [IntercoopLinkStatus.SUSPENDED]: 4,
  [IntercoopLinkStatus.CLOSED]: 5,
};

function makeLink(status: IntercoopLinkStatus): IntercoopLinkDomainEntity {
  return new IntercoopLinkDomainEntity(
    {
      _id: 'link-1',
      block_num: 1,
      present: true,
      status,
      endpoint_url: 'https://beta.coop.example',
      peer_rpc_url: 'https://rpc.beta.example',
    },
    {
      link_id: edgeIdOf(EDGE_KEY),
      coopname: config.coopname,
      edge_key: EDGE_KEY,
      peer_chain_id: PEER_CHAIN,
      peer_account: PEER_ACCOUNT,
      blockchain_status: STATUS_TO_BC[status],
      manifest_mode: IntercoopManifestMode.ANO_SIGNED,
      manifest_hash: '0'.repeat(64),
      protocol_min: 1,
      protocol_max: 1,
      outbound_balance: '0.0000 RUB',
      inbound_balance: '0.0000 RUB',
      open_balance_limit: '50000.0000 RUB',
      decayed_clearing_vol: '0',
      decay_updated_at: null,
      ledger_chain_hash: GENESIS_LEDGER_HASH,
      ledger_seq: '0',
      last_reconcile_hash: GENESIS_LEDGER_HASH,
      last_reconcile_at: null,
      enabled_apps: ['marketplace'],
    },
  );
}

function makePeerRequest(peer: AuthenticatedIntercoopPeer): IntercoopAuthenticatedRequest {
  return { intercoopPeer: peer } as unknown as IntercoopAuthenticatedRequest;
}

describe('DocumentBundleService & IntercoopDocumentsController (99D-8)', () => {
  const coopKey = PrivateKey.generate('K1');
  const coopWif = coopKey.toWif();
  const peerKey = PrivateKey.generate('K1');
  const peerWif = peerKey.toWif();

  const mockLogger = {
    setContext: jest.fn(),
    warn: jest.fn(),
    log: jest.fn(),
    debug: jest.fn(),
    error: jest.fn(),
  } as unknown as WinstonLoggerService;

  const peerAuth: AuthenticatedIntercoopPeer = {
    chain_id: PEER_CHAIN,
    account: PEER_ACCOUNT,
    edge_key: EDGE_KEY,
    public_key: peerKey.toPublic().toString(),
  };

  function createHarness(options?: {
    linkStatus?: IntercoopLinkStatus | null;
    httpRequestJson?: jest.Mock;
    vaultGetWif?: jest.Mock;
  }) {
    const storage = new MemoryFactoryStorage();
    const link =
      options?.linkStatus === null
        ? null
        : makeLink(options?.linkStatus ?? IntercoopLinkStatus.ACTIVE);

    const linkRepo = {
      findByEdgeKey: jest.fn().mockResolvedValue(link),
    } as unknown as IntercoopLinkRepository;

    const httpClient = {
      requestJson: options?.httpRequestJson ?? jest.fn(),
    } as unknown as IntercoopHttpClient;

    const vault = {
      getWif: options?.vaultGetWif ?? jest.fn().mockResolvedValue(coopWif),
    } as unknown as VaultDomainService;

    const service = new DocumentBundleService(
      storage as unknown as PgFactoryStorage,
      linkRepo,
      httpClient,
      vault,
      mockLogger,
      null,
    );

    const controller = new IntercoopDocumentsController(service, linkRepo);
    return { storage, linkRepo, httpClient, vault, service, controller };
  }

  it('GET /intercoop/documents/:hash доступен в active/degraded/paused/suspended и запрещён в proposed/closed', async () => {
    const allowedStatuses = [
      IntercoopLinkStatus.ACTIVE,
      IntercoopLinkStatus.DEGRADED,
      IntercoopLinkStatus.PAUSED,
      IntercoopLinkStatus.SUSPENDED,
    ];

    for (const status of allowedStatuses) {
      const { service, controller } = createHarness({ linkStatus: status });
      const stored = await service.storeIntercoopDocument({
        html: '<html><body>Заявление 1110</body></html>',
        meta: { title: 'Заявление 1110', registry_id: 1110, coopname: config.coopname },
        formatVersion: IntercoopDocumentFormatVersion.V2,
      });
      await service.countersignAsCoop(stored.doc_hash);

      const bundle = await controller.getDocumentByHash(makePeerRequest(peerAuth), stored.doc_hash);
      expect(bundle.doc_hash).toBe(stored.doc_hash);
      expect(bundle.format_version).toBe(IntercoopDocumentFormatVersion.V2);
      expect(bundle.signatures).toHaveLength(1);
    }

    for (const forbidden of [IntercoopLinkStatus.PROPOSED, IntercoopLinkStatus.CLOSED]) {
      const { controller } = createHarness({ linkStatus: forbidden });
      await expect(
        controller.getDocumentByHash(makePeerRequest(peerAuth), 'a'.repeat(64)),
      ).rejects.toMatchObject({
        code: IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS,
      });
    }

    const { controller: missingLinkCtrl } = createHarness({ linkStatus: null });
    await expect(
      missingLinkCtrl.getDocumentByHash(makePeerRequest(peerAuth), 'a'.repeat(64)),
    ).rejects.toMatchObject({
      code: IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND,
    });
  });

  it('fetchFromPeer проверяет и бессрочно сохраняет комплект формата 1.x (PDF + legacy/1.1.0 подпись)', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF', 'utf-8');
    const docHash = fastSha256Hex(pdfBytes);
    const meta = { title: 'Заявление 1110 (формат 1.x)', registry_id: 1110, coopname: PEER_ACCOUNT };

    const signedDoc = await new Classes.Document(peerWif).signDocument(
      {
        full_title: meta.title,
        html: '<p>Заявление 1110</p>',
        hash: docHash.toUpperCase(),
        meta,
        binary: pdfBytes.toString('base64'),
      },
      PEER_ACCOUNT,
      1,
    );

    const peerBundle: DocumentBundle = {
      format_version: IntercoopDocumentFormatVersion.V1,
      doc_hash: docHash,
      meta,
      html_base64: Buffer.from('<p>Заявление 1110</p>', 'utf-8').toString('base64'),
      pdf_base64: pdfBytes.toString('base64'),
      signatures: signedDoc.signatures.map((s) => ({
        id: s.id,
        signer: s.signer,
        public_key: s.public_key,
        signature: s.signature,
        signed_at: s.signed_at,
        signed_hash: s.signed_hash.toLowerCase(),
        meta: typeof s.meta === 'string' ? s.meta : JSON.stringify(s.meta ?? {}),
      })),
    };

    const httpMock = jest.fn().mockResolvedValue(peerBundle);
    const { service, storage } = createHarness({ httpRequestJson: httpMock });

    const fetched = await service.fetchFromPeer(
      { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
      docHash,
    );

    expect(fetched.format_version).toBe(IntercoopDocumentFormatVersion.V1);
    expect(fetched.doc_hash).toBe(docHash);
    expect(fetched.signatures).toHaveLength(1);

    // Документ бессрочно сохранён в PgFactoryStorage (factory_documents)
    const persisted = await storage.findDocument({ hash: docHash.toUpperCase() });
    expect(persisted).not.toBeNull();
    expect(Buffer.from(persisted!.binary).equals(pdfBytes)).toBe(true);
    // Убеждаемся, что повторная выдача с локального узла работает
    const reServed = await service.getDocumentBundle(docHash);
    expect(reServed.format_version).toBe(IntercoopDocumentFormatVersion.V1);
    expect(reServed.signatures).toHaveLength(1);
  });

  it('fetchFromPeer проверяет формат 2.x (HTML-подлинник + detached SigFile v2.0 и ASN.1 DER CMS/PKCS#7)', async () => {
    const html = '<!DOCTYPE html><html><body>Акт приёма-передачи v2</body></html>';
    const htmlBuf = Buffer.from(html, 'utf-8');
    const docHash = fastSha256Hex(htmlBuf);
    const meta = { title: 'Акт v2', registry_id: 2001, coopname: PEER_ACCOUNT };

    const signedDoc = await new Classes.Document(peerWif).signDocument(
      {
        full_title: meta.title,
        html,
        hash: docHash.toUpperCase(),
        meta,
        binary: htmlBuf.toString('base64'),
      },
      PEER_ACCOUNT,
      1,
    );

    const sigFile: Cooperative.Document.SigFile = {
      v: '2.0',
      canonicalization: 'jcs-1.0',
      algorithm: { name: 'ECDSA-secp256k1', oid: Cooperative.Document.SIG_ALGORITHM_OID_SECP256K1 },
      hash: { name: 'SHA-256', oid: Cooperative.Document.SIG_HASH_OID_SHA256 },
      content: { filename: `${docHash}.html`, mime: 'text/html' },
      canonical: {
        doc_hash: docHash.toUpperCase(),
        meta_hash: signedDoc.meta_hash,
        hash: signedDoc.hash,
      },
      meta: meta as never,
      signatures: [
        {
          public_key: signedDoc.signatures[0].public_key,
          signature: signedDoc.signatures[0].signature,
          signed_at: signedDoc.signatures[0].signed_at,
          signed_hash: signedDoc.signatures[0].signed_hash,
          signer_certificate: null,
          issuer_signature: null,
        },
      ],
    };

    const bundleV2: DocumentBundle = {
      format_version: IntercoopDocumentFormatVersion.V2,
      doc_hash: docHash,
      meta,
      html_base64: htmlBuf.toString('base64'),
      sig_file_base64: Buffer.from(canonicalJcs(sigFile), 'utf-8').toString('base64'),
      signatures: [
        {
          id: 1,
          signer: signedDoc.signatures[0].signer,
          public_key: signedDoc.signatures[0].public_key,
          signature: signedDoc.signatures[0].signature,
          signed_at: signedDoc.signatures[0].signed_at,
          signed_hash: signedDoc.signatures[0].signed_hash.toLowerCase(),
        },
      ],
    };

    const { service } = createHarness({
      httpRequestJson: jest.fn().mockResolvedValue(bundleV2),
    });

    const fetched = await service.fetchFromPeer(
      { chain_id: PEER_CHAIN, account: PEER_ACCOUNT },
      docHash,
    );
    expect(fetched.format_version).toBe(IntercoopDocumentFormatVersion.V2);
    expect(fetched.doc_hash).toBe(docHash);

    // Также проверяем ASN.1 DER CMS/PKCS#7 бинарный .sig (ContentInfo с OID SignedData)
    const cmsSignedDataOid = Buffer.from('2a864886f70d010702', 'hex');
    const cmsContentInfo = Buffer.concat([
      Buffer.from([0x30, 2 + cmsSignedDataOid.length, 0x06, cmsSignedDataOid.length]),
      cmsSignedDataOid,
    ]);
    const derSigBundle: DocumentBundle = {
      ...bundleV2,
      sig_file_base64: cmsContentInfo.toString('base64'),
    };
    const verifiedDer = await service.verifyDocumentBundle(derSigBundle, docHash);
    expect(verifiedDer.doc_hash).toBe(docHash);

    // Мусор с 0x30, но не CMS ContentInfo — отклоняется
    await expect(
      service.verifyDocumentBundle(
        {
          ...bundleV2,
          sig_file_base64: Buffer.from([0x30, 0x06, 0x02, 0x01, 0x01, 0x05, 0x00]).toString('base64'),
        },
        docHash,
      ),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE });
  });

  it('отклоняет комплект без проверяемых подписей и SigFile с подменённым meta', async () => {
    const html = '<html><body>Акт</body></html>';
    const htmlBuf = Buffer.from(html, 'utf-8');
    const docHash = fastSha256Hex(htmlBuf);
    const meta = { title: 'Акт', registry_id: 2003, coopname: PEER_ACCOUNT };
    const { service } = createHarness();

    await expect(
      service.verifyDocumentBundle(
        {
          format_version: IntercoopDocumentFormatVersion.V2,
          doc_hash: docHash,
          meta,
          html_base64: htmlBuf.toString('base64'),
          signatures: [],
        },
        docHash,
      ),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE });

    const signedDoc = await new Classes.Document(peerWif).signDocument(
      {
        full_title: meta.title,
        html,
        hash: docHash.toUpperCase(),
        meta,
        binary: htmlBuf.toString('base64'),
      },
      PEER_ACCOUNT,
      1,
    );
    const sigFile: Cooperative.Document.SigFile = {
      v: '2.0',
      canonicalization: 'jcs-1.0',
      algorithm: { name: 'ECDSA-secp256k1', oid: Cooperative.Document.SIG_ALGORITHM_OID_SECP256K1 },
      hash: { name: 'SHA-256', oid: Cooperative.Document.SIG_HASH_OID_SHA256 },
      content: { filename: `${docHash}.html`, mime: 'text/html' },
      canonical: {
        doc_hash: docHash.toUpperCase(),
        meta_hash: signedDoc.meta_hash,
        hash: signedDoc.hash,
      },
      meta: meta as never,
      signatures: [],
    };
    await expect(
      service.verifyDocumentBundle(
        {
          format_version: IntercoopDocumentFormatVersion.V2,
          doc_hash: docHash,
          meta: { ...meta, title: 'Подменённый заголовок' },
          html_base64: htmlBuf.toString('base64'),
          sig_file_base64: Buffer.from(canonicalJcs(sigFile), 'utf-8').toString('base64'),
          signatures: [],
        },
        docHash,
      ),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH });
  });

  it('сохраняет версию 1.0.0 подписи при fetchFromPeer и countersignAsCoop, не ломая цепочку SigFile', async () => {
    const html = '<html><body>Документ legacy 1.0.0</body></html>';
    const htmlBuf = Buffer.from(html, 'utf-8');
    const docHash = fastSha256Hex(htmlBuf);
    const meta = { title: 'Legacy 1.0.0', registry_id: 3000, coopname: PEER_ACCOUNT };
    const signedAt = '2026-12-30T10:00:00';
    const legacyHashes = await Classes.Document.calculateDocumentHashes(
      meta,
      docHash.toUpperCase(),
      signedAt,
      '1.0.0',
    );
    const legacySignature = peerKey.signDigest(legacyHashes.signed_hash);
    const peerBundle: DocumentBundle = {
      format_version: IntercoopDocumentFormatVersion.V2,
      doc_hash: docHash,
      meta,
      html_base64: htmlBuf.toString('base64'),
      signatures: [
        {
          id: 1,
          signer: PEER_ACCOUNT,
          public_key: peerKey.toPublic().toString(),
          signature: legacySignature.toString(),
          signed_at: signedAt,
          signed_hash: legacyHashes.signed_hash.toLowerCase(),
        },
      ],
    };

    const { service } = createHarness({ httpRequestJson: jest.fn().mockResolvedValue(peerBundle) });
    await service.fetchFromPeer({ chain_id: PEER_CHAIN, account: PEER_ACCOUNT }, docHash);

    const beforeCountersign = await service.getDocumentBundle(docHash);
    const verifiedBefore = await service.verifyDocumentBundle(beforeCountersign, docHash);
    expect(verifiedBefore.signatures).toHaveLength(1);
    const sigFileBefore = JSON.parse(
      Buffer.from(beforeCountersign.sig_file_base64 as string, 'base64').toString('utf-8'),
    ) as { canonicalization: string };
    expect(sigFileBefore.canonicalization).toBe('legacy-node-stringify');

    await service.countersignAsCoop(docHash);
    const afterCountersign = await service.getDocumentBundle(docHash);
    expect(afterCountersign.signatures).toHaveLength(2);
    const verifiedAfter = await service.verifyDocumentBundle(afterCountersign, docHash);
    expect(verifiedAfter.signatures.map((item) => item.signer)).toEqual([PEER_ACCOUNT, config.coopname]);
  });

  it('отклоняет подмену хэша, поддельную подпись, чужую подпись от другого документа и анкетные ПДн (NFR10)', async () => {
    const html = '<html><body>Оригинал</body></html>';
    const htmlBuf = Buffer.from(html, 'utf-8');
    const docHash = fastSha256Hex(htmlBuf);
    const meta = { title: 'Документ', registry_id: 1110 };

    const { service } = createHarness();

    // 1. Подмена тела документа
    await expect(
      service.verifyDocumentBundle(
        {
          format_version: IntercoopDocumentFormatVersion.V2,
          doc_hash: docHash,
          meta,
          html_base64: Buffer.from('<html><body>Подмена</body></html>', 'utf-8').toString('base64'),
          signatures: [],
        },
        docHash,
      ),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH });

    // 2. Подпись от ДРУГОГО документа (валидна криптографически, но signed_hash не привязан к docHash)
    const otherDocHash = fastSha256Hex('other-document');
    const otherSigned = await new Classes.Document(peerWif).signDocument(
      {
        full_title: 'Чужой',
        html: 'other-document',
        hash: otherDocHash.toUpperCase(),
        meta: { title: 'Чужой', registry_id: 999 },
        binary: Buffer.from('other-document').toString('base64'),
      },
      PEER_ACCOUNT,
      1,
    );
    await expect(
      service.verifyDocumentBundle(
        {
          format_version: IntercoopDocumentFormatVersion.V2,
          doc_hash: docHash,
          meta,
          html_base64: htmlBuf.toString('base64'),
          signatures: [
            {
              id: 1,
              signer: PEER_ACCOUNT,
              public_key: otherSigned.signatures[0].public_key,
              signature: otherSigned.signatures[0].signature,
              signed_at: otherSigned.signatures[0].signed_at,
              signed_hash: otherSigned.signatures[0].signed_hash.toLowerCase(),
            },
          ],
        },
        docHash,
      ),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE });

    // 3. Анкетные ПДн пайщика в meta — блокируются (INTERCOOP_PERSONAL_DATA_FORBIDDEN, NFR10)
    await expect(
      service.verifyDocumentBundle(
        {
          format_version: IntercoopDocumentFormatVersion.V2,
          doc_hash: docHash,
          meta: { ...meta, passport_number: '123456', first_name: 'Иван' },
          html_base64: htmlBuf.toString('base64'),
          signatures: [],
        },
        docHash,
      ),
    ).rejects.toMatchObject({ code: IntercoopErrorCode.INTERCOOP_PERSONAL_DATA_FORBIDDEN });
  });

  it('countersignAsCoop удостоверяет документ (Заявление 1110) ключом из Vault через @coopenomics/signing без выдачи ключа', async () => {
    const { service, storage, vault } = createHarness();
    const html = '<html><body>Заявление 1110 о трансляции паевого взноса</body></html>';
    const meta = { title: 'Заявление 1110', registry_id: 1110, coopname: config.coopname };

    const { doc_hash } = await service.storeIntercoopDocument({
      html,
      meta,
      formatVersion: IntercoopDocumentFormatVersion.V2,
    });

    const result = await service.countersignAsCoop(doc_hash, {
      meta: { purpose: 'statement_1110_autopilot' },
    });

    // Ключ не возвращается в результате
    expect(JSON.stringify(result)).not.toContain(coopWif);
    expect(result.doc_hash).toBe(doc_hash);
    expect(result.signer).toBe(config.coopname);
    expect(result.public_key).toBe(coopKey.toPublic().toString());
    expect((vault.getWif as jest.Mock).mock.calls.length).toBeGreaterThanOrEqual(1);

    // Подпись подтверждается независимой проверкой через @coopenomics/signing
    const valid = Classes.Document.validateSignature({
      id: 1,
      signer: result.signer,
      public_key: result.public_key,
      signature: result.signature,
      signed_at: result.signed_at,
      signed_hash: result.signed_hash,
      meta: '',
    });
    expect(valid).toBe(true);

    // Проверка expected_signers: если требуемого подписанта нет — отказ
    await expect(
      service.countersignAsCoop(doc_hash, { expected_signers: ['missinguser'] }),
    ).rejects.toBeInstanceOf(IntercoopError);

    // Если ожидаемый подписант уже подписал — проходит и дописывает вторую подпись
    const second = await service.countersignAsCoop(doc_hash, {
      expected_signers: [config.coopname],
    });
    expect(second.signer).toBe(config.coopname);

    // Проверка, что документ в PgFactoryStorage остался нетронутым (NFR8)
    const saved = await storage.findDocument({ hash: doc_hash.toUpperCase() });
    expect(saved).not.toBeNull();
    expect(saved!.meta_key).toBe(documentMetaKey(meta));
  });

  it('DocumentInnercoopAdapter делегирует fetchFromPeer и countersignAsCoop в DocumentBundleService', async () => {
    const { service } = createHarness();
    const { doc_hash } = await service.storeIntercoopDocument({
      html: '<html><body>Акт</body></html>',
      meta: { title: 'Акт', registry_id: 2002 },
    });

    const adapter = new DocumentInnercoopAdapter(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      service,
    );

    const countersigned = await adapter.countersignAsCoop(doc_hash);
    expect(countersigned.doc_hash).toBe(doc_hash);
    expect(
      Classes.Document.validateSignature({
        id: 1,
        signer: countersigned.signer,
        public_key: countersigned.public_key,
        signature: countersigned.signature,
        signed_at: countersigned.signed_at,
        signed_hash: countersigned.signed_hash,
        meta: '',
      }),
    ).toBe(true);
  });

  it('сохраняет lowercase-регистр doc_hash от партнёра при countersignAsCoop и сборке chainDoc для контракта', async () => {
    const html = '<html><body>Акт с lowercase doc_hash</body></html>';
    const htmlBuf = Buffer.from(html, 'utf-8');
    const docHashLower = fastSha256Hex(htmlBuf);
    const meta = { title: 'Акт lowercase', registry_id: 2010, coopname: PEER_ACCOUNT };

    const signedByPeer = await new Classes.Document(peerWif).signDocument(
      {
        full_title: meta.title,
        html,
        hash: docHashLower,
        meta,
        binary: htmlBuf.toString('base64'),
      },
      PEER_ACCOUNT,
      1,
    );

    const sigFileWithUpperHash: Cooperative.Document.SigFile = {
      v: '2.0',
      canonicalization: 'jcs-1.0',
      algorithm: { name: 'ECDSA-secp256k1', oid: Cooperative.Document.SIG_ALGORITHM_OID_SECP256K1 },
      hash: { name: 'SHA-256', oid: Cooperative.Document.SIG_HASH_OID_SHA256 },
      content: { filename: `${docHashLower}.html`, mime: 'text/html' },
      canonical: {
        doc_hash: docHashLower,
        meta_hash: signedByPeer.meta_hash.toUpperCase(),
        hash: signedByPeer.hash.toUpperCase(),
      },
      meta: meta as never,
      signatures: [
        {
          public_key: signedByPeer.signatures[0].public_key,
          signature: signedByPeer.signatures[0].signature,
          signed_at: signedByPeer.signatures[0].signed_at,
          signed_hash: signedByPeer.signatures[0].signed_hash.toLowerCase(),
          signer_certificate: null,
          issuer_signature: null,
        },
      ],
    };

    const peerBundle: DocumentBundle = {
      format_version: IntercoopDocumentFormatVersion.V2,
      doc_hash: docHashLower,
      meta,
      html_base64: htmlBuf.toString('base64'),
      sig_file_base64: Buffer.from(canonicalJcs(sigFileWithUpperHash), 'utf-8').toString('base64'),
      signatures: [
        {
          id: 1,
          signer: PEER_ACCOUNT,
          public_key: signedByPeer.signatures[0].public_key,
          signature: signedByPeer.signatures[0].signature,
          signed_at: signedByPeer.signatures[0].signed_at,
          signed_hash: signedByPeer.signatures[0].signed_hash.toLowerCase(),
        },
      ],
    };

    const { service } = createHarness({ httpRequestJson: jest.fn().mockResolvedValue(peerBundle) });
    await service.fetchFromPeer({ chain_id: PEER_CHAIN, account: PEER_ACCOUNT }, docHashLower);
    await service.countersignAsCoop(docHashLower, { expected_signers: [PEER_ACCOUNT] });

    const chainDoc = await service.buildChainDocumentForContract(docHashLower, [PEER_ACCOUNT, config.coopname]);
    expect(chainDoc.signatures).toHaveLength(2);
    // Контракт сверяет meta_hash с байтами meta и hash с цепочкой meta_hash + doc_hash
    expect(fastSha256Hex(chainDoc.meta)).toBe(chainDoc.meta_hash);
    expect([
      fastSha256Hex(chainDoc.meta_hash + chainDoc.doc_hash),
      fastSha256Hex(chainDoc.meta_hash + chainDoc.doc_hash.toUpperCase()),
    ]).toContain(chainDoc.hash);
    // Обе подписи обязаны соответствовать одному chainDoc.hash по формуле C++ DocumentCoreDetail
    for (const sig of chainDoc.signatures) {
      expect(sig.signed_hash).toBe(fastSha256Hex(`${chainDoc.hash}${sig.signed_at}`));
    }
  });
});
