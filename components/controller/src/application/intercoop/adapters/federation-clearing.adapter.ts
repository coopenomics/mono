import { Injectable } from '@nestjs/common';
import type {
  EdgeBalanceInfo,
  FxQuote,
  GetConversionRateInput,
  GetEdgeBalanceInput,
  IFederationClearingPort,
  RecordObligationInput,
  RecordObligationResult,
} from '@coopenomics/intercoop';
import { ClearingReconciliationService } from '../services/clearing-reconciliation.service';

/**
 * Адаптер исходящего порта `FEDERATION_CLEARING_PORT` (`federation.clearing`,
 * FR26–FR29, FR38, FR41). Подключается в `InnercoopBridgeModule`.
 */
@Injectable()
export class FederationClearingPortAdapter implements IFederationClearingPort {
  constructor(private readonly clearingService: ClearingReconciliationService) {}

  async recordObligation(input: RecordObligationInput): Promise<RecordObligationResult> {
    return this.clearingService.recordObligation(input);
  }

  async getEdgeBalance(input: GetEdgeBalanceInput): Promise<EdgeBalanceInfo> {
    return this.clearingService.getEdgeBalance(input);
  }

  async getConversionRate(input: GetConversionRateInput): Promise<FxQuote> {
    return this.clearingService.getConversionRate(input);
  }
}
