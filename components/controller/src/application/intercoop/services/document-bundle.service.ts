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
import {
  fastSha256Hex,
  signDocumentDigestWithKey,
} from '~/infrastructure/intercoop/crypto/intercoop-signature.util';
import { IntercoopHttpClient } from '~/infrastructure/intercoop/http/intercoop-http.client';

const HEX64_RE = /^[0-9a-f]{64}$/;
const SIGNATURES_COLLECTION = 'signatures' as const;
const SIG_FILE_VERSION = '2.0' as const;
const CANONICAL_MODE_JCS = 'jcs-1.0' as const;
const CANONICAL_MODE_LEGACY = 'legacy-node-stringify' as const;
const LEGACY_DOC_VERSION = '1.0.0' as const;
const CMS_SIGNED_DATA_OID_HEX = '2a864886f70d010702';
const MODERN_DOC_VERSION = Classes.CURRENT_DOCUMENT_VERSION;

type SigFile = Cooperative.Document.SigFile;

interface StoredSignatureRecord {
  [key: string]: unknown;
  intercoop_doc_hash: string;
  format_version?: IntercoopDocumentFormatVersion;
  sig_file_base64?: string;
  document_version?: string;
  signing_doc_hash?: string;
  signatures?: DocumentSignatureEntry[];
  bundle_meta?: Record<string, unknown>;
  bundle_meta_json?: string;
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
      bundle_meta_json: Classes.serializeDocumentMeta(input.meta, MODERN_DOC_VERSION),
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

    const sigState = await this.loadMergedSignatureState(docHash, stored);
    const meta = sigState.bundleMeta ?? this.asRecord(stored.meta);
    assertNoPersonalData(meta, `GET /intercoop/documents/${docHash} meta`);

    const formatVersion = this.resolveFormatVersion(docHash, stored, sigState.formatVersion);
    const htmlBase64 = this.encodeHtmlBase64(stored.html);
    const pdfBase64 = this.extractPdfBase64(stored, formatVersion);
    const sigFileBase64 = await this.resolveBundleSigFileBase64(
      stored,
      meta,
      formatVersion,
      sigState,
    );

    const bundle: DocumentBundle = {
      format_version: formatVersion,
      doc_hash: docHash,
      meta,
      ...this.optionalField('html_base64', htmlBase64),
      ...this.optionalField('sig_file_base64', sigFileBase64),
      ...this.optionalField('pdf_base64', pdfBase64),
      signatures: sigState.signatures,
    };

    assertNoPersonalData(bundle, `GET /intercoop/documents/${docHash}`);
    const parsed = documentBundleSchema.safeParse(bundle);
    if (!parsed.success) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
        `Stored document bundle ${docHash} failed schema validation: ${parsed.error.issues[0]?.message ?? 'schema mismatch'}`,
        { retryable: false },
      );
    }
    return parsed.data;
  }

  private encodeHtmlBase64(html: string | undefined): string | undefined {
    if (!html) return undefined;
    return Buffer.from(html, 'utf-8').toString('base64');
  }

  private optionalField<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
    return value ? ({ [key]: value } as Partial<Record<K, string>>) : {};
  }

  private async resolveBundleSigFileBase64(
    stored: StoredDocument,
    meta: Record<string, unknown>,
    formatVersion: IntercoopDocumentFormatVersion,
    sigState: {
      sigFileBase64?: string;
      documentVersion: string;
      signingDocHash: string;
      signatures: DocumentSignatureEntry[];
    },
  ): Promise<string | undefined> {
    if (sigState.signatures.length === 0) return sigState.sigFileBase64;
    if (this.sigFileCoversSignatures(sigState.sigFileBase64, sigState.signatures)) {
      return sigState.sigFileBase64;
    }
    if (this.isDerCmsSigFile(sigState.sigFileBase64)) return sigState.sigFileBase64;
    return this.buildDetachedSigFileBase64({
      docHash: sigState.signingDocHash || stored.hash,
      meta,
      formatVersion,
      documentVersion: sigState.documentVersion,
      signatures: sigState.signatures,
    });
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
    const verifiedSignatures = await this.verifyBundleSignatures(bundle, normalizedHash, sigFile);
    if (verifiedSignatures === 0) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Document bundle ${normalizedHash} has no verifiable signatures`,
        { retryable: false, params: { doc_hash: normalizedHash } },
      );
    }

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
    const sigState = await this.loadMergedSignatureState(docHash, stored);
    const meta = sigState.bundleMeta ?? this.asRecord(stored.meta);
    assertNoPersonalData(meta, `countersignAsCoop ${docHash} meta`);
    await this.assertExpectedSignersPresent(docHash, meta, sigState.signatures, options?.expected_signers);

    const wif = await this.resolveCountersignWif(options?.permission);
    const nextId = this.nextSignatureId(sigState.signatures);
    const documentVersion = sigState.documentVersion || MODERN_DOC_VERSION;
    const signingDocHash = sigState.signingDocHash || stored.hash;
    const newEntry = await this.createCountersignEntry(
      docHash,
      signingDocHash,
      meta,
      wif,
      nextId,
      documentVersion,
      options,
    );
    await this.persistCountersignEntry(
      docHash,
      stored,
      signingDocHash,
      meta,
      sigState,
      newEntry,
      documentVersion,
    );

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
    signingDocHash: string,
    meta: Record<string, unknown>,
    wif: string,
    nextSignatureId: number,
    documentVersion: string,
    options?: InnerCountersignOptions,
  ): Promise<DocumentSignatureEntry> {
    // Подпись считается по версии документа и фактическому регистру doc_hash
    // предшествующих подписей, чтобы все подписи указывали на один и тот же hash в цепи.
    const signedAt = new Date().toISOString().split('.')[0];
    const { signed_hash } = await Classes.Document.calculateDocumentHashes(
      meta,
      signingDocHash,
      signedAt,
      documentVersion,
    );
    const signed = signDocumentDigestWithKey(signed_hash, wif);

    const signatureMeta = Classes.serializeDocumentMeta(
      options?.meta
        ? { law: '63-FZ-art12-p5', ...options.meta }
        : { law: '63-FZ-art12-p5', role: 'cooperative_countersign' },
      MODERN_DOC_VERSION,
    );

    const createdSig: DocumentSignatureEntry = {
      id: nextSignatureId,
      signer: config.coopname,
      public_key: signed.public_key,
      signature: signed.signature,
      signed_at: signedAt,
      signed_hash: signed_hash.toLowerCase(),
      meta: signatureMeta,
    };
    if (!Classes.Document.validateSignature({
      id: nextSignatureId,
      signer: createdSig.signer,
      public_key: createdSig.public_key,
      signature: createdSig.signature,
      signed_at: createdSig.signed_at,
      signed_hash: createdSig.signed_hash,
      meta: signatureMeta,
    })) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Cooperative countersign verification failed for document ${docHash}`,
        { retryable: false },
      );
    }
    return createdSig;
  }

  private async persistCountersignEntry(
    docHash: string,
    stored: StoredDocument,
    signingDocHash: string,
    meta: Record<string, unknown>,
    sigState: {
      signatures: DocumentSignatureEntry[];
      formatVersion?: IntercoopDocumentFormatVersion;
    },
    newEntry: DocumentSignatureEntry,
    documentVersion: string,
  ): Promise<void> {
    const merged = this.deduplicateSignatures([...sigState.signatures, newEntry]);
    const formatVersion = this.resolveFormatVersion(docHash, stored, sigState.formatVersion);
    const sigFileBase64 = await this.buildDetachedSigFileBase64({
      docHash: signingDocHash,
      meta,
      formatVersion,
      documentVersion,
      signatures: merged,
    });

    await this.appendSignatureRecord({
      intercoop_doc_hash: docHash,
      format_version: formatVersion,
      document_version: documentVersion,
      signing_doc_hash: signingDocHash,
      sig_file_base64: sigFileBase64,
      signatures: merged,
      bundle_meta_json: Classes.serializeDocumentMeta(meta, documentVersion),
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
    const stored = await this.requireStoredDocument(docHash);
    const sigState = await this.loadMergedSignatureState(docHash, stored);
    const meta = sigState.bundleMeta ?? this.asRecord(stored.meta);
    assertNoPersonalData(meta, `buildChainDocumentForContract ${docHash} meta`);
    await this.assertChainDocumentSignaturesReady(docHash, meta, sigState.signatures, requiredSigners);

    const version = sigState.documentVersion || MODERN_DOC_VERSION;
    const { meta_hash, hash } = await Classes.Document.calculateDocumentHashes(
      meta,
      sigState.signingDocHash || stored.hash,
      '',
      version,
    );
    const normalizedHash = hash.toLowerCase();
    const normalizedSignatures = this.normalizeChainSignatures(docHash, normalizedHash, sigState.signatures);

    return {
      version,
      hash: normalizedHash,
      doc_hash: docHash,
      meta_hash: meta_hash.toLowerCase(),
      meta: Classes.serializeDocumentMeta(meta, version),
      signatures: normalizedSignatures,
    };
  }

  private async assertChainDocumentSignaturesReady(
    docHash: string,
    meta: Record<string, unknown>,
    signatures: DocumentSignatureEntry[],
    requiredSigners?: string[],
  ): Promise<void> {
    if (signatures.length === 0) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        `Document ${docHash} has no signatures`,
        { retryable: false },
      );
    }
    if (requiredSigners && requiredSigners.length > 0) {
      await this.assertExpectedSignersPresent(docHash, meta, signatures, requiredSigners);
    }
  }

  private normalizeChainSignatures(
    docHash: string,
    normalizedHash: string,
    signatures: DocumentSignatureEntry[],
  ): BuiltSignedChainDocument['signatures'] {
    return signatures.map((sig, index) => {
      if (fastSha256Hex(`${normalizedHash}${sig.signed_at}`) !== sig.signed_hash.toLowerCase()) {
        throw new IntercoopError(
          IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
          `Signature for signer "${sig.signer}" does not match canonical document hash ${normalizedHash}`,
          { retryable: false, params: { signer: sig.signer, doc_hash: docHash } },
        );
      }
      return {
        id: index + 1,
        signer: sig.signer,
        public_key: sig.public_key,
        signature: sig.signature,
        signed_at: sig.signed_at,
        signed_hash: sig.signed_hash.toLowerCase(),
        meta: sig.meta ?? JSON.stringify({}),
      };
    });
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
    // Проверяем, что это действительно ContentInfo с SignedData, а не любой мусор с 0x30.
    if (rawBuf[0] === 0x30) {
      this.assertValidDerCmsSignature(rawBuf);
      return null;
    }

    const parsed = this.parseJsonSigFileBuffer(rawBuf);
    assertNoPersonalData(parsed, 'DocumentBundle.sig_file');
    return this.assertValidSigFileShape(parsed as Partial<SigFile>, expectedDocHashLower);
  }

  private assertValidDerCmsSignature(rawBuf: Buffer): void {
    const top = this.readDerTlv(rawBuf, 0);
    const firstChild = top ? this.readDerTlv(rawBuf, top.contentStart) : null;
    const valid =
      top !== null &&
      firstChild !== null &&
      top.tag === 0x30 &&
      top.end === rawBuf.length &&
      firstChild.tag === 0x06 &&
      firstChild.end <= top.end &&
      rawBuf.subarray(firstChild.contentStart, firstChild.end).toString('hex') === CMS_SIGNED_DATA_OID_HEX;
    if (!valid) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'sig_file_base64 is not a valid DER CMS/PKCS#7 SignedData ContentInfo',
        { retryable: false },
      );
    }
  }

  private readDerTlv(
    buf: Buffer,
    offset: number,
  ): { tag: number; contentStart: number; end: number } | null {
    if (offset + 2 > buf.length) return null;
    const tag = buf[offset];
    const lengthByte = buf[offset + 1];
    let length = lengthByte;
    let contentStart = offset + 2;
    if ((lengthByte & 0x80) !== 0) {
      const lengthBytes = lengthByte & 0x7f;
      if (lengthBytes === 0 || lengthBytes > 4 || offset + 2 + lengthBytes > buf.length) {
        return null;
      }
      length = 0;
      for (let index = 0; index < lengthBytes; index += 1) {
        length = length * 256 + buf[offset + 2 + index];
      }
      contentStart = offset + 2 + lengthBytes;
    }
    if (!Number.isSafeInteger(length) || length < 0 || contentStart + length > buf.length) {
      return null;
    }
    return { tag, contentStart, end: contentStart + length };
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
    if (!canonical || !this.hasValidSigFileHeader(sigFile)) {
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

  private hasValidSigFileHeader(sigFile: Partial<SigFile>): boolean {
    if (sigFile.v !== SIG_FILE_VERSION) return false;
    const canonical = sigFile.canonical;
    if (!canonical) return false;
    if (typeof canonical.doc_hash !== 'string') return false;
    if (typeof canonical.meta_hash !== 'string') return false;
    if (typeof canonical.hash !== 'string') return false;
    if (sigFile.canonicalization !== CANONICAL_MODE_JCS && sigFile.canonicalization !== CANONICAL_MODE_LEGACY) {
      return false;
    }
    if (!sigFile.meta || typeof sigFile.meta !== 'object') return false;
    return Array.isArray(sigFile.signatures);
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
  ): Promise<number> {
    let verifiedCount = 0;
    if (sigFile) {
      verifiedCount += await this.verifySigFileConsistency(sigFile, bundle.meta, normalizedHash);
    }

    for (const sig of bundle.signatures) {
      await this.verifySingleSignature(sig, bundle.meta, normalizedHash);
      verifiedCount += 1;
    }
    return verifiedCount;
  }

  private async verifySigFileConsistency(
    sigFile: SigFile,
    bundleMeta: Record<string, unknown>,
    normalizedHash: string,
  ): Promise<number> {
    const version =
      sigFile.canonicalization === CANONICAL_MODE_JCS ? MODERN_DOC_VERSION : LEGACY_DOC_VERSION;
    await this.assertSigFileCanonicalChain(sigFile, bundleMeta, normalizedHash, version);
    const signatures = sigFile.signatures ?? [];
    for (const entry of signatures) {
      this.verifySigFileEntry(entry, sigFile.canonical.hash);
    }
    return signatures.length;
  }

  private async assertSigFileCanonicalChain(
    sigFile: SigFile,
    bundleMeta: Record<string, unknown>,
    normalizedHash: string,
    version: string,
  ): Promise<void> {
    const sigHashes = await Classes.Document.calculateDocumentHashes(
      sigFile.meta,
      sigFile.canonical.doc_hash,
      '',
      version,
    );
    const bundleHashes = await Classes.Document.calculateDocumentHashes(
      bundleMeta,
      sigFile.canonical.doc_hash,
      '',
      version,
    );
    const expectedMetaHash = sigFile.canonical.meta_hash.toLowerCase();
    const expectedHash = sigFile.canonical.hash.toLowerCase();
    const chainMatches =
      sigHashes.meta_hash.toLowerCase() === expectedMetaHash &&
      sigHashes.hash.toLowerCase() === expectedHash &&
      bundleHashes.meta_hash.toLowerCase() === expectedMetaHash &&
      bundleHashes.hash.toLowerCase() === expectedHash &&
      sigFile.canonical.doc_hash.toLowerCase() === normalizedHash;
    if (!chainMatches) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_DOCUMENT_HASH_MISMATCH,
        'SigFile v2.0 canonical hash chain verification failed',
        { retryable: false },
      );
    }
  }

  private verifySigFileEntry(
    entry: SigFile['signatures'][number],
    canonicalHash: string,
  ): void {
    if (!this.hasSigFileEntryFields(entry)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Malformed SigFile signature entry',
        { retryable: false },
      );
    }
    const expectedSignedHash = fastSha256Hex(`${canonicalHash.toLowerCase()}${entry.signed_at}`);
    if (expectedSignedHash.toLowerCase() !== entry.signed_hash.toLowerCase()) {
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

  private hasSigFileEntryFields(entry: Partial<SigFile['signatures'][number]> | undefined): boolean {
    if (!entry) return false;
    const fields = [entry.public_key, entry.signature, entry.signed_at, entry.signed_hash];
    return fields.every((value) => typeof value === 'string' && value.length > 0);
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
    const storageMeta = this.ensureMetaRegistryId(bundle.meta);

    // Бессрочное сохранение подлинника в PgFactoryStorage (без удаления, NFR8)
    await this.pgStorage.saveDocument({
      hash: docHashLower.toUpperCase(),
      meta_key: documentMetaKey(storageMeta),
      full_title: typeof bundle.meta.title === 'string' ? bundle.meta.title : '',
      html,
      meta: storageMeta as unknown as StoredDocument['meta'],
      binary: new Uint8Array(binary),
    });

    const existingState = await this.loadStoredSignatureRecords(docHashLower);
    const mergedSignatures = this.deduplicateSignatures([
      ...existingState.signatures,
      ...bundle.signatures,
    ]);
    const signingParams = await this.resolvePersistedSigningParams(
      bundle,
      existingState,
      docHashLower,
    );
    const sigFileBase64 = await this.resolvePersistedSigFile(
      bundle,
      existingState.sigFileBase64,
      mergedSignatures,
      signingParams.documentVersion,
      signingParams.signingDocHash,
    );

    await this.appendSignatureRecord({
      intercoop_doc_hash: docHashLower,
      format_version: bundle.format_version,
      sig_file_base64: sigFileBase64,
      document_version: signingParams.documentVersion,
      signing_doc_hash: signingParams.signingDocHash,
      signatures: mergedSignatures,
      bundle_meta_json: Classes.serializeDocumentMeta(bundle.meta, signingParams.documentVersion),
    });
  }

  private async resolvePersistedSigningParams(
    bundle: DocumentBundle,
    existingState: { documentVersion?: string; signingDocHash?: string },
    docHashLower: string,
  ): Promise<{ documentVersion: string; signingDocHash: string }> {
    const detected = await this.detectDocumentSigningParams(
      bundle.meta,
      docHashLower,
      bundle.signatures,
    );
    const fromSigFile = this.detectParamsFromSigFile(bundle.sig_file_base64);
    const documentVersion =
      existingState.documentVersion ??
      detected?.version ??
      fromSigFile?.version ??
      MODERN_DOC_VERSION;
    const signingDocHash =
      existingState.signingDocHash ??
      detected?.signingDocHash ??
      fromSigFile?.signingDocHash ??
      docHashLower.toUpperCase();
    return { documentVersion, signingDocHash };
  }

  private async resolvePersistedSigFile(
    bundle: DocumentBundle,
    existingSigFile: string | undefined,
    mergedSignatures: DocumentSignatureEntry[],
    documentVersion: string,
    signingDocHash: string,
  ): Promise<string | undefined> {
    const candidate = bundle.sig_file_base64 ?? existingSigFile;
    if (mergedSignatures.length === 0) return candidate;
    if (this.sigFileCoversSignatures(candidate, mergedSignatures)) return candidate;
    if (this.isDerCmsSigFile(candidate)) return candidate;
    return this.buildDetachedSigFileBase64({
      docHash: signingDocHash,
      meta: bundle.meta,
      formatVersion: bundle.format_version,
      documentVersion,
      signatures: mergedSignatures,
    });
  }

  private isDerCmsSigFile(rawSigFileBase64: string | undefined): boolean {
    if (!rawSigFileBase64) return false;
    const buf = Buffer.from(rawSigFileBase64, 'base64');
    return buf.length >= 2 && buf[0] === 0x30;
  }

  private sigFileCoversSignatures(
    rawSigFileBase64: string | undefined,
    signatures: DocumentSignatureEntry[],
  ): boolean {
    if (!rawSigFileBase64) return false;
    if (this.isDerCmsSigFile(rawSigFileBase64)) return true;
    try {
      const parsed = JSON.parse(Buffer.from(rawSigFileBase64, 'base64').toString('utf-8')) as {
        signatures?: Array<{ signature?: unknown }>;
      };
      if (!Array.isArray(parsed.signatures)) return false;
      const present = new Set(
        parsed.signatures
          .map((item) => (typeof item?.signature === 'string' ? item.signature : ''))
          .filter((item) => item.length > 0),
      );
      return signatures.every((sig) => present.has(sig.signature));
    } catch {
      return false;
    }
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
    documentVersion?: string;
    signingDocHash?: string;
    bundleMeta?: Record<string, unknown>;
  }> {
    const records = await this.pgStorage.findAll<StoredSignatureRecord & { _id?: string }>(
      SIGNATURES_COLLECTION,
      { intercoop_doc_hash: docHashLower },
    );
    const state: {
      signatures: DocumentSignatureEntry[];
      formatVersion?: IntercoopDocumentFormatVersion;
      sigFileBase64?: string;
      documentVersion?: string;
      signingDocHash?: string;
      bundleMetaJson?: string;
      bundleMeta?: Record<string, unknown>;
    } = { signatures: [] };

    // findAll возвращает от новых к старым: берём свежие метаданные и собираем все подписи.
    for (const rec of records) {
      this.applySignatureRecord(state, rec);
    }
    return {
      signatures: this.deduplicateSignatures(state.signatures),
      formatVersion: state.formatVersion,
      sigFileBase64: state.sigFileBase64,
      documentVersion: state.documentVersion,
      signingDocHash: state.signingDocHash,
      bundleMeta: state.bundleMetaJson
        ? this.parseMetaJson(state.bundleMetaJson)
        : state.bundleMeta,
    };
  }

  private parseMetaJson(raw: string): Record<string, unknown> | undefined {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return undefined;
    }
    return undefined;
  }

  private applySignatureRecord(
    state: {
      signatures: DocumentSignatureEntry[];
      formatVersion?: IntercoopDocumentFormatVersion;
      sigFileBase64?: string;
      documentVersion?: string;
      signingDocHash?: string;
      bundleMetaJson?: string;
      bundleMeta?: Record<string, unknown>;
    },
    rec: StoredSignatureRecord,
  ): void {
    state.formatVersion ??= rec.format_version;
    state.sigFileBase64 ??= rec.sig_file_base64;
    state.documentVersion ??= rec.document_version;
    state.signingDocHash ??= rec.signing_doc_hash;
    this.applySignatureRecordMeta(state, rec);
    if (Array.isArray(rec.signatures)) {
      state.signatures.push(...rec.signatures);
    }
  }

  private applySignatureRecordMeta(
    state: { bundleMetaJson?: string; bundleMeta?: Record<string, unknown> },
    rec: StoredSignatureRecord,
  ): void {
    if (!state.bundleMetaJson && typeof rec.bundle_meta_json === 'string') {
      state.bundleMetaJson = rec.bundle_meta_json;
    }
    if (!state.bundleMeta && rec.bundle_meta && typeof rec.bundle_meta === 'object') {
      state.bundleMeta = rec.bundle_meta;
    }
  }

  private async loadMergedSignatureState(
    docHashLower: string,
    stored: StoredDocument,
  ): Promise<{
    signatures: DocumentSignatureEntry[];
    formatVersion?: IntercoopDocumentFormatVersion;
    sigFileBase64?: string;
    documentVersion: string;
    signingDocHash: string;
    bundleMeta?: Record<string, unknown>;
  }> {
    const fromFactory = await this.loadStoredSignatureRecords(docHashLower);
    const fromRegistry = await this.loadSignaturesFromSignedDocuments(docHashLower, stored.hash);
    const signatures = this.deduplicateSignatures([
      ...fromRegistry.signatures,
      ...fromFactory.signatures,
    ]);
    const meta = fromFactory.bundleMeta ?? this.asRecord(stored.meta);
    const detected = await this.detectDocumentSigningParams(meta, docHashLower, signatures);
    const documentVersion =
      fromFactory.documentVersion ??
      fromRegistry.documentVersion ??
      detected?.version ??
      MODERN_DOC_VERSION;
    const signingDocHash =
      fromFactory.signingDocHash ?? detected?.signingDocHash ?? stored.hash;

    return {
      signatures,
      formatVersion: fromFactory.formatVersion,
      sigFileBase64: fromFactory.sigFileBase64,
      documentVersion,
      signingDocHash,
      bundleMeta: fromFactory.bundleMeta,
    };
  }

  private async detectDocumentSigningParams(
    meta: Record<string, unknown>,
    docHashLower: string,
    signatures: DocumentSignatureEntry[],
  ): Promise<{ version: string; signingDocHash: string } | undefined> {
    if (signatures.length === 0) return undefined;
    const probe = signatures[0];
    for (const version of [MODERN_DOC_VERSION, LEGACY_DOC_VERSION]) {
      for (const candidateDocHash of [docHashLower.toUpperCase(), docHashLower]) {
        const computed = await Classes.Document.calculateDocumentHashes(
          meta,
          candidateDocHash,
          probe.signed_at,
          version,
        );
        if (computed.signed_hash.toLowerCase() === probe.signed_hash.toLowerCase()) {
          return { version, signingDocHash: candidateDocHash };
        }
      }
    }
    return undefined;
  }

  private detectParamsFromSigFile(
    rawSigFileBase64: string | undefined,
  ): { version?: string; signingDocHash?: string } | undefined {
    if (!rawSigFileBase64) return undefined;
    try {
      const raw = Buffer.from(rawSigFileBase64, 'base64').toString('utf-8');
      const parsed = JSON.parse(raw) as {
        canonicalization?: unknown;
        canonical?: { doc_hash?: unknown };
      };
      const version =
        parsed.canonicalization === CANONICAL_MODE_LEGACY
          ? LEGACY_DOC_VERSION
          : parsed.canonicalization === CANONICAL_MODE_JCS
            ? MODERN_DOC_VERSION
            : undefined;
      const signingDocHash =
        typeof parsed.canonical?.doc_hash === 'string' && parsed.canonical.doc_hash.length === 64
          ? parsed.canonical.doc_hash
          : undefined;
      return { version, signingDocHash };
    } catch {
      // Бинарный DER CMS/PKCS#7 — версия подписи определяется по signatures[] или остаётся текущей.
    }
    return undefined;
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
        ? {
            meta:
              typeof rawSig.meta === 'string'
                ? rawSig.meta
                : Classes.serializeDocumentMeta(rawSig.meta, MODERN_DOC_VERSION),
          }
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

    const serialized =
      version === LEGACY_DOC_VERSION ? JSON.stringify(sigFile) : canonicalJcs(sigFile);
    return Buffer.from(serialized, 'utf-8').toString('base64');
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
