/**
 * Хук оферты Стола заказов для потока вступления после выноса Стола заказов
 * в приложение каталога (03.12.2026, 487-46, решение владельца: хук —
 * обратным вызовом приложения).
 *
 * Пока расширение `market` живёт в монолите, оно при запуске кладёт в реестр
 * свой хук и заменяет этот. После выноса в слоте остаётся этот хук: ядро
 * зовёт приложение через посредника портов оркестратора.
 *
 * Приложения нет или оно выключено — параметры оферты не готовятся, и пайщик
 * вступает без оферты Стола заказов: подписать её он сможет позже на столе.
 * Прочие отказы передаются потоку вступления.
 */
import {
  MARKETPLACE_OFFER_APP_PORT_NAME,
  type IMarketplaceDocumentParametersHook,
} from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

export class AppPortMarketplaceOffer implements IMarketplaceDocumentParametersHook {
  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async generateMarketplaceOfferParameters(coopname: string, username: string): Promise<void> {
    try {
      await this.catalog.callAppPort<null>(MARKETPLACE_OFFER_APP_PORT_NAME, 'generateMarketplaceOfferParameters', [coopname, username]);
    } catch (error) {
      if (error instanceof AppPortNotConnectedError) return;
      throw error;
    }
  }
}
