export type LocalCheckCode = 'C1' | 'C2' | 'C3' | 'C4' | 'C5';
export type CheckCode = LocalCheckCode | 'C6';
export type CheckStatus = 'pass' | 'fail' | 'warn';
export type Verdict = 'valid' | 'invalid' | 'warn';

export type LocalCheckDetailCode =
  | 'c1Pass'
  | 'c1Missing'
  | 'c1Mismatch'
  | 'c1Error'
  | 'c2Pass'
  | 'c2Missing'
  | 'c2Mismatch'
  | 'c2Error'
  | 'c3Pass'
  | 'c3Missing'
  | 'c3Mismatch'
  | 'c3Error'
  | 'c4Pass'
  | 'c4NoSignatures'
  | 'c4SignedHashMismatch'
  | 'c4InvalidSignature'
  | 'c4Error'
  | 'c5Pass'
  | 'c5NoSignatures'
  | 'c5MissingCert'
  | 'c5UnknownType'
  | 'c5MissingUsername'
  | 'c5Incomplete';

export interface LocalCheckResult {
  check: LocalCheckCode;
  status: 'pass' | 'fail';
  detailCode: LocalCheckDetailCode;
  detailParams?: Record<string, string | number>;
}

export interface CheckResult {
  check: CheckCode;
  status: CheckStatus;
  detail: string;
}

export type ParseErrorCode =
  | 'emptyFiles'
  | 'unsupportedFormat'
  | 'mixedZip'
  | 'missingSig'
  | 'missingPdf'
  | 'invalidPairCount'
  | 'corruptedZip'
  | 'corruptedManifest'
  | 'emptyManifest'
  | 'missingPackageEntry'
  | 'noPairsInZip'
  | 'invalidSigFile';

export class DocumentParseError extends Error {
  readonly code: ParseErrorCode;
  readonly params: Record<string, string | number>;

  constructor(code: ParseErrorCode, params: Record<string, string | number> = {}) {
    super(code);
    this.name = 'DocumentParseError';
    this.code = code;
    this.params = params;
  }
}

export type CanonicalizationMode = 'jcs-1.0' | 'legacy-node-stringify';

export type CertificateType = 'individual' | 'entrepreneur' | 'organization';

interface CertificateBase {
  type: CertificateType;
  username: string;
}

export interface IndividualCertificate extends CertificateBase {
  type: 'individual';
  first_name: string;
  last_name: string;
  middle_name?: string;
}

export interface EntrepreneurCertificate extends CertificateBase {
  type: 'entrepreneur';
  first_name: string;
  last_name: string;
  middle_name?: string;
  inn?: string;
}

export interface OrganizationCertificate extends CertificateBase {
  type: 'organization';
  short_name: string;
  inn?: string;
  ogrn?: string;
  represented_by?: {
    first_name: string;
    last_name: string;
    middle_name?: string;
    position?: string;
  };
}

export type UserCertificateUnion =
  | IndividualCertificate
  | EntrepreneurCertificate
  | OrganizationCertificate;

export interface SigAlgorithm {
  name: string;
  oid: string;
}

export interface SigHash {
  name: string;
  oid: string;
}

export interface SigCanonical {
  doc_hash: string;
  meta_hash: string;
  hash: string;
}

export interface SigSignature {
  public_key: string;
  signature: string;
  signed_at: string;
  signed_hash: string;
  signer_certificate: UserCertificateUnion;
  issuer_signature?: string | null;
}

export interface SigFile {
  v: string;
  canonicalization?: CanonicalizationMode;
  algorithm: SigAlgorithm;
  hash: SigHash;
  content: {
    filename: string;
    mime: string;
  };
  canonical: SigCanonical;
  meta: Record<string, unknown>;
  signatures: SigSignature[];
}

export interface ManifestEntry {
  name: string;
  document: string;
  signature: string;
  chain?: string;
}

export interface PackageManifest {
  v: string;
  generator: string;
  created_at: string;
  documents: ManifestEntry[];
}

export interface ParsedDocument {
  name: string;
  pdf: Uint8Array;
  sig: SigFile;
  legacy: boolean;
}

export interface ParseResult {
  documents: ParsedDocument[];
  isPackage: boolean;
}

export interface DocumentVerification {
  name: string;
  signers: string[];
  signedAt: string | null;
  legacy: boolean;
  checks: CheckResult[];
  verdict: Verdict;
}

/** Форматирует имя подписанта для отчёта: краткое наименование юрлица либо «Фамилия И.О.». */
export function signerShortName(cert: UserCertificateUnion): string {
  if (cert.type === 'organization') {
    return cert.short_name?.trim() || cert.username || '—';
  }
  const last = cert.last_name?.trim() ?? '';
  const initials = [cert.first_name, cert.middle_name]
    .map((part) => (part?.trim() ? `${part.trim()[0]}.` : ''))
    .join('');
  const full = `${last} ${initials}`.trim();
  return full || cert.username || '—';
}
