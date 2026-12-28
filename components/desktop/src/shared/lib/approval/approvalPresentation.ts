import { formatAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { formatDocumentDate } from 'src/shared/lib/utils/dates';
import { uiLocale, t } from 'src/shared/i18n';

/** Минимум, который нужен экрану одобрений для разбора контекста документа. */
export interface ApprovalLike {
  approval_hash?: string | null;
  username?: string | null;
  callback_contract?: string | null;
  callback_action_approve?: string | null;
  document?: unknown;
}

/** Подгруженные по хешам сведения, которых нет в метаданных документа. */
export interface ApprovalContextExtras {
  projectName?: string | null;
  componentName?: string | null;
  courseTitle?: string | null;
  teacherName?: string | null;
  ridType?: string | null;
}

export interface ApprovalContextFact {
  key: string;
  label: string;
  value: string;
  mono?: boolean;
}

export interface ApprovalContextView {
  summary: string | null;
  facts: ApprovalContextFact[];
}

/** Что нужно догрузить для записи, если метаданные документа неполные. */
export interface ApprovalLookupPlan {
  projectHash?: string;
  componentHash?: string;
  resultHash?: string;
  ridHash?: string;
  username?: string;
}

const RID_TYPE_KEYS: Record<string, string> = {
  LESSON_RECORDING: 'processDecisions.edubridgeRid.type.LESSON_RECORDING',
  METHODICAL_MATERIAL: 'processDecisions.edubridgeRid.type.METHODICAL_MATERIAL',
  COURSE_PROGRAM: 'processDecisions.edubridgeRid.type.COURSE_PROGRAM',
  ASSESSMENT_MATERIAL: 'processDecisions.edubridgeRid.type.ASSESSMENT_MATERIAL',
  OTHER: 'processDecisions.edubridgeRid.type.OTHER',
};

function asMetaObject(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** Метаданные документа одобрения: из подписанного или исходного документа. */
export function getApprovalDocumentMeta(approval: ApprovalLike | null | undefined): Record<string, unknown> {
  const doc = approval?.document as {
    rawDocument?: { meta?: unknown } | null;
    document?: { meta?: unknown } | null;
    meta?: unknown;
  } | null | undefined;
  if (!doc) return {};
  return asMetaObject(doc.rawDocument?.meta) ?? asMetaObject(doc.document?.meta) ?? asMetaObject(doc.meta) ?? {};
}

function text(meta: Record<string, unknown>, key: string): string | null {
  const value = meta[key];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function formatMoney(raw: string | null): string | null {
  if (!raw) return null;
  const value = formatAsset2Digits(raw);
  return value && value !== '0,00' ? value : null;
}

function formatPercent(raw: string | null): string | null {
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num)) return raw;
  return `${new Intl.NumberFormat(uiLocale(), { maximumFractionDigits: 2 }).format(num)}%`;
}

function formatQuantity(quantity: string | null, unit: string | null): string | null {
  if (!quantity && !unit) return null;
  return [quantity, unit].filter(Boolean).join(' ');
}

function ridTypeLabel(raw: string | null): string | null {
  if (!raw) return null;
  const key = RID_TYPE_KEYS[raw];
  return key ? t(key as never) : raw;
}

/**
 * Описание предмета одобрения из метаданных документа: краткая строка для
 * реестра и строки фактов для правой панели. Одно место для списка и панели:
 * заголовок строки и подробности не расходятся.
 */
export function describeApprovalContext(
  approval: ApprovalLike | null | undefined,
  extras?: ApprovalContextExtras | null,
): ApprovalContextView {
  const meta = getApprovalDocumentMeta(approval);
  const facts: ApprovalContextFact[] = [];
  const seen = new Set<string>();

  const add = (key: string, label: string, value: string | null, opts?: { mono?: boolean }): void => {
    if (!value || seen.has(key)) return;
    seen.add(key);
    facts.push({ key, label, value, mono: opts?.mono });
  };

  const projectName = text(meta, 'project_name') ?? extras?.projectName ?? null;
  const componentName = text(meta, 'component_name') ?? extras?.componentName ?? null;
  const propertyName = text(meta, 'property_name');
  const propertyAmount = formatMoney(text(meta, 'property_amount'));
  const propertyQuantity = formatQuantity(text(meta, 'property_quantity'), text(meta, 'property_unit'));
  const propertyDescription = text(meta, 'property_description');
  const branchName = text(meta, 'branch_name') ?? text(meta, 'braname');
  const totalAmount = formatMoney(text(meta, 'total_amount'));
  const amount = formatMoney(text(meta, 'amount'));
  const percentOfResult = formatPercent(text(meta, 'percent_of_result'));
  const contractNumber = text(meta, 'contract_number');
  const contractDate = formatDocumentDate(text(meta, 'contract_created_at')) || null;
  const poaNumber = text(meta, 'poa_number');
  const validUntil = formatDocumentDate(text(meta, 'valid_until')) || null;
  const protocolNumber = text(meta, 'protocol_number');
  const protocolDate = formatDocumentDate(text(meta, 'protocol_date')) || null;
  const courseTitle = text(meta, 'course_title') ?? extras?.courseTitle ?? null;
  const teacherName = text(meta, 'teacher_name') ?? extras?.teacherName ?? null;
  const ridType = ridTypeLabel(text(meta, 'rid_type_human') ?? text(meta, 'rid_type') ?? extras?.ridType ?? null);

  add('project', t('approvalContext.project'), projectName);
  add('component', t('approvalContext.component'), componentName);
  add('property', t('approvalContext.property'), propertyName);
  add('property-amount', t('approvalContext.propertyAmount'), propertyAmount);
  add('property-quantity', t('approvalContext.propertyQuantity'), propertyQuantity);
  add('property-description', t('approvalContext.propertyDescription'), propertyDescription);
  add('branch', t('approvalContext.branch'), branchName);
  add('amount', t('approvalContext.amount'), amount);
  add('total-amount', t('approvalContext.totalAmount'), totalAmount);
  add('percent', t('approvalContext.percentOfResult'), percentOfResult);
  add('contract-number', t('approvalContext.contractNumber'), contractNumber);
  add('contract-date', t('approvalContext.contractDate'), contractDate);
  add('poa-number', t('approvalContext.poaNumber'), poaNumber);
  add('valid-until', t('approvalContext.validUntil'), validUntil);
  add('protocol-number', t('approvalContext.protocolNumber'), protocolNumber);
  add('protocol-date', t('approvalContext.protocolDate'), protocolDate);
  add('course', t('approvalContext.course'), courseTitle);
  add('teacher', t('approvalContext.teacher'), teacherName);
  add('rid-type', t('approvalContext.ridType'), ridType);

  const summaryParts: string[] = [];
  if (projectName) {
    summaryParts.push(t('approvalContext.projectSummary', { name: projectName }));
    if (componentName) summaryParts.push(t('approvalContext.componentSummary', { name: componentName }));
  } else if (componentName) {
    summaryParts.push(t('approvalContext.componentSummary', { name: componentName }));
  }
  if (propertyName) summaryParts.push(t('approvalContext.propertySummary', { name: propertyName }));
  if (branchName && !propertyName) summaryParts.push(t('approvalContext.branchSummary', { name: branchName }));
  if (courseTitle) {
    summaryParts.push(t('approvalContext.courseSummary', { name: courseTitle }));
    if (teacherName) summaryParts.push(t('approvalContext.teacherSummary', { name: teacherName }));
  }
  if (!summaryParts.length && contractNumber) {
    summaryParts.push(
      contractDate
        ? t('approvalContext.contractSummaryWithDate', { number: contractNumber, date: contractDate })
        : t('approvalContext.contractSummary', { number: contractNumber }),
    );
  }
  if (!summaryParts.length && poaNumber) {
    summaryParts.push(t('approvalContext.poaSummary', { number: poaNumber }));
  }
  if (!summaryParts.length && branchName) {
    summaryParts.push(t('approvalContext.branchSummary', { name: branchName }));
  }
  if (!summaryParts.length && ridType) {
    summaryParts.push(ridType);
  }
  if (!summaryParts.length && (totalAmount || amount)) {
    summaryParts.push(t('approvalContext.amountSummary', { amount: totalAmount || amount }));
  }

  return {
    summary: summaryParts.length ? summaryParts.join(t('approvalContext.listSeparator')) : null,
    facts,
  };
}

/** Какие сведения можно догрузить вне документа — по хешам из его метаданных. */
export function getApprovalLookupPlan(approval: ApprovalLike | null | undefined): ApprovalLookupPlan | null {
  if (!approval) return null;
  const meta = getApprovalDocumentMeta(approval);
  const plan: ApprovalLookupPlan = {};
  const projectName = text(meta, 'project_name');
  const componentName = text(meta, 'component_name');
  const projectHash = text(meta, 'project_hash');
  const componentHash = text(meta, 'component_hash');

  if (!projectName && projectHash) plan.projectHash = projectHash.toLowerCase();
  if (!componentName && componentHash) plan.componentHash = componentHash.toLowerCase();
  if (!projectName && !componentName) {
    const resultHash = text(meta, 'result_hash');
    if (resultHash) plan.resultHash = resultHash.toLowerCase();
  }

  if (approval.callback_contract === 'edubridge' && approval.callback_action_approve === 'apprvridact') {
    const ridHash = text(meta, 'rid_hash');
    if (ridHash) plan.ridHash = ridHash;
  }

  const username = approval.username || null;
  if (username) plan.username = username;

  return Object.keys(plan).length > 1 || plan.projectHash || plan.componentHash || plan.resultHash || plan.ridHash
    ? plan
    : null;
}

export function needsApprovalEnrichment(plan: ApprovalLookupPlan | null): boolean {
  if (!plan) return false;
  return Boolean(plan.projectHash || plan.componentHash || plan.resultHash || plan.ridHash);
}

/** Заголовок правой панели — действие запроса; сумма и прочий контекст остаются фактами. */
export function getApprovalDrawerTitle(
  approval: ApprovalLike | null | undefined,
  actionTitle: string,
  defaultTitle: string,
): string {
  return approval ? actionTitle : defaultTitle;
}
