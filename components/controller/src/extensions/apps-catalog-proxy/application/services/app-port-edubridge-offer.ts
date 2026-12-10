/**
 * Хуки оферт ученика и преподавателя «Стола образования» в потоке вступления
 * после выноса в приложение каталога (487-44).
 *
 * Приложение не подключено — параметры не готовятся, и пайщик вступает без
 * оферты программы (сможет подписать её позже на столе).
 */
import type { IProgramOfferParametersHook } from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

export const EDUBRIDGE_OFFER_PORT = 'edubridge-offer';

export class AppPortEdubridgeOffer implements IProgramOfferParametersHook {
  constructor(
    readonly programKey: string,
    private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>,
  ) {}

  async generateOfferParameters(coopname: string, username: string): Promise<void> {
    try {
      await this.catalog.callAppPort<null>(EDUBRIDGE_OFFER_PORT, 'generateOfferParameters', [
        this.programKey,
        coopname,
        username,
      ]);
    } catch (error) {
      if (error instanceof AppPortNotConnectedError) return;
      throw error;
    }
  }
}
