/**
 * Содержание процессов «Благороста» в отчётах бухгалтера после выноса
 * в приложение каталога (487-45).
 */
import { Logger } from '@nestjs/common';
import type { ProcessContentDTO, ProcessContentProvider } from '@coopenomics/extension-kit';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

export const CAPITAL_PROCESS_CONTENT_PORT = 'capital-process-content';
const CONTENT_TIMEOUT_MS = 5000;

/** Процессы ЦПП «Благорост» с сущностью в базе приложения. */
export const CAPITAL_CONTENT_PROCESS_TYPES: string[] = [
  'p.cap.debt',
  'p.cap.prop',
  'p.cap.rid',
  'p.cap.wthcap',
  'p.cap.invest',
  'p.cap.import',
]; // i18n-ignore

export class AppPortCapitalProcessContent implements ProcessContentProvider {
  private readonly logger = new Logger(AppPortCapitalProcessContent.name);

  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async content(processHash: string, coopname: string, processType: string): Promise<ProcessContentDTO | null> {
    try {
      const content = await this.catalog.callAppPort<ProcessContentDTO | null>(
        CAPITAL_PROCESS_CONTENT_PORT,
        'content',
        [processHash, coopname, processType],
        undefined,
        CONTENT_TIMEOUT_MS,
      );
      return content && typeof content === 'object' && Array.isArray(content.facts) ? content : null;
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        // i18n-ignore: диагностика журнала ядра
        this.logger.warn(`Содержание процесса ${processType} не получено от «Благороста»: ${(error as Error).message}`);
      }
      return null;
    }
  }
}
