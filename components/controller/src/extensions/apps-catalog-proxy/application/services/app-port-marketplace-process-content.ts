/**
 * Содержание процессов «Стола заказов» в отчётах ядра после выноса в
 * приложение каталога (05.12.2026, 487-46).
 *
 * Описание поставки, возврата, списания, претензии, паевого взноса в участок и
 * материальной помощи участка собирает приложение: сущности процессов живут в
 * его базе. Ядро спрашивает его обратным вызовом. Приложение не подключено,
 * не ответило или сущности нет — реестр показывает общую сводку процесса.
 */
import { Logger } from '@nestjs/common';
import type { ProcessContentDTO, ProcessContentProvider } from '@coopenomics/extension-kit';
import { Ledger2 } from 'cooptypes';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

/**
 * Имя порта приложения — то же, что `MARKETPLACE_PROCESS_CONTENT_APP_PORT_NAME`
 * пакета innercoop (совпадение держит тест). Строкой: ядро стенда читает
 * собранный innercoop, и до его пересборки константы там нет.
 */
export const MARKETPLACE_PROCESS_CONTENT_PORT = 'marketplace-process-content';

/** Предел ожидания ответа: отчёт не ждёт приложение дольше. */
const CONTENT_TIMEOUT_MS = 5000;

/** Процессы, описание которых даёт «Стол заказов», — как в его поставщике содержания. */
export const MARKETPLACE_CONTENT_PROCESS_TYPES: string[] = Ledger2.LEDGER2_PROCESS_REGISTRY.filter(
  (p) =>
    (p.contract === 'marketplace' && ['SUPPLY', 'RETURN', 'WRITEOFF', 'CLAIM', 'INVEST'].includes(p.name)) ||
    (p.contract === 'branch' && p.name === 'AID'), // enum-literal: имена контракта и процесса из реестра ledger2 (cooptypes), строки цепи
).map((p) => p.type);

export class AppPortMarketplaceProcessContent implements ProcessContentProvider {
  private readonly logger = new Logger(AppPortMarketplaceProcessContent.name);

  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async content(processHash: string, coopname: string, processType: string): Promise<ProcessContentDTO | null> {
    try {
      const content = await this.catalog.callAppPort<ProcessContentDTO | null>(
        MARKETPLACE_PROCESS_CONTENT_PORT,
        'content',
        [processHash, coopname, processType],
        undefined,
        CONTENT_TIMEOUT_MS,
      );
      return content && typeof content === 'object' && Array.isArray(content.facts) ? content : null;
    } catch (error) {
      if (!(error instanceof AppPortNotConnectedError)) {
        this.logger.warn(`Содержание процесса ${processType} не получено от «Стола заказов»: ${(error as Error).message}`);
      }
      return null;
    }
  }
}
