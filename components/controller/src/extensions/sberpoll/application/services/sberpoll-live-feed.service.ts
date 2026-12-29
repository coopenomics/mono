import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { CHAIN_CHANGES_PORT, type IChainChangesPort } from '@coopenomics/innercoop';
import { SBERPOLL_TABLES } from '../../domain/enums/sberpoll.enums';

/**
 * Объявляет таблицы `sberpoll` в ленте изменений, чтобы экраны настройки,
 * диагностики и журнала несопоставленных поступлений обновлялись без перезагрузки.
 */
@Injectable()
export class SberpollLiveFeedService implements OnModuleInit {
  constructor(
    @Optional() @Inject(CHAIN_CHANGES_PORT) private readonly chainChanges: IChainChangesPort | null = null
  ) {}

  onModuleInit(): void {
    this.chainChanges?.declareLocalTables([
      { code: 'sberpoll', table: SBERPOLL_TABLES.CREDENTIALS },
      { code: 'sberpoll', table: SBERPOLL_TABLES.SYNC_STATE },
      { code: 'sberpoll', table: SBERPOLL_TABLES.UNMATCHED_TRANSACTIONS },
    ]);
  }
}
