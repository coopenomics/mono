import { Registry } from '@coopenomics/docs-templates';
import type { InnerDocumentDeclaration } from '@coopenomics/innercoop';

/**
 * Имя встроенного приложения ядра «Федерация» в реестре расширений и документов.
 */
export const FEDERATION_EXTENSION_NAME = 'federation' as const;

const R = Registry;

const federationDoc = (
  registry_id: number,
  kind: InnerDocumentDeclaration['kind'],
  order: number,
  extra: Partial<Pick<InnerDocumentDeclaration, 'bundle' | 'vars_field' | 'title'>> = {},
): InnerDocumentDeclaration => ({
  extension_name: FEDERATION_EXTENSION_NAME,
  registry_id,
  kind,
  approval: kind === 'service' ? 'none' : 'required',
  order,
  ...extra,
});

/**
 * Декларации шаблонов документов Федерации v4.0 (4000–4006) для реестра
 * кооператива (`DOCUMENT_DECLARATION_PORT`, задача 99D-9).
 *
 * Соглашение и рабочие бланки актов утверждаются Советом кооператива;
 * протоколы решений Совета (`iclink`, `icpause`, `icresume`, `icsuspend`)
 * объявлены служебными (`kind: 'service'`, `approval: 'none'`).
 */
export const FEDERATION_DOCUMENT_DECLARATIONS: readonly InnerDocumentDeclaration[] = [
  federationDoc(R.FederationAgreement.registry_id, 'agreement', 10, { bundle: 'federation_agreement' }),
  federationDoc(R.FederationReconciliationAct.registry_id, 'form', 20, { bundle: 'federation_forms' }),
  federationDoc(R.FederationPropertyTransferAct.registry_id, 'form', 21, { bundle: 'federation_forms' }),
  federationDoc(R.FederationLinkDecision.registry_id, 'service', 90),
  federationDoc(R.FederationPauseDecision.registry_id, 'service', 91),
  federationDoc(R.FederationResumeDecision.registry_id, 'service', 92),
  federationDoc(R.FederationSuspendDecision.registry_id, 'service', 93),
];
