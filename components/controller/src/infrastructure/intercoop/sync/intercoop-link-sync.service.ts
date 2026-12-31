import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AbstractEntitySyncService, type ISyncResult } from '@coopenomics/extension-kit/sync';
import { IntercoopLinkStatus } from '@coopenomics/intercoop';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import {
  INTERCOOP_LINK_CHANGED_EVENT,
  type IntercoopLinkChangedEvent,
} from '~/domain/intercoop/events/intercoop.events';
import type { IIntercoopLinkBlockchainData } from '~/domain/intercoop/interfaces/intercoop-link.interface';
import {
  INTERCOOP_LINK_REPOSITORY,
  IntercoopLinkAbsentResult,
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

  /** `intercoop::closelink` / `declink` стирает строку цепи: дельта удаления пустая, ищем по `scope` + `link_id`. */
  async processDelta(delta: IDelta): Promise<ISyncResult | null> {
    if (delta.present !== false) {
      return this.handlePresentDelta(delta);
    }
    return this.handleAbsentDelta(delta);
  }

  private async handlePresentDelta(delta: IDelta): Promise<ISyncResult | null> {
    const rawEdgeKey = (delta.value as Record<string, unknown> | undefined)?.edge_key;
    const initialEdgeKey = typeof rawEdgeKey === 'string' ? rawEdgeKey.toLowerCase() : undefined;
    const previous = initialEdgeKey ? await this.safeFindByEdgeKey(initialEdgeKey) : null;

    const result = await super.processDelta(delta);
    const coopname = String(delta.scope ?? '');
    if (result && (result.created || result.updated) && coopname) {
      const edgeKey = (result.blockchainId ? String(result.blockchainId) : initialEdgeKey)?.toLowerCase();
      const current = edgeKey ? await this.safeFindByEdgeKey(edgeKey) : null;
      this.emitLinkChanged({
        coopname,
        edge_key: edgeKey,
        previous_status: previous?.status,
        status: current?.status,
        enabled_apps: current?.enabled_apps,
        changed_at: new Date().toISOString(),
      });
    }
    return result;
  }

  private async handleAbsentDelta(delta: IDelta): Promise<ISyncResult | null> {
    const coopname = String(delta.scope ?? '');
    const linkId = String(delta.primary_key ?? '');
    const blockNum = Number(delta.block_num);
    if (!coopname || !linkId) {
      this.logger.error(
        `IntercoopLink deletion delta missing scope/key: table=${delta.table}, scope=${coopname}, link_id=${linkId}, block=${blockNum}`,
      );
      return null;
    }

    const existing = await this.safeFindByLinkId(coopname, linkId);
    const outcome = await this.linkRepository.markAbsentByLinkId(coopname, linkId, blockNum);
    if (outcome === IntercoopLinkAbsentResult.NOT_FOUND) {
      this.logger.error(
        `IntercoopLink deletion delta without matching row: table=${delta.table}, scope=${coopname}, link_id=${linkId}, block=${blockNum}`,
      );
      return null;
    }
    if (outcome === IntercoopLinkAbsentResult.STALE) {
      this.logger.debug(
        `Skipping outdated IntercoopLink deletion delta: scope=${coopname}, link_id=${linkId}, block=${blockNum}`,
      );
      return { created: false, updated: false, blockchainId: linkId, blockNum };
    }
    this.emitLinkChanged({
      coopname,
      edge_key: existing?.edge_key?.toLowerCase(),
      previous_status: existing?.status,
      status: IntercoopLinkStatus.CLOSED,
      enabled_apps: existing?.enabled_apps,
      changed_at: new Date().toISOString(),
    });
    return { created: false, updated: true, blockchainId: linkId, blockNum };
  }

  private async safeFindByEdgeKey(edgeKey: string): Promise<IntercoopLinkDomainEntity | null> {
    if (typeof this.linkRepository.findByEdgeKey !== 'function') return null;
    return this.linkRepository.findByEdgeKey(edgeKey);
  }

  private async safeFindByLinkId(
    coopname: string,
    linkId: string,
  ): Promise<IntercoopLinkDomainEntity | null> {
    if (typeof this.linkRepository.findAllByCoopname !== 'function') return null;
    const links = await this.linkRepository.findAllByCoopname(coopname);
    return links.find((item) => item.link_id === linkId) ?? null;
  }

  private emitLinkChanged(payload: IntercoopLinkChangedEvent): void {
    if (typeof this.eventEmitter?.emit === 'function') {
      this.eventEmitter.emit(INTERCOOP_LINK_CHANGED_EVENT, payload);
    }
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
