import { DocumentApprovalResolver } from '~/application/document-approval/resolvers/document-approval.resolver';
import { DocumentTemplateEdition } from '~/application/document-approval/dto/document-template-blank.dto';
import { DocumentApprovalRequirement, DocumentApprovalState, DocumentKind } from '~/domain/document-approval/enums/document-approval.enums';
import type { DocumentTemplateView } from '~/domain/document-approval/interfaces/document-template-view.interface';
import { Registry } from '@coopenomics/docs-templates';

const R = Registry;

jest.mock('~/config/config', () => ({ __esModule: true, default: { coopname: 'voskhod' } }));

const template = (over: Partial<DocumentTemplateView> = {}): DocumentTemplateView => ({
  registry_id: R.PrivacyPolicy.registry_id,
  extension_name: 'core',
  kind: DocumentKind.Agreement,
  approval: DocumentApprovalRequirement.Required,
  bundle: 'privacy_agreement',
  vars_field: 'privacy_agreement',
  title: 'Политика',
  order: 30,
  current_version: 4,
  approved_version: 3,
  approved_decision_id: 12,
  approved_at: '2026-09-01T00:00:00',
  effective_version: 3,
  state: DocumentApprovalState.Outdated,
  pending_hash: null,
  ...over,
});

function build() {
  const stateService = { getTemplates: jest.fn(async () => [template()]) } as any;
  const proposalService = {
    renderBlankHtml: jest.fn(async () => ({ registry_id: R.PrivacyPolicy.registry_id, title: 'Политика', html: '<p>бланк</p>', text_hash: 'a'.repeat(64) })),
    propose: jest.fn(async () => [template({ state: DocumentApprovalState.Pending, pending_hash: 'h' })]),
  } as any;
  const seedService = {
    plan: jest.fn(async () => []),
    apply: jest.fn(async () => ({ planned: 0, applied: 0, failed: [] })),
  } as any;
  return {
    resolver: new DocumentApprovalResolver(stateService, proposalService, seedService),
    stateService,
    proposalService,
    seedService,
  };
}

describe('DocumentApprovalResolver', () => {
  it('обслуживает только свой кооператив во всех операциях и не читает цепь для чужого имени', async () => {
    const { resolver, stateService, proposalService, seedService } = build();
    const alienCalls = [
      () => resolver.documentTemplates('alienco'),
      () => resolver.documentTemplatesAttention('alienco'),
      () => resolver.documentTemplateBlank('alienco', R.PrivacyPolicy.registry_id, DocumentTemplateEdition.Current, null),
      () => resolver.proposeDocumentApproval({ coopname: 'alienco', registry_ids: [R.PrivacyPolicy.registry_id] } as any, { username: 'ant' } as any),
      () => resolver.documentApprovalsSeedPlan('alienco'),
      () => resolver.applyDocumentApprovalsSeed('alienco'),
    ];

    for (const call of alienCalls) {
      await expect(call()).rejects.toMatchObject({ code: 'DOCUMENT_APPROVAL_COOPERATIVE_NOT_SERVED' });
    }
    expect(stateService.getTemplates).not.toHaveBeenCalled();
    expect(proposalService.renderBlankHtml).not.toHaveBeenCalled();
    expect(proposalService.propose).not.toHaveBeenCalled();
    expect(seedService.plan).not.toHaveBeenCalled();
    expect(seedService.apply).not.toHaveBeenCalled();
  });

  it('свой кооператив пропускает к чтению состояния, бланку, вынесению и переносу', async () => {
    const { resolver, stateService, proposalService, seedService } = build();

    expect(await resolver.documentTemplates('voskhod')).toHaveLength(1);
    expect(await resolver.documentTemplatesAttention('voskhod')).toBe(1);
    expect(await resolver.documentTemplateBlank('voskhod', R.PrivacyPolicy.registry_id, DocumentTemplateEdition.Current, null)).toMatchObject({
      registry_id: R.PrivacyPolicy.registry_id,
    });
    expect(await resolver.proposeDocumentApproval({ coopname: 'voskhod', registry_ids: [R.PrivacyPolicy.registry_id] } as any, { username: 'ant' } as any)).toHaveLength(1);
    expect(await resolver.documentApprovalsSeedPlan('voskhod')).toEqual([]);
    expect(await resolver.applyDocumentApprovalsSeed('voskhod')).toEqual({ planned: 0, applied: 0, failed: [] });

    expect(stateService.getTemplates).toHaveBeenCalledWith('voskhod');
    expect(proposalService.renderBlankHtml).toHaveBeenCalledWith('voskhod', R.PrivacyPolicy.registry_id, DocumentTemplateEdition.Current, undefined);
    expect(proposalService.propose).toHaveBeenCalledWith({
      coopname: 'voskhod',
      registry_ids: [R.PrivacyPolicy.registry_id],
      title: undefined,
      username: 'ant',
    });
    expect(seedService.plan).toHaveBeenCalledWith('voskhod');
    expect(seedService.apply).toHaveBeenCalledWith('voskhod');
  });
});
