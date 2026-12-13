/**
 * Группы единого поиска «Благороста» (проекты, компоненты, задачи, артефакты)
 * после выноса в приложение каталога (487-45). Права проверяет само приложение.
 */
import { Logger } from '@nestjs/common';
import type { IGlobalSearchHook, InnerGlobalSearchContext, InnerGlobalSearchHit } from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { CAPITAL_EXTENSION_ROW } from './marketplace.remote';

export const CAPITAL_GLOBAL_SEARCH_PORT = 'capital-global-search';
const SEARCH_TIMEOUT_MS = 3000;

export interface CapitalSearchGroupMeta {
  key: string;
  title: string;
  icon: string;
  order: number;
}

export class AppPortCapitalGlobalSearch implements IGlobalSearchHook {
  readonly extensionName = CAPITAL_EXTENSION_ROW;
  readonly key: string;
  readonly title: string;
  readonly icon: string;
  readonly order: number;
  private readonly logger = new Logger(AppPortCapitalGlobalSearch.name);

  constructor(
    meta: CapitalSearchGroupMeta,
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
        CAPITAL_GLOBAL_SEARCH_PORT,
        'search',
        [this.key, query, context, limit],
        undefined,
        SEARCH_TIMEOUT_MS,
      );
      return Array.isArray(res) ? (res as InnerGlobalSearchHit[]) : [];
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Поиск «Благороста» (${this.key}) не ответил: ${(error as Error).message}`);
      }
      return [];
    }
  }
}
