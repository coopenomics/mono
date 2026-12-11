/**
 * Параметры оферт Благороста и Генератора для вступления пайщика после выноса
 * «Благороста» в приложение каталога (487-45).
 */
import { Logger } from '@nestjs/common';
import type { IProgramDocumentParametersHook } from '@coopenomics/innercoop';
import { AppPortNotConnectedError, type AppsCatalogHttpService } from '../../infrastructure/apps-catalog-http.service';

export const CAPITAL_OFFER_APP_PORT_NAME = 'capital-offer';
const OFFER_TIMEOUT_MS = 10_000;

export class AppPortCapitalDocumentParameters implements IProgramDocumentParametersHook {
  private readonly logger = new Logger(AppPortCapitalDocumentParameters.name);

  constructor(private readonly catalog: Pick<AppsCatalogHttpService, 'callAppPort'>) {}

  async generateBlagorostOfferParameters(coopname: string, username: string): Promise<void> {
    await this.call('generateBlagorostOfferParameters', [coopname, username]);
  }

  async generateGeneratorOfferParameters(coopname: string, username: string): Promise<void> {
    await this.call('generateGeneratorOfferParameters', [coopname, username]);
  }

  async generateGenerationContractParameters(coopname: string, username: string): Promise<void> {
    await this.call('generateGenerationContractParameters', [coopname, username]);
  }

  async generateStorageAgreementParameters(coopname: string, username: string): Promise<void> {
    await this.call('generateStorageAgreementParameters', [coopname, username]);
  }

  async generateBlagorostAgreementParametersIfNotExist(coopname: string, username: string): Promise<void> {
    await this.call('generateBlagorostAgreementParametersIfNotExist', [coopname, username]);
  }

  private async call(method: string, args: unknown[]): Promise<void> {
    try {
      await this.catalog.callAppPort(CAPITAL_OFFER_APP_PORT_NAME, method, args, undefined, OFFER_TIMEOUT_MS);
    } catch (error) {
      if (error instanceof AppPortNotConnectedError) return;
      // i18n-ignore: диагностика журнала ядра
      this.logger.warn(`Параметры документа «Благороста» (${method}) не получены от приложения: ${(error as Error).message}`);
      throw error;
    }
  }
}
