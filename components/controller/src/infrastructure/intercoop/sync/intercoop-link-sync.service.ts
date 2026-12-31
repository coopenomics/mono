import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AbstractEntitySyncService, type ISyncResult } from '@coopenomics/extension-kit/sync';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import type { IIntercoopLinkBlockchainData } from '~/domain/intercoop/interfaces/intercoop-link.interface';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import { ForkRegistryService } from '~/shared/sync/fork';
import type { IDelta } from '~/types/common';
import { IntercoopLinkDeltaMapper } from './intercoop-link-delta.mapper';

/**
 * Форкоустойчивый сервис синхронизации таблицы `intercoop::links` → `intercoop_links`.
 *
 * Регистрируется в `ForkRegistryService` для последовательного отката версий на форках;
 * сигнал в `ChainChangesService` (`useLiveReload`) публикует единый потребитель цепи
 * после обработки дельты `intercoop::links` (объявлена в `CORE_TABLES`).
 */
@Injectable()
export class IntercoopLinkSyncService
  extends AbstractEntitySyncService<IntercoopLinkDomainEntity, IIntercoopLinkBlockchainData>
  implements OnModuleInit
{
  protected readonly entityName = 'IntercoopLink';

  constructor(
    @Inject(INTERCOOP_LINK_REPOSITORY)
    private readonly linkRepository: IntercoopLinkRepository,
    linkDeltaMapper: IntercoopLinkDeltaMapper,
    logger: WinstonLoggerService,
    private readonly eventEmitter: EventEmitter2,
    private readonly forkRegistry: ForkRegistryService,
  ) {
    super(linkRepository, linkDeltaMapper, logger);
  }

  /** `intercoop::closelink` стирает строку цепи: дельта удаления пустая, ищем запись по `link_id`. */
  async processDelta(delta: IDelta): Promise<ISyncResult | null> {
    if (delta.present !== false) return super.processDelta(delta);

    const linkId = String(delta.primary_key ?? '');
    const blockNum = Number(delta.block_num);
    const marked = linkId ? await this.linkRepository.markAbsentByLinkId(linkId, blockNum) : false;
    if (!marked) {
      this.logger.error(
        `IntercoopLink deletion delta without matching row: table=${delta.table}, link_id=${linkId}, block=${blockNum}`,
      );
      return null;
    }
    return { created: false, updated: true, blockchainId: linkId, blockNum: blockNum };
  }

  async onModuleInit(): Promise<void> {
    this.forkRegistry.register(this);

    const patterns = this.getAllEventPatterns();
    for (const pattern of patterns) {
      this.eventEmitter.on(pattern, this.processDelta.bind(this));
    }

    this.logger.debug(`IntercoopLinkSyncService subscribed to ${patterns.join(', ')}`);
  }
}
