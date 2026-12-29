import { Zeus } from '@coopenomics/sdk';
import { t } from 'src/shared/i18n';
import {
  checkCertificatePresence,
  checkCompositeHash,
  checkIntegrity,
  checkMetaHash,
  checkSignature,
  DocumentParseError,
  signerShortName,
  toUtcIso,
  webCryptoSha256,
  type CheckResult,
  type DocumentVerification,
  type LocalCheckResult,
  type ParsedDocument,
  type SigSignature,
  type Verdict,
} from 'src/shared/lib/document-verifier';
import { documentVerifierApi, type ICheckPermissionKeyOutput } from '../api';

const deps = { sha256: webCryptoSha256 };

interface C6Outcome {
  check: CheckResult;
  failed: boolean;
  degraded: boolean;
}

function shortKey(key: string): string {
  return key.length > 14 ? `${key.slice(0, 10)}…${key.slice(-4)}` : key;
}

function formatLocalCheck(result: LocalCheckResult): CheckResult {
  const params = result.detailParams ? { ...result.detailParams } : {};
  if (typeof params.key === 'string') {
    params.key = shortKey(params.key);
  }
  return {
    check: result.check,
    status: result.status,
    detail: t(`documentVerifier.details.${result.detailCode}`, params),
  };
}

export function formatParseError(error: unknown): string {
  if (error instanceof DocumentParseError) {
    return t(`documentVerifier.errors.${error.code}`, error.params);
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return t('documentVerifier.errors.unknownError');
}

function mapC6Response(res: ICheckPermissionKeyOutput, keyShort: string, username: string): C6Outcome {
  if (res.status === Zeus.PermissionKeyCheckStatus.CHECKED) {
    const detailKey = res.active ? 'documentVerifier.details.c6Active' : 'documentVerifier.details.c6Inactive';
    return {
      check: { check: 'C6', status: res.active ? 'pass' : 'fail', detail: t(detailKey, { key: keyShort, username }) },
      failed: !res.active,
      degraded: false,
    };
  }
  if (res.status === Zeus.PermissionKeyCheckStatus.NOT_INDEXED) {
    return {
      check: { check: 'C6', status: 'warn', detail: t('documentVerifier.details.c6NotIndexed', { username }) },
      failed: false,
      degraded: true,
    };
  }
  return {
    check: {
      check: 'C6',
      status: 'warn',
      detail: t('documentVerifier.details.c6BeyondIndex', { syncedTo: res.synced_to_time ?? '—' }),
    },
    failed: false,
    degraded: true,
  };
}

async function verifySignatureC6(sig: SigSignature): Promise<C6Outcome> {
  const username = sig.signer_certificate?.username ?? '';
  const keyShort = shortKey(sig.public_key);
  if (!username) {
    return {
      check: { check: 'C6', status: 'fail', detail: t('documentVerifier.details.c5MissingUsername', { key: keyShort }) },
      failed: true,
      degraded: false,
    };
  }
  try {
    const res = await documentVerifierApi.checkPermissionKey({
      username,
      public_key: sig.public_key,
      at: toUtcIso(sig.signed_at),
    });
    return mapC6Response(res, keyShort, username);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      check: {
        check: 'C6',
        status: 'warn',
        detail: t('documentVerifier.details.c6Unavailable', { username, error: message }),
      },
      failed: false,
      degraded: true,
    };
  }
}

function computeVerdict(localFail: boolean, c6Failed: boolean, c6Degraded: boolean): Verdict {
  if (localFail || c6Failed) return 'invalid';
  return c6Degraded ? 'warn' : 'valid';
}

/**
 * Оркестратор проверки документа (строго C1–C6):
 * C1–C5 выполняются локально в браузере, C6 — запросом к локальному индексу узла
 * (передаются только username, public_key и момент подписи).
 * Проверки C7 и C8 в v1.0 не выполняются и не отображаются.
 */
export async function verifyDocument(doc: ParsedDocument): Promise<DocumentVerification> {
  const localChecks = await Promise.all([
    checkIntegrity(doc.pdf, doc.sig, deps),
    checkMetaHash(doc.sig, deps),
    checkCompositeHash(doc.sig, deps),
    checkSignature(doc.sig, deps),
  ]);
  const allLocal = [...localChecks, checkCertificatePresence(doc.sig)];
  const c6Outcomes = await Promise.all(doc.sig.signatures.map(verifySignatureC6));

  const checks: CheckResult[] = [...allLocal.map(formatLocalCheck), ...c6Outcomes.map((o) => o.check)];
  const verdict = computeVerdict(
    allLocal.some((c) => c.status === 'fail'),
    c6Outcomes.some((o) => o.failed),
    c6Outcomes.some((o) => o.degraded)
  );

  const metaTitle = typeof doc.sig.meta?.title === 'string' ? doc.sig.meta.title.trim() : '';
  const signers = doc.sig.signatures
    .map((s) => (s.signer_certificate ? signerShortName(s.signer_certificate) : ''))
    .filter(Boolean);
  const firstSignedAt = doc.sig.signatures[0]?.signed_at;

  return {
    name: metaTitle || doc.name,
    signers: [...new Set(signers)],
    signedAt: firstSignedAt ? toUtcIso(firstSignedAt) : null,
    legacy: doc.legacy,
    checks,
    verdict,
  };
}
