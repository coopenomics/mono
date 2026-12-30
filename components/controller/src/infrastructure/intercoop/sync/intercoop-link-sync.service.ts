import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AbstractEntitySyncService } from '@coopenomics/extension-kit/sync';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import type { IIntercoopLinkBlockchainData } from '~/domain/intercoop/interfaces/intercoop-link.interface';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import { ForkRegistryService } from '~/shared/sync/fork';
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
    linkRepository: IntercoopLinkRepository,
    linkDeltaMapper: IntercoopLinkDeltaMapper,
    logger: WinstonLoggerService,
    private readonly eventEmitter: EventEmitter2,
    private readonly forkRegistry: ForkRegistryService,
  ) {
    super(linkRepository, linkDeltaMapper, logger);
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
