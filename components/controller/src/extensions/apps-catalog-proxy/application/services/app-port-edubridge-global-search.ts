/**
 * Группы единого поиска «Стола образования» (ученики и преподаватели) после
 * выноса в приложение каталога (487-44). Права проверяет само приложение.
 */
import { Logger } from '@nestjs/common';
import type { IGlobalSearchHook, InnerGlobalSearchContext, InnerGlobalSearchHit } from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { EDUBRIDGE_EXTENSION_ROW } from './marketplace.remote';

export const EDUBRIDGE_GLOBAL_SEARCH_PORT = 'edubridge-global-search';
const SEARCH_TIMEOUT_MS = 3000;

export interface EdubridgeSearchGroupMeta {
  key: string;
  title: string;
  icon: string;
  order: number;
}

export class AppPortEdubridgeGlobalSearch implements IGlobalSearchHook {
  readonly extensionName = EDUBRIDGE_EXTENSION_ROW;
  readonly key: string;
  readonly title: string;
  readonly icon: string;
  readonly order: number;
  private readonly logger = new Logger(AppPortEdubridgeGlobalSearch.name);

  constructor(
    meta: EdubridgeSearchGroupMeta,
    private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>,
  ) {
    this.key = meta.key;
    this.title = meta.title;
    this.icon = meta.icon;
    this.order = meta.order;
  }

  async search(query: string, context: InnerGlobalSearchContext, limit: number): Promise<InnerGlobalSearchHit[]> {
    try {
      const res = await this.catalog.callAppPort<unknown>(
        EDUBRIDGE_GLOBAL_SEARCH_PORT,
        'search',
        [this.key, query, context, limit],
        undefined,
        SEARCH_TIMEOUT_MS,
      );
      return Array.isArray(res) ? (res as InnerGlobalSearchHit[]) : [];
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Поиск «Стола образования» (${this.key}) не ответил: ${(error as Error).message}`);
      }
      return [];
    }
  }
}
