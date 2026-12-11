/**
 * Допуск пайщиков к проектам Благороста для «Стола связи» после выноса
 * «Благороста» в приложение каталога (487-45).
 */
import { Logger } from '@nestjs/common';
import type { IProjectCapitalClearancePort } from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

export const CAPITAL_PROJECT_CLEARANCE_APP_PORT = 'capital-project-clearance';
const CLEARANCE_TIMEOUT_MS = 5000;

export class AppPortCapitalProjectClearance implements IProjectCapitalClearancePort {
  private readonly logger = new Logger(AppPortCapitalProjectClearance.name);

  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async listUsernamesWithConfirmedProjectClearance(projectHash: string): Promise<string[]> {
    try {
      const result = await this.catalog.callAppPort<unknown>(
        CAPITAL_PROJECT_CLEARANCE_APP_PORT,
        'listUsernamesWithConfirmedProjectClearance',
        [projectHash],
        undefined,
        CLEARANCE_TIMEOUT_MS,
      );
      return Array.isArray(result) ? result.filter((u): u is string => typeof u === 'string') : [];
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Список допусков проекта не получен от «Благороста»: ${(error as Error).message}`);
      }
      return [];
    }
  }

  async canReadProjectCommunication(
    input: Parameters<IProjectCapitalClearancePort['canReadProjectCommunication']>[0],
  ): Promise<boolean> {
    try {
      const result = await this.catalog.callAppPort<unknown>(
        CAPITAL_PROJECT_CLEARANCE_APP_PORT,
        'canReadProjectCommunication',
        [input],
        undefined,
        CLEARANCE_TIMEOUT_MS,
      );
      return result === true;
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Проверка доступа к переписке проекта не получена от «Благороста»: ${(error as Error).message}`);
      }
      return false;
    }
  }
}
