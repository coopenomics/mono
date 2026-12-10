/**
 * Содержание процессов «Стола образования» в отчётах бухгалтера после выноса
 * в приложение каталога (487-44).
 */
import { Logger } from '@nestjs/common';
import type { ProcessContentDTO, ProcessContentProvider } from '@coopenomics/extension-kit';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

export const EDUBRIDGE_PROCESS_CONTENT_PORT = 'edubridge-process-content';
const CONTENT_TIMEOUT_MS = 5000;

/** Процессы ЦПП «Образование» с сущностью в базе приложения. */
export const EDUBRIDGE_CONTENT_PROCESS_TYPES: string[] = ['p.edu.access', 'p.edu.rid', 'p.edu.teach']; // i18n-ignore

export class AppPortEdubridgeProcessContent implements ProcessContentProvider {
  private readonly logger = new Logger(AppPortEdubridgeProcessContent.name);

  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async content(processHash: string, coopname: string, processType: string): Promise<ProcessContentDTO | null> {
    try {
      const content = await this.catalog.callAppPort<ProcessContentDTO | null>(
        EDUBRIDGE_PROCESS_CONTENT_PORT,
        'content',
        [processHash, coopname, processType],
        undefined,
        CONTENT_TIMEOUT_MS,
      );
      return content && typeof content === 'object' && Array.isArray(content.facts) ? content : null;
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Содержание процесса ${processType} не получено от «Стола образования»: ${(error as Error).message}`);
      }
      return null;
    }
  }
}
