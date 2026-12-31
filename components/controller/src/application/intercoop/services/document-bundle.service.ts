import { Inject, Injectable, Optional } from '@nestjs/common';
import { sql, type Kysely } from 'kysely';
import type { IMetaDocument } from '@coopenomics/docs-templates';
import { documentMetaKey, type StoredDocument } from '@coopenomics/docs-factory';
import {
  assertNoPersonalData,
  canonicalJcs,
  edgeKeyOf,
  IntercoopDocumentFormatVersion,
  IntercoopError,
  IntercoopErrorCode,
  type DocumentBundle,
  type DocumentSignatureEntry,
} from '@coopenomics/intercoop';
import { documentBundleSchema } from '@coopenomics/intercoop/schemas';
import type {
  InnerCountersignedDocument,
  InnerCountersignOptions,
  InnerDocumentPeerRef,
  InnerPeerDocumentBundle,
} from '@coopenomics/innercoop';
import { Classes } from '@coopenomics/sdk';
import { Cooperative } from 'cooptypes';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import { VAULT_DOMAIN_SERVICE, type VaultDomainService } from '~/domain/vault/services/vault-domain.service';
import { wifPermissions } from '~/domain/vault/types/vault.types';
import type { DB } from '~/infrastructure/database/kysely/database.types';
import { KYSELY } from '~/infrastructure/database/kysely/kysely.tokens';
import { PgFactoryStorage } from '~/infrastructure/generator/pg-factory-storage';
import { fastSha256Hex } from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';

const HEX64_RE = /^[0-9a-f]{64}$/;
const SIGNATURES_COLLECTION = 'signatures' as const;
const SIG_FILE_VERSION = '2.0' as const;
const CANONICAL_MODE_JCS = 'jcs-1.0' as const;
const LEGACY_DOC_VERSION = '1.0.0' as const;
const MODERN_DOC_VERSION = Classes.CURRENT_DOCUMENT_VERSION;

type SigFile = Cooperative.Document.SigFile;

interface StoredSignatureRecord {
  [key: string]: unknown;
  intercoop_doc_hash: string;
  format_version?: IntercoopDocumentFormatVersion;
  sig_file_base64?: string;
  document_version?: string;
  signatures?: DocumentSignatureEntry[];
  updated_at?: string;
}

export interface StoreIntercoopDocumentInput {
  html: string;
  meta: Record<string, unknown>;
  binary?: Uint8Array | Buffer;
  formatVersion?: IntercoopDocumentFormatVersion;
  fullTitle?: string;
}

export interface BuiltSignedChainDocument {
  version: string;
  hash: string;
  doc_hash: string;
  meta_hash: string;
  meta: string;
  signatures: Array<{
    id: number;
    signer: string;
    public_key: string;
    signature: string;
    signed_at: string;
    signed_hash: string;
    meta: string;
  }>;
}

/**
 * Content-addressed документооборот Федерации v4.0 (FR33–FR36, FR39, NFR8, NFR10, NFR17):
 * - выдача полных комплектов `DocumentBundle` по `GET /intercoop/documents/:hash`
 *   с обратной совместимостью форматов `1.x` (PDF) и `2.x` (HTML + detached `.sig`) Фабрики подписей;
 * - реализация `DOCUMENT_PORT.fetchFromPeer` с криптографической проверкой хэша подлинника,
 *   подписей (`@coopenomics/signing`), отсутствия анкетных ПДн и бессрочным сохранением
 *   в `PgFactoryStorage` (без механизмов удаления, NFR8);
 * - реализация `DOCUMENT_PORT.countersignAsCoop` — серверное удостоверение документа
 *   ключом кооператива из Vault (ч. 5 ст. 12 63-ФЗ) без выдачи приватного ключа.
 */
@Injectable()
export class DocumentBundleService {
  constructor(
    private readonly pgStorage: PgFactoryStorage,
    @Inject(INTERCOOP_LINK_REPOSITORY) private readonly linkRepo: IntercoopLinkRepository,
    private readonly httpClient: IntercoopHttpClient,
    @Inject(VAULT_DOMAIN_SERVICE) private readonly vault: VaultDomainService,
    private readonly logger: WinstonLoggerService,
    @Optional() @Inject(KYSELY) private readonly db: Kysely<DB> | null = null,
  ) {
    this.logger.setContext(DocumentBundleService.name);
  }

  /**
   * Сохраняет локально сформированный документ (например, двусторонний Акт сверки)
   * бессрочно в `PgFactoryStorage` без механизмов удаления (`NFR8`).
   */
  async storeIntercoopDocument(input: StoreIntercoopDocumentInput): Promise<{
    doc_hash: string;
    format_version: IntercoopDocumentFormatVersion;
    stored: StoredDocument;
  }> {
    assertNoPersonalData(input.meta, 'storeIntercoopDocument.meta');
    const formatVersion = input.formatVersion ?? IntercoopDocumentFormatVersion.V2;
    const htmlBuf = Buffer.from(input.html, 'utf-8');
    const binaryBuf = input.binary ? Buffer.from(input.binary) : htmlBuf;
    const canonicalSource =
      formatVersion === IntercoopDocumentFormatVersion.V1 ? binaryBuf : htmlBuf;
    const docHashLower = fastSha256Hex(canonicalSource);
    const meta = this.ensureMetaRegistryId(input.meta);

    const stored: StoredDocument = {
      hash: docHashLower.toUpperCase(),
      meta_key: documentMetaKey(meta),
      full_title: input.fullTitle ?? (typeof meta.title === 'string' ? meta.title : ''),
      html: input.html,
      meta: meta as unknown as StoredDocument['meta'],
      binary: new Uint8Array(binaryBuf),
    };

    await this.pgStorage.saveDocument(stored);
    await this.appendSignatureRecord({
      intercoop_doc_hash: docHashLower,
      format_version: formatVersion,
      document_version: MODERN_DOC_VERSION,
      signatures: [],
    });

    return { doc_hash: docHashLower, format_version: formatVersion, stored };
  }

  /**
   * Собирает content-addressed комплект `DocumentBundle` для выдачи по
   * замороженному маршруту `GET /intercoop/documents/:hash` (FR33, NFR10, NFR17).
   */
  async getDocumentBundle(rawDocHash: string): Promise<DocumentBundle> {
    const docHash = this.normalizeDocHash(rawDocHash);
    const stored = await this.findStoredDocument(docHash);
    if (!stored) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_REQUIRED,
        `Document ${docHash} not found in local storage`,
        { httpStatus: 404, retryable: false, params: { doc_hash: docHash } },
      );
    }

    const meta = this.asRecord(stored.meta);
    assertNoPersonalData(meta, `GET /intercoop/documents/${docHash} meta`);

    const sigState = await this.loadMergedSignatureState(docHash, stored);
    const formatVersion = this.resolveFormatVersion(docHash, stored, sigState.formatVersion);
    const htmlBase64 = stored.html ? Buffer.from(stored.html, 'utf-8').toString('base64') : undefined;
    const pdfBase64 = this.extractPdfBase64(stored, formatVersion);
    const sigFileBase64 =
      sigState.sigFileBase64 ??
      (sigState.signatures.length > 0
        ? await this.buildDetachedSigFileBase64({
            docHash: stored.hash,
            meta,
            formatVersion,
            documentVersion: sigState.documentVersion,
            signatures: sigState.signatures,
          })
        : undefined);

    const bundle: DocumentBundle = {
      format_version: formatVersion,
      doc_hash: docHash,
      meta,
      ...(htmlBase64 ? { html_base64: htmlBase64 } : {}),
      ...(sigFileBase64 ? { sig_file_base64: sigFileBase64 } : {}),
      ...(pdfBase64 ? { pdf_base64: pdfBase64 } : {}),
      signatures: sigState.signatures,
    };

    assertNoPersonalData(bundle, `GET /intercoop/documents/${docHash}`);
    return documentBundleSchema.parse(bundle);
  }

  /**
   * Реализация `DOCUMENT_PORT.fetchFromPeer` (FR33, FR39, NFR8, NFR10):
   * загружает комплект документа у партнёра, криптографически проверяет хэш
   * подлинника (форматы `1.x` и `2.x`) и все подписи, проверяет отсутствие
   * анкетных ПДн и бессрочно сохраняет документ в `PgFactoryStorage`.
   */
  async fetchFromPeer(
    peer: InnerDocumentPeerRef,
    rawDocHash: string,
  ): Promise<InnerPeerDocumentBundle> {
    const docHash = this.normalizeDocHash(rawDocHash);
    const baseUrl = await this.resolvePeerEndpointUrl(peer);

    const rawBundle = await this.httpClient.requestJson<unknown>({
      baseUrl,
      path: `/intercoop/documents/${docHash}`,
      method: 'GET',
      signed: true,
      skipPiiCheck: true,
    });

    const verified = await this.verifyDocumentBundle(rawBundle, docHash);
    await this.persistVerifiedBundle(verified);

    return {
      format_version: verified.format_version,
      doc_hash: verified.doc_hash,
      meta: verified.meta,
      ...(verified.html_base64 ? { html_base64: verified.html_base64 } : {}),
      ...(verified.sig_file_base64 ? { sig_file_base64: verified.sig_file_base64 } : {}),
      ...(verified.pdf_base64 ? { pdf_base64: verified.pdf_base64 } : {}),
      signatures: verified.signatures.map((sig) => ({ ...sig })),
    };
  }

  /**
   * Криптографическая верификация комплекта документа форматов `1.x` и `2.x`
   * Фабрики подписей:
   * - строгая схема `documentBundleSchema` и запрет анкетных ПДн (`assertNoPersonalData`);
   * - проверка хэша подлинника (`PDF` для `1.x`, `HTML` для `2.x`);
   * - проверка отсоединённого `.sig` (JSON `SigFile` v2.0 или DER CMS/PKCS#7);
   * - проверка каждой подписи через `@coopenomics/signing` (`Classes.Document.validateSignature`)
   *   и криптографической привязки `signed_hash` к `(meta, doc_hash, signed_at)`.
   */
  async verifyDocumentBundle(rawBundle: unknown, expectedDocHash?: string): Promise<DocumentBundle> {
    assertNoPersonalData(rawBundle, 'IntercoopDocumentBundle');
    const parsed = documentBundleSchema.safeParse(rawBundle);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Invalid document bundle: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
        { retryable: false },
      );
    }

    const bundle = parsed.data;
    const normalizedHash = bundle.doc_hash.toLowerCase();
    if (expectedDocHash && normalizedHash !== this.normalizeDocHash(expectedDocHash)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH,
        `Document hash mismatch: expected ${expectedDocHash.toLowerCase()}, got ${normalizedHash}`,
        { retryable: false },
      );
    }

    const sigFile = this.parseAndValidateSigFile(bundle.sig_file_base64, normalizedHash);
    this.verifyOriginalContentHash(bundle, normalizedHash, sigFile);
    await this.verifyBundleSignatures(bundle, normalizedHash, sigFile);

    return {
      ...bundle,
      doc_hash: normalizedHash,
    };
  }

  /**
   * Реализация `DOCUMENT_PORT.countersignAsCoop` (FR34, FR39, NFR8, NFR11):
   * дописывает серверную электронную подпись кооператива (ч. 5 ст. 12 63-ФЗ)
   * ключом узла из Vault через `@coopenomics/signing` без выдачи приватного ключа.
   */
  async countersignAsCoop(
    rawDocHash: string,
    options?: InnerCountersignOptions,
  ): Promise<InnerCountersignedDocument> {
    const docHash = this.normalizeDocHash(rawDocHash);
    const stored = await this.requireStoredDocument(docHash);
    const meta = this.asRecord(stored.meta);
    const sigState = await this.loadMergedSignatureState(docHash, stored);
    await this.assertExpectedSignersPresent(docHash, meta, sigState.signatures, options?.expected_signers);

    const wif = await this.resolveCountersignWif(options?.permission);
    const nextId = this.nextSignatureId(sigState.signatures);
    const newEntry = await this.createCountersignEntry(docHash, stored, meta, wif, nextId, options);
    await this.persistCountersignEntry(docHash, stored, meta, sigState, newEntry);

    return {
      doc_hash: docHash,
      signer: newEntry.signer,
      public_key: newEntry.public_key,
      signature: newEntry.signature,
      signed_at: newEntry.signed_at,
      signed_hash: newEntry.signed_hash,
    };
  }

  private async requireStoredDocument(docHash: string): Promise<StoredDocument> {
    const stored = await this.findStoredDocument(docHash);
    if (!stored) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_REQUIRED,
        `Cannot countersign unknown document ${docHash}`,
        { httpStatus: 404, retryable: false, params: { doc_hash: docHash } },
      );
    }
    return stored;
  }

  private async createCountersignEntry(
    docHash: string,
    stored: StoredDocument,
    meta: Record<string, unknown>,
    wif: string,
    nextSignatureId: number,
    options?: InnerCountersignOptions,
  ): Promise<DocumentSignatureEntry> {
    const generatedDoc = {
      full_title: stored.full_title ?? '',
      html: stored.html ?? '',
      hash: stored.hash,
      meta,
      binary: Buffer.from(stored.binary).toString('base64'),
    };
    const signedDoc = await new Classes.Document(wif).signDocument(
      generatedDoc,
      config.coopname,
      nextSignatureId,
    );
    const createdSig = signedDoc.signatures[signedDoc.signatures.length - 1];
    if (!createdSig || !Classes.Document.validateSignature(createdSig)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Cooperative countersign verification failed for document ${docHash}`,
        { retryable: false },
      );
    }

    const signatureMeta = options?.meta
      ? JSON.stringify({ law: '63-FZ-art12-p5', ...options.meta })
      : JSON.stringify({ law: '63-FZ-art12-p5', role: 'cooperative_countersign' });

    return {
      id: nextSignatureId,
      signer: createdSig.signer,
      public_key: createdSig.public_key,
      signature: createdSig.signature,
      signed_at: createdSig.signed_at,
      signed_hash: createdSig.signed_hash.toLowerCase(),
      meta: signatureMeta,
    };
  }

  private async persistCountersignEntry(
    docHash: string,
    stored: StoredDocument,
    meta: Record<string, unknown>,
    sigState: {
      signatures: DocumentSignatureEntry[];
      formatVersion?: IntercoopDocumentFormatVersion;
    },
    newEntry: DocumentSignatureEntry,
  ): Promise<void> {
    const merged = this.deduplicateSignatures([...sigState.signatures, newEntry]);
    const formatVersion = this.resolveFormatVersion(docHash, stored, sigState.formatVersion);
    const sigFileBase64 = await this.buildDetachedSigFileBase64({
      docHash: stored.hash,
      meta,
      formatVersion,
      documentVersion: MODERN_DOC_VERSION,
      signatures: merged,
    });

    await this.appendSignatureRecord({
      intercoop_doc_hash: docHash,
      format_version: formatVersion,
      document_version: MODERN_DOC_VERSION,
      sig_file_base64: sigFileBase64,
      signatures: merged,
    });
  }

  /**
   * Собирает готовый `IChainDocument2` со всеми накопленными подписями для
   * фиксации в смарт-контракте `intercoop::reconcile` (требует подписи обеих сторон).
   */
  async buildChainDocumentForContract(
    rawDocHash: string,
    requiredSigners?: string[],
  ): Promise<BuiltSignedChainDocument> {
    const docHash = this.normalizeDocHash(rawDocHash);
    const stored = await this.findStoredDocument(docHash);
    if (!stored) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_REQUIRED,
        `Document ${docHash} not found in local storage`,
        { httpStatus: 404, retryable: false, params: { doc_hash: docHash } },
      );
    }

    const meta = this.asRecord(stored.meta);
    const sigState = await this.loadMergedSignatureState(docHash, stored);
    if (sigState.signatures.length === 0) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Document ${docHash} has no signatures`,
        { retryable: false },
      );
    }
    if (requiredSigners && requiredSigners.length > 0) {
      await this.assertExpectedSignersPresent(docHash, meta, sigState.signatures, requiredSigners);
    }

    const version = sigState.documentVersion || MODERN_DOC_VERSION;
    const { meta_hash, hash } = await Classes.Document.calculateDocumentHashes(
      meta,
      stored.hash,
      '',
      version,
    );

    const normalizedSignatures = sigState.signatures.map((sig, index) => ({
      id: index + 1,
      signer: sig.signer,
      public_key: sig.public_key,
      signature: sig.signature,
      signed_at: sig.signed_at,
      signed_hash: sig.signed_hash.toLowerCase(),
      meta: sig.meta ?? JSON.stringify({}),
    }));

    return {
      version,
      hash: hash.toLowerCase(),
      doc_hash: docHash,
      meta_hash: meta_hash.toLowerCase(),
      meta: JSON.stringify(meta),
      signatures: normalizedSignatures,
    };
  }

  private normalizeDocHash(rawHash: string): string {
    const clean = String(rawHash ?? '').trim().toLowerCase();
    if (!HEX64_RE.test(clean)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH,
        `Invalid document SHA-256 hash: "${rawHash}"`,
        { retryable: false },
      );
    }
    return clean;
  }

  private async findStoredDocument(docHashLower: string): Promise<StoredDocument | null> {
    const upper = await this.pgStorage.findDocument({ hash: docHashLower.toUpperCase() });
    if (upper) return upper;
    return this.pgStorage.findDocument({ hash: docHashLower });
  }

  private async resolvePeerEndpointUrl(peer: InnerDocumentPeerRef): Promise<string> {
    if (peer.endpoint_url && peer.endpoint_url.trim().length > 0) {
      return peer.endpoint_url.trim().replace(/\/+$/, '');
    }
    const edgeKey = edgeKeyOf(peer.chain_id, peer.account);
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    if (!link?.endpoint_url) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_PEER_UNREACHABLE,
        `No endpoint URL configured for peer ${peer.chain_id}:${peer.account}`,
        { retryable: false, params: { edge_key: edgeKey } },
      );
    }
    return link.endpoint_url.replace(/\/+$/, '');
  }

  private parseAndValidateSigFile(
    sigFileBase64: string | undefined,
    expectedDocHashLower: string,
  ): SigFile | null {
    if (!sigFileBase64) return null;
    const rawBuf = Buffer.from(sigFileBase64, 'base64');
    if (rawBuf.length === 0) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Empty sig_file_base64 payload',
        { retryable: false },
      );
    }

    // Бинарный ASN.1 DER CMS/PKCS#7 (SEQUENCE = 0x30) допустим в Фабрике подписей v2.
    if (rawBuf[0] === 0x30 && rawBuf.length >= 2) {
      return null;
    }

    const parsed = this.parseJsonSigFileBuffer(rawBuf);
    assertNoPersonalData(parsed, 'DocumentBundle.sig_file');
    return this.assertValidSigFileShape(parsed as Partial<SigFile>, expectedDocHashLower);
  }

  private parseJsonSigFileBuffer(rawBuf: Buffer): unknown {
    try {
      return JSON.parse(rawBuf.toString('utf-8'));
    } catch {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'sig_file_base64 is neither valid JSON SigFile v2.0 nor ASN.1 DER CMS/PKCS#7',
        { retryable: false },
      );
    }
  }

  private assertValidSigFileShape(sigFile: Partial<SigFile>, expectedDocHashLower: string): SigFile {
    const canonical = sigFile.canonical;
    const hasCanonicalFields =
      typeof canonical?.doc_hash === 'string' &&
      typeof canonical?.meta_hash === 'string' &&
      typeof canonical?.hash === 'string';
    if (sigFile.v !== SIG_FILE_VERSION || !hasCanonicalFields) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Malformed JSON SigFile v2.0 structure',
        { retryable: false },
      );
    }
    if (canonical.doc_hash.toLowerCase() !== expectedDocHashLower) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH,
        'SigFile canonical.doc_hash does not match bundle doc_hash',
        { retryable: false },
      );
    }
    return sigFile as SigFile;
  }

  private verifyOriginalContentHash(
    bundle: DocumentBundle,
    normalizedHash: string,
    sigFile: SigFile | null,
  ): void {
    if (bundle.format_version === IntercoopDocumentFormatVersion.V1) {
      this.assertV1PdfHashMatches(bundle.pdf_base64, normalizedHash);
      return;
    }
    this.assertV2OriginalHashMatches(bundle, normalizedHash, sigFile);
  }

  private assertV1PdfHashMatches(pdfBase64: string | undefined, normalizedHash: string): void {
    if (!pdfBase64) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH,
        'Format 1.x document bundle must contain pdf_base64',
        { retryable: false },
      );
    }
    const pdfHash = fastSha256Hex(Buffer.from(pdfBase64, 'base64'));
    if (pdfHash !== normalizedHash) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH,
        `Format 1.x PDF hash mismatch: expected ${normalizedHash}, got ${pdfHash}`,
        { retryable: false },
      );
    }
  }

  private assertV2OriginalHashMatches(
    bundle: DocumentBundle,
    normalizedHash: string,
    sigFile: SigFile | null,
  ): void {
    const htmlMatches =
      Boolean(bundle.html_base64) &&
      fastSha256Hex(Buffer.from(bundle.html_base64 as string, 'base64')) === normalizedHash;
    if (htmlMatches) return;

    const pdfAllowedAndMatches =
      sigFile?.content?.mime === 'application/pdf' &&
      Boolean(bundle.pdf_base64) &&
      fastSha256Hex(Buffer.from(bundle.pdf_base64 as string, 'base64')) === normalizedHash;
    if (pdfAllowedAndMatches) return;

    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH,
      `Format 2.x original content hash mismatch for ${normalizedHash}`,
      { retryable: false },
    );
  }

  private async verifyBundleSignatures(
    bundle: DocumentBundle,
    normalizedHash: string,
    sigFile: SigFile | null,
  ): Promise<void> {
    if (sigFile) {
      await this.verifySigFileConsistency(sigFile, normalizedHash);
    }

    for (const sig of bundle.signatures) {
      await this.verifySingleSignature(sig, bundle.meta, normalizedHash);
    }
  }

  private async verifySigFileConsistency(sigFile: SigFile, normalizedHash: string): Promise<void> {
    const version = sigFile.canonicalization === CANONICAL_MODE_JCS ? MODERN_DOC_VERSION : LEGACY_DOC_VERSION;
    const { meta_hash, hash } = await Classes.Document.calculateDocumentHashes(
      sigFile.meta,
      sigFile.canonical.doc_hash,
      '',
      version,
    );
    if (
      meta_hash.toLowerCase() !== sigFile.canonical.meta_hash.toLowerCase() ||
      hash.toLowerCase() !== sigFile.canonical.hash.toLowerCase() ||
      sigFile.canonical.doc_hash.toLowerCase() !== normalizedHash
    ) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH,
        'SigFile v2.0 canonical hash chain verification failed',
        { retryable: false },
      );
    }

    for (const entry of sigFile.signatures ?? []) {
      const expectedSignedHash = fastSha256Hex(`${sigFile.canonical.hash}${entry.signed_at}`);
      if (expectedSignedHash.toLowerCase() !== String(entry.signed_hash ?? '').toLowerCase()) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
          'SigFile signature signed_hash mismatch',
          { retryable: false },
        );
      }
      const valid = Classes.Document.validateSignature({
        id: 1,
        signer: 'sigfile',
        public_key: entry.public_key,
        signature: entry.signature,
        signed_at: entry.signed_at,
        signed_hash: entry.signed_hash,
        meta: '',
      });
      if (!valid) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
          'SigFile cryptographic signature verification failed',
          { retryable: false },
        );
      }
    }
  }

  private async verifySingleSignature(
    sig: DocumentSignatureEntry,
    meta: Record<string, unknown>,
    normalizedHash: string,
  ): Promise<void> {
    const cryptoOk = Classes.Document.validateSignature({
      id: sig.id ?? 1,
      signer: sig.signer,
      public_key: sig.public_key,
      signature: sig.signature,
      signed_at: sig.signed_at,
      signed_hash: sig.signed_hash,
      meta: sig.meta ?? '',
    });
    if (!cryptoOk) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Invalid cryptographic signature for signer "${sig.signer}"`,
        { retryable: false, params: { signer: sig.signer } },
      );
    }

    const bound = await this.isSignedHashBoundToDocument(
      meta,
      normalizedHash,
      sig.signed_at,
      sig.signed_hash,
    );
    if (!bound) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Signature signed_hash does not match document ${normalizedHash} for signer "${sig.signer}"`,
        { retryable: false, params: { signer: sig.signer, doc_hash: normalizedHash } },
      );
    }
  }

  private async isSignedHashBoundToDocument(
    meta: Record<string, unknown>,
    normalizedHash: string,
    signedAt: string,
    actualSignedHash: string,
  ): Promise<boolean> {
    const target = actualSignedHash.toLowerCase();
    const hashCandidates = [normalizedHash.toUpperCase(), normalizedHash];
    const versions = [MODERN_DOC_VERSION, LEGACY_DOC_VERSION];

    for (const version of versions) {
      for (const candidateDocHash of hashCandidates) {
        const computed = await Classes.Document.calculateDocumentHashes(
          meta,
          candidateDocHash,
          signedAt,
          version,
        );
        if (computed.signed_hash.toLowerCase() === target) {
          return true;
        }
      }
    }
    return false;
  }

  private async persistVerifiedBundle(bundle: DocumentBundle): Promise<void> {
    const docHashLower = bundle.doc_hash.toLowerCase();
    const html = bundle.html_base64 ? Buffer.from(bundle.html_base64, 'base64').toString('utf-8') : '';
    const binary = bundle.pdf_base64
      ? Buffer.from(bundle.pdf_base64, 'base64')
      : Buffer.from(html, 'utf-8');
    const meta = this.ensureMetaRegistryId(bundle.meta);

    // Бессрочное сохранение подлинника в PgFactoryStorage (без удаления, NFR8)
    await this.pgStorage.saveDocument({
      hash: docHashLower.toUpperCase(),
      meta_key: documentMetaKey(meta),
      full_title: typeof meta.title === 'string' ? meta.title : '',
      html,
      meta: meta as unknown as StoredDocument['meta'],
      binary: new Uint8Array(binary),
    });

    const existingState = await this.loadStoredSignatureRecords(docHashLower);
    const mergedSignatures = this.deduplicateSignatures([
      ...existingState.signatures,
      ...bundle.signatures,
    ]);

    await this.appendSignatureRecord({
      intercoop_doc_hash: docHashLower,
      format_version: bundle.format_version,
      sig_file_base64: bundle.sig_file_base64 ?? existingState.sigFileBase64,
      document_version: existingState.documentVersion,
      signatures: mergedSignatures,
    });
  }

  private async appendSignatureRecord(record: StoredSignatureRecord): Promise<void> {
    await this.pgStorage.insert(SIGNATURES_COLLECTION, {
      ...record,
      updated_at: new Date().toISOString(),
    });
  }

  private async loadStoredSignatureRecords(docHashLower: string): Promise<{
    signatures: DocumentSignatureEntry[];
    formatVersion?: IntercoopDocumentFormatVersion;
    sigFileBase64?: string;
    documentVersion: string;
  }> {
    const records = await this.pgStorage.findAll<StoredSignatureRecord & { _id?: string }>(
      SIGNATURES_COLLECTION,
      { intercoop_doc_hash: docHashLower },
    );

    const allSigs: DocumentSignatureEntry[] = [];
    let formatVersion: IntercoopDocumentFormatVersion | undefined;
    let sigFileBase64: string | undefined;
    let documentVersion: string = MODERN_DOC_VERSION;

    // findAll возвращает от новых к старым: берём свежие метаданные и собираем все подписи.
    for (const rec of records) {
      if (!formatVersion && rec.format_version) formatVersion = rec.format_version;
      if (!sigFileBase64 && rec.sig_file_base64) sigFileBase64 = rec.sig_file_base64;
      if (rec.document_version) documentVersion = rec.document_version;
      if (Array.isArray(rec.signatures)) {
        allSigs.push(...rec.signatures);
      }
    }

    return {
      signatures: this.deduplicateSignatures(allSigs),
      formatVersion,
      sigFileBase64,
      documentVersion,
    };
  }

  private async loadMergedSignatureState(
    docHashLower: string,
    stored: StoredDocument,
  ): Promise<{
    signatures: DocumentSignatureEntry[];
    formatVersion?: IntercoopDocumentFormatVersion;
    sigFileBase64?: string;
    documentVersion: string;
  }> {
    const fromFactory = await this.loadStoredSignatureRecords(docHashLower);
    const fromRegistry = await this.loadSignaturesFromSignedDocuments(docHashLower, stored.hash);

    return {
      signatures: this.deduplicateSignatures([...fromRegistry.signatures, ...fromFactory.signatures]),
      formatVersion: fromFactory.formatVersion,
      sigFileBase64: fromFactory.sigFileBase64,
      documentVersion: fromFactory.documentVersion || fromRegistry.documentVersion || MODERN_DOC_VERSION,
    };
  }

  private async loadSignaturesFromSignedDocuments(
    docHashLower: string,
    storedHash: string,
  ): Promise<{ signatures: DocumentSignatureEntry[]; documentVersion?: string }> {
    if (!this.db) return { signatures: [] };
    try {
      const row = await this.db
        .selectFrom('signed_documents')
        .select(['document_aggregate'])
        .where('coopname', '=', config.coopname)
        .where((eb) =>
          eb.or([
            sql<boolean>`upper(doc_hash) = upper(${storedHash})`,
            sql<boolean>`upper(hash) = upper(${docHashLower})`,
          ]),
        )
        .orderBy('created_at', 'desc')
        .limit(1)
        .executeTakeFirst();

      if (!row?.document_aggregate) return { signatures: [] };
      return this.extractSignaturesFromAggregate(row.document_aggregate, docHashLower);
    } catch (error: unknown) {
      this.logger.warn(
        `Unable to read signed_documents for ${docHashLower}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return { signatures: [] };
    }
  }

  private extractSignaturesFromAggregate(
    rawAggregate: unknown,
    docHashLower: string,
  ): { signatures: DocumentSignatureEntry[]; documentVersion?: string } {
    const agg =
      typeof rawAggregate === 'string'
        ? (JSON.parse(rawAggregate) as Record<string, unknown>)
        : (rawAggregate as Record<string, unknown>);
    const matched = this.collectAggregateDocs(agg).find((doc) => this.matchesDocHash(doc, docHashLower));
    if (!matched || !Array.isArray(matched.signatures)) {
      return { signatures: [] };
    }

    const signatures = (matched.signatures as Array<Record<string, unknown>>)
      .map((rawSig) => this.toSignatureEntry(rawSig))
      .filter((entry): entry is DocumentSignatureEntry => entry !== null);

    return {
      signatures,
      documentVersion: typeof matched.version === 'string' ? matched.version : undefined,
    };
  }

  private collectAggregateDocs(agg: Record<string, unknown>): Array<Record<string, unknown>> {
    const nodes: unknown[] = [agg.statement, agg.decision, ...(Array.isArray(agg.acts) ? agg.acts : [])];
    const docs: Array<Record<string, unknown>> = [];
    for (const node of nodes) {
      const doc = (node as { documentAggregate?: { document?: unknown } } | null)?.documentAggregate?.document;
      if (doc && typeof doc === 'object') docs.push(doc as Record<string, unknown>);
    }
    return docs;
  }

  private matchesDocHash(doc: Record<string, unknown>, docHashLower: string): boolean {
    return (
      String(doc.doc_hash ?? '').toLowerCase() === docHashLower ||
      String(doc.hash ?? '').toLowerCase() === docHashLower
    );
  }

  private toSignatureEntry(rawSig: Record<string, unknown>): DocumentSignatureEntry | null {
    const requiredPresent =
      Boolean(rawSig.signer) &&
      Boolean(rawSig.public_key) &&
      Boolean(rawSig.signature) &&
      Boolean(rawSig.signed_at) &&
      Boolean(rawSig.signed_hash);
    if (!requiredPresent) return null;

    return {
      ...(typeof rawSig.id === 'number' ? { id: rawSig.id } : {}),
      signer: String(rawSig.signer),
      public_key: String(rawSig.public_key),
      signature: String(rawSig.signature),
      signed_at: String(rawSig.signed_at),
      signed_hash: String(rawSig.signed_hash).toLowerCase(),
      ...(rawSig.meta !== undefined
        ? { meta: typeof rawSig.meta === 'string' ? rawSig.meta : JSON.stringify(rawSig.meta) }
        : {}),
    };
  }

  private resolveFormatVersion(
    docHashLower: string,
    stored: StoredDocument,
    recordedVersion?: IntercoopDocumentFormatVersion,
  ): IntercoopDocumentFormatVersion {
    if (recordedVersion) return recordedVersion;
    if (stored.html && fastSha256Hex(Buffer.from(stored.html, 'utf-8')) === docHashLower) {
      return IntercoopDocumentFormatVersion.V2;
    }
    if (stored.binary && fastSha256Hex(Buffer.from(stored.binary)) === docHashLower) {
      return IntercoopDocumentFormatVersion.V1;
    }
    return IntercoopDocumentFormatVersion.V2;
  }

  private extractPdfBase64(
    stored: StoredDocument,
    formatVersion: IntercoopDocumentFormatVersion,
  ): string | undefined {
    if (!stored.binary || stored.binary.length === 0) return undefined;
    const buf = Buffer.from(stored.binary);
    if (formatVersion === IntercoopDocumentFormatVersion.V1) {
      return buf.toString('base64');
    }
    // В формате 2.x отдаём pdf_base64 только если binary отличается от UTF-8 HTML (визуальная копия PDF).
    if (stored.html && buf.equals(Buffer.from(stored.html, 'utf-8'))) {
      return undefined;
    }
    return buf.toString('base64');
  }

  private async buildDetachedSigFileBase64(params: {
    docHash: string;
    meta: Record<string, unknown>;
    formatVersion: IntercoopDocumentFormatVersion;
    documentVersion: string;
    signatures: DocumentSignatureEntry[];
  }): Promise<string> {
    const version = params.documentVersion || MODERN_DOC_VERSION;
    const { meta_hash, hash } = await Classes.Document.calculateDocumentHashes(
      params.meta,
      params.docHash,
      '',
      version,
    );

    const isV1 = params.formatVersion === IntercoopDocumentFormatVersion.V1;
    const sigFile: SigFile = {
      v: SIG_FILE_VERSION,
      canonicalization: Cooperative.Document.canonicalizationForVersion(version),
      algorithm: { name: 'ECDSA-secp256k1', oid: Cooperative.Document.SIG_ALGORITHM_OID_SECP256K1 },
      hash: { name: 'SHA-256', oid: Cooperative.Document.SIG_HASH_OID_SHA256 },
      content: {
        filename: isV1 ? `${params.docHash.toLowerCase()}.pdf` : `${params.docHash.toLowerCase()}.html`,
        mime: isV1 ? 'application/pdf' : 'text/html',
      },
      canonical: {
        doc_hash: params.docHash,
        meta_hash,
        hash,
      },
      meta: params.meta as unknown as IMetaDocument,
      signatures: params.signatures.map((sig) => ({
        public_key: sig.public_key,
        signature: sig.signature,
        signed_at: sig.signed_at,
        signed_hash: sig.signed_hash,
        signer_certificate: null,
        issuer_signature: null,
      })),
    };

    return Buffer.from(canonicalJcs(sigFile), 'utf-8').toString('base64');
  }

  private async assertExpectedSignersPresent(
    docHashLower: string,
    meta: Record<string, unknown>,
    signatures: DocumentSignatureEntry[],
    expectedSigners?: string[],
  ): Promise<void> {
    if (!expectedSigners || expectedSigners.length === 0) return;

    for (const required of expectedSigners) {
      const normalized = required.trim().toLowerCase();
      const matching = signatures.filter((sig) => sig.signer.toLowerCase() === normalized);
      if (matching.length === 0) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
          `Required signer "${normalized}" has not signed document ${docHashLower}`,
          { retryable: false, params: { signer: normalized, doc_hash: docHashLower } },
        );
      }
      for (const sig of matching) {
        await this.verifySingleSignature(sig, meta, docHashLower);
      }
    }
  }

  private async resolveCountersignWif(permission?: string): Promise<string> {
    const requested = permission?.trim().toLowerCase();
    const order: Array<wifPermissions> =
      requested === wifPermissions.Intercoop
        ? [wifPermissions.Intercoop, wifPermissions.Active]
        : [wifPermissions.Active, wifPermissions.Intercoop];

    for (const perm of order) {
      const wif = await this.vault.getWif(config.coopname, perm);
      if (wif) return wif;
    }

    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
      `Cooperative signing key is not configured in vault for ${config.coopname}`,
      { retryable: false },
    );
  }

  private deduplicateSignatures(entries: DocumentSignatureEntry[]): DocumentSignatureEntry[] {
    const seen = new Set<string>();
    const unique: DocumentSignatureEntry[] = [];
    for (const entry of entries) {
      const key = `${entry.signer.toLowerCase()}:${entry.signature}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push({
        ...entry,
        signed_hash: entry.signed_hash.toLowerCase(),
      });
    }
    return unique.sort((a, b) => (a.id ?? Number.MAX_SAFE_INTEGER) - (b.id ?? Number.MAX_SAFE_INTEGER));
  }

  private nextSignatureId(signatures: DocumentSignatureEntry[]): number {
    let maxId = 0;
    for (const sig of signatures) {
      if (typeof sig.id === 'number' && sig.id > maxId) {
        maxId = sig.id;
      }
    }
    return maxId + 1;
  }

  private ensureMetaRegistryId(meta: Record<string, unknown>): Record<string, unknown> {
    if (typeof meta.registry_id === 'number' && Number.isFinite(meta.registry_id)) {
      return meta;
    }
    return { ...meta, registry_id: 0 };
  }

  private asRecord(value: unknown): Record<string, unknown> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    return {};
  }
}
