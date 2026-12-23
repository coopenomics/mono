import type { IDocumentPackageAggregate } from 'src/entities/Document/model/types';
import { formatAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { formatDateToHumanDateTime, formatDocumentCreatedAt } from 'src/shared/lib/utils/dates';
import { t } from 'src/shared/i18n';

const FACTORY_FILE_TAIL_RE = /\s*-\s*[^-]*-\s*\d{2}\.\d{2}\.\d{4}(?:\s+\d{2}:\d{2})?\.pdf$/i;

/** Убирает служебный хвост имени файла фабрики (` - ... - DD.MM.YYYY HH:mm.pdf`). */
export function cleanDocumentTitle(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(FACTORY_FILE_TAIL_RE, '').replace(/\.pdf$/i, '').trim();
}

/** Распарсенный объект метаданных ведущего документа пакета. */
export function getPrimaryDocumentMeta(
  row: IDocumentPackageAggregate | null | undefined,
): Record<string, any> | undefined {
  if (!row) return undefined;
  return (
    (row.statement?.documentAggregate?.document?.meta as Record<string, any> | undefined) ||
    (row.statement?.documentAggregate?.rawDocument?.meta as Record<string, any> | undefined) ||
    (row.decision?.documentAggregate?.document?.meta as Record<string, any> | undefined) ||
    (row.decision?.documentAggregate?.rawDocument?.meta as Record<string, any> | undefined) ||
    (row.acts?.[0]?.documentAggregate?.document?.meta as Record<string, any> | undefined) ||
    (row.links?.[0]?.document?.meta as Record<string, any> | undefined) ||
    undefined
  );
}

/** Хеш подписанного документа — ключ записи реестра для перехода на страницу документа. */
export function getDocumentPackageHash(row: IDocumentPackageAggregate): string {
  return (
    row.registry_hash ||
    row.statement?.documentAggregate?.document?.hash ||
    row.decision?.documentAggregate?.document?.hash ||
    ''
  );
}

function parsePositiveId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Номер протокола решения совета (`decision_id`):
 * - в пакетном виде — из решения `row.decision`;
 * - в плоском виде («Документы») — из самого документа, если его роль `decision`.
 */
export function getProtocolDecisionId(
  row: IDocumentPackageAggregate | null | undefined,
): number | null {
  if (!row) return null;

  const decisionMeta = (row.decision?.documentAggregate?.document?.meta ??
    row.decision?.documentAggregate?.rawDocument?.meta) as Record<string, any> | undefined;
  const fromDecision = parsePositiveId(decisionMeta?.decision_id);
  if (fromDecision !== null) return fromDecision;

  if (row.role === 'decision') {
    const selfMeta = getPrimaryDocumentMeta(row);
    const fromSelf = parsePositiveId(selfMeta?.decision_id);
    if (fromSelf !== null) return fromSelf;
  }

  return null;
}

function resolveBaseDocumentTitle(
  row: IDocumentPackageAggregate,
  meta: Record<string, any> | undefined,
): string {
  const candidates = [
    row.title,
    meta?.title,
    row.statement?.documentAggregate?.rawDocument?.full_title,
    row.decision?.documentAggregate?.rawDocument?.full_title,
    row.acts?.[0]?.documentAggregate?.rawDocument?.full_title,
  ];
  for (const candidate of candidates) {
    const cleaned = cleanDocumentTitle(candidate);
    if (cleaned) return cleaned;
  }
  return t('cooperative.documentCardsList.untitledDocument');
}

function resolveDocumentSubjectSuffix(meta: Record<string, any> | undefined): string {
  const componentName = typeof meta?.component_name === 'string' ? meta.component_name.trim() : '';
  if (componentName) return componentName;
  const projectName = typeof meta?.project_name === 'string' ? meta.project_name.trim() : '';
  return projectName;
}

/** Человекочитаемое наименование документа с контекстом проекта или компонента из метаданных. */
export function getDocumentDisplayTitle(row: IDocumentPackageAggregate | null | undefined): string {
  if (!row) return t('cooperative.documentCardsList.untitledDocument');
  const meta = getPrimaryDocumentMeta(row);
  const base = resolveBaseDocumentTitle(row, meta);
  const suffix = resolveDocumentSubjectSuffix(meta);
  return suffix && !base.includes(suffix) ? `${base} · «${suffix}»` : base;
}

/** Краткий контекст документа для мета-строки (сумма и назначение из метаданных). */
export function getDocumentContextSummary(
  row: IDocumentPackageAggregate | null | undefined,
): string | undefined {
  const meta = getPrimaryDocumentMeta(row);
  if (!meta) return undefined;

  const parts: string[] = [];
  const proposal = meta.proposal as { total_amount?: unknown; description?: unknown } | undefined;

  const rawAmount = proposal?.total_amount ?? meta.total_amount ?? meta.amount;
  if (typeof rawAmount === 'string' && rawAmount.trim()) {
    const formatted = formatAsset2Digits(rawAmount.trim());
    if (formatted) parts.push(formatted);
  }

  const rawDesc = proposal?.description;
  if (typeof rawDesc === 'string' && rawDesc.trim()) {
    parts.push(rawDesc.trim());
  }

  return parts.length ? parts.join(' · ') : undefined;
}

/** Дата подписи — время блока в цепи; запасной вариант — дата из меты документа. */
export function getDocumentSignedDate(row: IDocumentPackageAggregate): string {
  return row.signed_at
    ? formatDateToHumanDateTime(row.signed_at)
    : formatDocumentCreatedAt(getPrimaryDocumentMeta(row));
}

/** Количество связанных документов в пакете сверх основного документа и уже показанного протокола. */
export function getExtraAttachmentsCount(row: IDocumentPackageAggregate): number {
  const acts = row.acts?.length ?? 0;
  const links = row.links?.length ?? 0;
  const unnamedDecision = row.decision && getProtocolDecisionId(row) === null ? 1 : 0;
  return acts + links + unnamedDecision;
}

/** Общее количество документов внутри пакета (для подписи «Скачать пакет» vs «Скачать»). */
export function getPackageDocumentsCount(
  row: IDocumentPackageAggregate | null | undefined,
): number {
  if (!row) return 0;
  let total = 0;
  if (row.statement?.documentAggregate) total += 1;
  if (row.decision?.documentAggregate) total += 1;
  total += (row.acts ?? []).filter((a) => Boolean(a?.documentAggregate)).length;
  total += (row.links ?? []).length;
  return total;
}

/** Вид значка для строки реестра документов. */
export function getDocumentVisualKind(
  row: IDocumentPackageAggregate,
): 'protocol' | 'package' | 'document' {
  if (row.role === 'decision') return 'protocol';
  const hasRelated = Boolean(row.decision) || (row.acts?.length ?? 0) > 0 || (row.links?.length ?? 0) > 0;
  return hasRelated ? 'package' : 'document';
}
