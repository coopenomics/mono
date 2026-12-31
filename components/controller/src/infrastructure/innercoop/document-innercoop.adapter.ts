import { Inject, Injectable, Optional } from '@nestjs/common';
import type {
  IDocumentPort,
  InnerCountersignedDocument,
  InnerCountersignOptions,
  InnerDocumentAggregate,
  InnerDocumentPeerRef,
  InnerDocumentValidation,
  InnerGeneratedDocument,
  InnerGenerateDocumentRequest,
  InnerPeerDocumentBundle,
  ISignedDocument,
} from '@coopenomics/innercoop';
import { IntercoopError, IntercoopErrorCode } from '@coopenomics/intercoop';
import { DocumentInteractor } from '~/application/document/interactors/document.interactor';
import { DocumentBundleService } from '~/application/intercoop/services/document-bundle.service';
import { DocumentDomainService } from '~/domain/document/services/document-domain.service';
import { DocumentAggregationService } from '~/domain/document/services/document-aggregation.service';
import {
  DOCUMENT_VALIDATION_SERVICE,
  type DocumentValidationService,
} from '~/domain/document/services/document-validation.service';

/**
 * Реализация `IDocumentPort` для расширений.
 *
 * Сводит в один контракт четыре операции, за которыми расширения раньше ходили
 * в три разных сервиса ядра, плюс необязательные федеративные методы
 * `fetchFromPeer` и `countersignAsCoop` (FR33, FR34, FR39, NFR18).
 */
@Injectable()
export class DocumentInnercoopAdapter implements IDocumentPort {
  constructor(
    @Inject(DocumentInteractor)
    private readonly documentInteractor: DocumentInteractor,
    private readonly documentDomainService: DocumentDomainService,
    private readonly documentAggregationService: DocumentAggregationService,
    @Inject(DOCUMENT_VALIDATION_SERVICE)
    private readonly documentValidationService: DocumentValidationService,
    @Optional()
    @Inject(DocumentBundleService)
    private readonly documentBundleService: DocumentBundleService | null = null,
  ) {}

  async generate(request: InnerGenerateDocumentRequest): Promise<InnerGeneratedDocument> {
    return this.documentInteractor.generateDocument(request as any);
  }

  async getByHash(hash: string): Promise<InnerGeneratedDocument | null> {
    return this.documentInteractor.getDocumentByHash(hash);
  }

  async buildAggregate(signedDocument: ISignedDocument): Promise<InnerDocumentAggregate | null> {
    return this.documentAggregationService.buildDocumentAggregate(signedDocument);
  }

  async saveData(payload: Record<string, unknown>, registryId: number): Promise<{ hash: string }> {
    return this.documentDomainService.saveDocData(payload, registryId);
  }

  async validateSigned(id: string, signedDocument: ISignedDocument): Promise<InnerDocumentValidation> {
    return this.documentValidationService.validateSignedDocument(id, signedDocument);
  }

  async fetchFromPeer(peer: InnerDocumentPeerRef, docHash: string): Promise<InnerPeerDocumentBundle> {
    if (!this.documentBundleService) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
        'Intercoop DocumentBundleService is not connected',
        { retryable: false },
      );
    }
    return this.documentBundleService.fetchFromPeer(peer, docHash);
  }

  async countersignAsCoop(
    docHash: string,
    options?: InnerCountersignOptions,
  ): Promise<InnerCountersignedDocument> {
    if (!this.documentBundleService) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE,
        'Intercoop DocumentBundleService is not connected',
        { retryable: false },
      );
    }
    return this.documentBundleService.countersignAsCoop(docHash, options);
  }
}
