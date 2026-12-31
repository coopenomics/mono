import { Injectable } from '@nestjs/common';
import type {
  FederationCommitInput,
  FederationCommitResult,
  FederationReleaseInput,
  FederationReleaseResult,
  FederationReserveInput,
  FederationSendCommandInput,
  FederationSendCommandResult,
  HoldTicket,
  IFederationRoutePort,
} from '@coopenomics/intercoop';
import { TwoPhaseReserveService } from '../services/two-phase-reserve.service';

/**
 * Адаптер исходящего порта `FEDERATION_ROUTE_PORT` (`federation.route`,
 * FR20–FR25, FR38, FR41). Подключается в `InnercoopBridgeModule`.
 */
@Injectable()
export class FederationRoutePortAdapter implements IFederationRoutePort {
  constructor(private readonly reserveService: TwoPhaseReserveService) {}

  async reserve(input: FederationReserveInput): Promise<HoldTicket> {
    return this.reserveService.reserve(input);
  }

  async commit(input: FederationCommitInput): Promise<FederationCommitResult> {
    return this.reserveService.commit(input);
  }

  async release(input: FederationReleaseInput): Promise<FederationReleaseResult> {
    return this.reserveService.release(input);
  }

  async sendCommand(input: FederationSendCommandInput): Promise<FederationSendCommandResult> {
    return this.reserveService.sendCommand(input);
  }
}
