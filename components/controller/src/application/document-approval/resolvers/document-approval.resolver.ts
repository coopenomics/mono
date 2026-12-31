import { UseGuards } from '@nestjs/common';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { CurrentUser, DomainError, GqlJwtAuthGuard, RequireRight, RightsGuard } from '@coopenomics/extension-kit';
import type { IMonoAccount } from '@coopenomics/innercoop';
import config from '~/config/config';
import { DocumentApprovalStateService } from '~/domain/document-approval/services/document-approval-state.service';
import { DocumentApprovalRequirement, DocumentApprovalState } from '~/domain/document-approval/enums/document-approval.enums';
import { DocumentApprovalProposalService } from '~/domain/document-approval/services/document-approval-proposal.service';
import { DocumentTemplateDTO } from '../dto/document-template.dto';
import { ProposeDocumentApprovalInputDTO } from '../dto/propose-document-approval.input';
import { DocumentTemplateBlankDTO, DocumentTemplateEdition } from '../dto/document-template-blank.dto';
import { DocumentApprovalSeedItemDTO, DocumentApprovalSeedResultDTO } from '../dto/document-approval-seed.dto';
import { DocumentApprovalSeedService } from '~/domain/document-approval/services/document-approval-seed.service';

/**
 * Реестр шаблонов документов кооператива для стола совета: состав документов
 * ядра и установленных приложений, утверждённые и доступные редакции,
 * состояние каждого документа.
 */
@Resolver()
export class DocumentApprovalResolver {
  constructor(
    private readonly stateService: DocumentApprovalStateService,
    private readonly proposalService: DocumentApprovalProposalService,
    private readonly seedService: DocumentApprovalSeedService
  ) {}

  @Query(() => [DocumentTemplateDTO], {
    name: 'documentTemplates',
    description: 'Реестр шаблонов документов кооператива с утверждёнными и доступными редакциями',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('DocumentTemplate', 'read')
  async documentTemplates(@Args('coopname', { type: () => String }) coopname: string): Promise<DocumentTemplateDTO[]> {
    assertServedCoopname(coopname);
    return this.stateService.getTemplates(coopname);
  }

  @Query(() => Int, {
    name: 'documentTemplatesAttention',
    description: 'Сколько документов кооператива ждут решения совета: без утверждённой редакции или с устаревшей',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('DocumentTemplate', 'read')
  async documentTemplatesAttention(@Args('coopname', { type: () => String }) coopname: string): Promise<number> {
    assertServedCoopname(coopname);
    const templates = await this.stateService.getTemplates(coopname);
    return templates.filter(
      (t) =>
        t.approval === DocumentApprovalRequirement.Required &&
        (t.state === DocumentApprovalState.Outdated || t.state === DocumentApprovalState.NotApproved)
    ).length;
  }

  @Query(() => DocumentTemplateBlankDTO, {
    name: 'documentTemplateBlank',
    description: 'Бланк документа без данных субъекта: утверждённая советом редакция или текущая редакция сети',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('DocumentTemplate', 'read')
  async documentTemplateBlank(
    @Args('coopname', { type: () => String }) coopname: string,
    @Args('registry_id', { type: () => Int }) registry_id: number,
    @Args('edition', { type: () => DocumentTemplateEdition }) edition: DocumentTemplateEdition,
    @Args('doc_data_hash', {
      type: () => String,
      nullable: true,
      description: 'Хэш приватных параметров документа, если шаблон их требует (параметры ЦПП)',
    })
    doc_data_hash?: string | null
  ): Promise<DocumentTemplateBlankDTO> {
    assertServedCoopname(coopname);
    return this.proposalService.renderBlankHtml(coopname, registry_id, edition, doc_data_hash ?? undefined);
  }

  @Mutation(() => [DocumentTemplateDTO], {
    name: 'proposeDocumentApproval',
    description:
      'Вынести редакцию документа или пакет документов на утверждение совета: проект решения с текстом редакции публикуется в повестку',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('DocumentTemplate', 'propose')
  async proposeDocumentApproval(
    @Args('data', { type: () => ProposeDocumentApprovalInputDTO }) data: ProposeDocumentApprovalInputDTO,
    @CurrentUser() currentUser: IMonoAccount
  ): Promise<DocumentTemplateDTO[]> {
    assertServedCoopname(data.coopname);
    return this.proposalService.propose({
      coopname: data.coopname,
      registry_ids: data.registry_ids,
      title: data.title,
      username: currentUser.username,
    });
  }

  @Query(() => [DocumentApprovalSeedItemDTO], {
    name: 'documentApprovalsSeedPlan',
    description:
      'Перенос утверждений из прежних настроек кооператива: какие документы получат утверждение текущей редакции и по какому протоколу (без записи в цепь)',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('DocumentTemplate', 'read')
  async documentApprovalsSeedPlan(@Args('coopname', { type: () => String }) coopname: string): Promise<DocumentApprovalSeedItemDTO[]> {
    assertServedCoopname(coopname);
    return this.seedService.plan(coopname);
  }

  @Mutation(() => DocumentApprovalSeedResultDTO, {
    name: 'applyDocumentApprovalsSeed',
    description: 'Записать в цепь утверждения из прежних настроек кооператива по плану переноса',
  })
  @UseGuards(GqlJwtAuthGuard, RightsGuard)
  @RequireRight('DocumentTemplate', 'propose')
  async applyDocumentApprovalsSeed(@Args('coopname', { type: () => String }) coopname: string): Promise<DocumentApprovalSeedResultDTO> {
    assertServedCoopname(coopname);
    return this.seedService.apply(coopname);
  }
}

/** Узел обслуживает только свой кооператив: чужое имя — отказ до чтения цепи и записи в неё. */
function assertServedCoopname(coopname: string): void {
  if (coopname !== config.coopname) {
    throw DomainError.badRequest('DOCUMENT_APPROVAL_COOPERATIVE_NOT_SERVED');
  }
}
