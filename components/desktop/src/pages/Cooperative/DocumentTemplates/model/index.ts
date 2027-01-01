import { Zeus, type Mutations, type Queries } from '@coopenomics/sdk';
import type { BaseBadgeVariant } from '@coopenomics/ui-kit';
import { t as i18nT } from 'src/shared/i18n';

export type IDocumentTemplate =
  Queries.DocumentApprovals.DocumentTemplates.IOutput[typeof Queries.DocumentApprovals.DocumentTemplates.name][number];
export type IDocumentTemplateBlank =
  Queries.DocumentApprovals.DocumentTemplateBlank.IOutput[typeof Queries.DocumentApprovals.DocumentTemplateBlank.name];
export type IDocumentTemplateBlankInput = Queries.DocumentApprovals.DocumentTemplateBlank.IInput;
export type IProposeDocumentApprovalInput = Mutations.DocumentApprovals.ProposeDocumentApproval.IInput['data'];
export type IPreparedDocumentApproval = Mutations.DocumentApprovals.PrepareDocumentApproval.IOutput[typeof Mutations.DocumentApprovals.PrepareDocumentApproval.name];
export type IDocumentTemplateEdition = Zeus.ModelTypes['DocumentTemplateEdition'];

// Значения приходят из схемы GraphQL именами перечислений (`NotRequired`,
// `Outdated`), а не внутренними значениями cooptypes — сравнивать нужно с Zeus.
export const DocumentApprovalState = Zeus.DocumentApprovalState;
export const DocumentKind = Zeus.DocumentKind;
export const DocumentApprovalRequirement = Zeus.DocumentApprovalRequirement;
export const DocumentTemplateEdition = Zeus.DocumentTemplateEdition;

/** Подпись и цвет состояния документа в кооперативе. */
export const STATE_VIEW: Record<string, { label: string; variant: BaseBadgeVariant }> = {
  [DocumentApprovalState.NotRequired]: { label: i18nT('cooperative.documentTemplatesModel.stateNotRequired'), variant: 'neutral' },
  [DocumentApprovalState.NotApproved]: { label: i18nT('cooperative.documentTemplatesModel.stateNotApproved'), variant: 'warn' },
  [DocumentApprovalState.Pending]: { label: i18nT('cooperative.documentTemplatesModel.statePending'), variant: 'info' },
  [DocumentApprovalState.Approved]: { label: i18nT('cooperative.documentTemplatesModel.stateApproved'), variant: 'pos' },
  [DocumentApprovalState.Outdated]: { label: i18nT('cooperative.documentTemplatesModel.stateOutdated'), variant: 'warn' },
};

export const KIND_LABEL: Record<string, string> = {
  [DocumentKind.Agreement]: i18nT('cooperative.documentTemplatesModel.kindAgreement'),
  [DocumentKind.Provision]: i18nT('cooperative.documentTemplatesModel.kindProvision'),
  [DocumentKind.Form]: i18nT('cooperative.documentTemplatesModel.kindForm'),
  [DocumentKind.Service]: i18nT('cooperative.documentTemplatesModel.kindService'),
};

/** Человеческие названия владельцев документов; неизвестное приложение показывается своим именем. */
export const OWNER_LABEL: Record<string, string> = {
  core: i18nT('cooperative.documentTemplatesModel.ownerCore'),
  capital: i18nT('cooperative.documentTemplatesModel.ownerCapital'),
  edubridge: i18nT('cooperative.documentTemplatesModel.ownerEdubridge'),
  market: i18nT('cooperative.documentTemplatesModel.ownerMarket'),
  chairman: i18nT('cooperative.documentTemplatesModel.ownerChairman'),
};

export const ownerLabel = (extension_name: string): string => OWNER_LABEL[extension_name] ?? extension_name;

/** Документ ждёт решения совета: без утверждённой редакции или с устаревшей. */
export const needsCouncil = (t: IDocumentTemplate): boolean =>
  t.approval === DocumentApprovalRequirement.Required &&
  (t.state === DocumentApprovalState.NotApproved || t.state === DocumentApprovalState.Outdated);

/**
 * Группирует выбранные шаблоны по приложению-владельцу и пакету (`bundle`):
 * документы одного пакета направляются в совет одним решением (с общим `vars_field`
 * и шагом онбординга), а шаблоны разных пакетов не смешиваются и не теряют
 * запись реквизитов протокола и закрытие шагов подключения.
 */
export const groupTemplatesForProposal = (
  items: IDocumentTemplate[],
): Array<{ extension_name: string; bundle: string | null; templates: IDocumentTemplate[] }> => {
  const batches = new Map<
    string,
    { extension_name: string; bundle: string | null; templates: IDocumentTemplate[] }
  >();
  for (const item of items) {
    const bundle = item.bundle ?? null;
    const key = `${item.extension_name}::${bundle ?? '__other__'}`;
    const existing = batches.get(key);
    if (existing) {
      existing.templates.push(item);
    } else {
      batches.set(key, { extension_name: item.extension_name, bundle, templates: [item] });
    }
  }
  return [...batches.values()];
};

export { DOCUMENT_TEMPLATES_LIVE_TABLES } from './live';
