import {
  Controller,
  Get,
  Inject,
  Param,
  Req,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  IntercoopError,
  IntercoopErrorCode,
  IntercoopLinkStatus,
  type DocumentBundle,
} from '@coopenomics/intercoop';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import { IntercoopExceptionFilter } from '../filters/intercoop-exception.filter';
import {
  IntercoopAuthGuard,
  requireAuthenticatedIntercoopPeer,
  type IntercoopAuthenticatedRequest,
} from '../guards/intercoop-auth.guard';
import { DocumentBundleService } from '../services/document-bundle.service';

/**
 * Допустимые состояния ребра для content-addressed выдачи документов (FR33, NFR8, NFR17):
 * маршрут заморожен с v1 и обязан оставаться доступным в `active`, `degraded`, `paused` и `suspended`.
 */
const DOCUMENTS_ALLOWED_LINK_STATUSES: ReadonlySet<IntercoopLinkStatus> = new Set([
  IntercoopLinkStatus.ACTIVE,
  IntercoopLinkStatus.DEGRADED,
  IntercoopLinkStatus.PAUSED,
  IntercoopLinkStatus.SUSPENDED,
]);

/**
 * Замороженный с v1 контроллер content-addressed документооборота федерации
 * (`GET /intercoop/documents/:hash`, FR33, NFR8, NFR10, NFR17).
 *
 * Возвращает полный комплект `DocumentBundle` (совместимость `1.x` и `2.x` Фабрики подписей)
 * без утечки анкетных ПДн пайщиков-физлиц.
 */
@Controller('intercoop/documents')
@UseFilters(IntercoopExceptionFilter)
@UseGuards(IntercoopAuthGuard)
export class IntercoopDocumentsController {
  constructor(
    private readonly documentBundleService: DocumentBundleService,
    @Inject(INTERCOOP_LINK_REPOSITORY) private readonly linkRepo: IntercoopLinkRepository,
  ) {}

  @Get(':hash')
  async getDocumentByHash(
    @Req() req: IntercoopAuthenticatedRequest,
    @Param('hash') hash: string,
  ): Promise<DocumentBundle> {
    const peer = requireAuthenticatedIntercoopPeer(req);
    await this.assertPeerCanFetchDocuments(peer.edge_key);
    return this.documentBundleService.getDocumentBundle(hash);
  }

  private async assertPeerCanFetchDocuments(edgeKey: string): Promise<void> {
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    if (!link || link.present === false) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_LINK_NOT_FOUND,
        `Federation link ${edgeKey} not found`,
        { retryable: false },
      );
    }
    if (!DOCUMENTS_ALLOWED_LINK_STATUSES.has(link.status)) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_LINK_STATUS,
        `Document exchange is not allowed for link in status ${link.status}`,
        { retryable: false, params: { status: link.status } },
      );
    }
  }
}
