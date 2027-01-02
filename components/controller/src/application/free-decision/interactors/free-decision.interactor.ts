import { type IGenerationOptions, type IProjectData, Registry } from '@coopenomics/docs-templates';
import { DocumentDomainService } from '~/domain/document/services/document-domain.service';
import { DocumentValidationService } from '~/domain/document/services/document-validation.service';
import { DocumentDomainEntity } from '~/domain/document/entity/document-domain.entity';
import { Inject, Injectable } from '@nestjs/common';
import { DomainError, serializeSignedDocumentMeta } from '@coopenomics/extension-kit';
import { t } from '~/i18n';
import type { PublishProjectFreeDecisionInputDomainInterface } from '~/domain/free-decision/interfaces/publish-project-free-decision.interface';
import config from '~/config/config';
import { SOVIET_BLOCKCHAIN_PORT, SovietBlockchainPort } from '~/domain/common/ports/soviet-blockchain.port';
import {
  PROJECT_FREE_DECISION_REPOSITORY,
  ProjectFreeDecisionRepository,
} from '~/domain/common/repositories/project-free-decision.repository';
import { ProjectFreeDecisionDomainEntity } from '~/domain/branch/entities/project-free-decision.entity';

@Injectable()
export class FreeDecisionInteractor {
  constructor(
    private readonly documentDomainService: DocumentDomainService,
    @Inject(PROJECT_FREE_DECISION_REPOSITORY) private readonly projectDecisionRepository: ProjectFreeDecisionRepository,
    @Inject(SOVIET_BLOCKCHAIN_PORT) private readonly SovietBlockchainPort: SovietBlockchainPort,
    private readonly documentValidationService: DocumentValidationService
  ) {}

  async createProjectOfFreeDecision(data: IProjectData): Promise<ProjectFreeDecisionDomainEntity> {
    await this.projectDecisionRepository.create(data);
    return new ProjectFreeDecisionDomainEntity(data);
  }

  async generateProjectOfFreeDecisionDocument(
    data: Registry.ProjectFreeDecision.Action,
    options?: IGenerationOptions
  ): Promise<DocumentDomainEntity> {
    data.registry_id = Registry.ProjectFreeDecision.registry_id;
    return await this.documentDomainService.generateDocument({ data, options });
  }

  async generateFreeDecisionDocument(
    data: Registry.FreeDecision.Action,
    options: IGenerationOptions
  ): Promise<DocumentDomainEntity> {
    data.registry_id = Registry.FreeDecision.registry_id;
    return await this.documentDomainService.generateDocument({ data, options });
  }

  async publishProjectOfFreeDecision(
    data: PublishProjectFreeDecisionInputDomainInterface,
    options?: { requireSigned?: boolean }
  ): Promise<boolean> {
    const hasSignatures = Array.isArray(data.document?.signatures) && data.document.signatures.length > 0;
    if (options?.requireSigned || hasSignatures) {
      const validation = await this.documentValidationService.validateSignedDocument('free_decision', data.document as any);
      if (!validation.is_valid) {
        if (!validation.original_found && validation.signatures_valid) {
          throw DomainError.badRequest('DOCUMENT_NOT_FOUND');
        }
        throw DomainError.badRequest('FREE_DECISION_DOCUMENT_INVALID', {
          reason: validation.error_message ?? t('document.documentValidation.checkFailed'),
        });
      }
    } else {
      const document = await this.documentDomainService.getDocumentByHash(data.document.doc_hash);
      if (!document) throw DomainError.badRequest('DOCUMENT_NOT_FOUND');
    }

    if (data.document.meta.registry_id != Registry.ProjectFreeDecision.registry_id)
      throw DomainError.badRequest('FREE_DECISION_WRONG_REGISTRY', {
        expected: Registry.ProjectFreeDecision.registry_id,
      });

    if (data.coopname != config.coopname)
      throw DomainError.badRequest('COOPERATIVE_NOT_SERVED');

    // Инициатор в документе и его подпись — тот же, от чьего имени идёт публикация:
    // иначе член совета мог бы подписать проект и выдать его за вопрос другого пайщика.
    // Ключ подписи принадлежит аккаунту инициатора — это проверяет контракт soviet::freedecision.
    if ((data.document.meta as { username?: string } | undefined)?.username !== data.username)
      throw DomainError.badRequest('FREE_DECISION_INITIATOR_MISMATCH');
    if ((options?.requireSigned || hasSignatures) && !(data.document.signatures ?? []).some((sig) => sig?.signer === data.username))
      throw DomainError.badRequest('FREE_DECISION_SIGNER_MISMATCH');

    await this.SovietBlockchainPort.publishProjectOfFreeDecision({
      coopname: data.coopname,
      username: data.username,
      meta: data.meta,
      document: { ...data.document, meta: serializeSignedDocumentMeta(data.document.meta, data.document.version) },
    });

    return true;
  }
}
