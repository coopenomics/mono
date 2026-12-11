/**
 * Препятствия выхода преподавателя и возврат по подпискам ученика «Стола
 * образования» после выноса в приложение каталога (487-44).
 */
import { Logger } from '@nestjs/common';
import type { InnerExitBlockersProvider, InnerExitPendingReturn } from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';
import { EDUBRIDGE_EXTENSION_ROW } from './marketplace.remote';

export const EDUBRIDGE_EXIT_BLOCKERS_PORT = 'edubridge-exit-blockers';
const EXIT_TIMEOUT_MS = 5000;

export class AppPortEdubridgeExitBlockers implements InnerExitBlockersProvider {
  readonly extension_name = EDUBRIDGE_EXTENSION_ROW;
  private readonly logger = new Logger(AppPortEdubridgeExitBlockers.name);

  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async blockers(coopname: string, username: string): Promise<string[]> {
    try {
      const res = await this.catalog.callAppPort<unknown>(
        EDUBRIDGE_EXIT_BLOCKERS_PORT,
        'blockers',
        [coopname, username],
        undefined,
        EXIT_TIMEOUT_MS,
      );
      return Array.isArray(res) ? res.filter((r): r is string => typeof r === 'string') : [];
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Проверки выхода «Стола образования» не получены: ${(error as Error).message}`);
      }
      return [];
    }
  }

  async pendingReturns(coopname: string, username: string): Promise<InnerExitPendingReturn[]> {
    try {
      const res = await this.catalog.callAppPort<unknown>(
        EDUBRIDGE_EXIT_BLOCKERS_PORT,
        'pendingReturns',
        [coopname, username],
        undefined,
        EXIT_TIMEOUT_MS,
      );
      return Array.isArray(res) ? (res as InnerExitPendingReturn[]) : [];
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Возвраты при выходе «Стола образования» не получены: ${(error as Error).message}`);
      }
      return [];
    }
  }
}
