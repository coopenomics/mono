import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { HoldTicket } from '@coopenomics/intercoop';
import { IntercoopExceptionFilter } from '../filters/intercoop-exception.filter';
import {
  IntercoopAuthGuard,
  requireAuthenticatedIntercoopPeer,
  type IntercoopAuthenticatedRequest,
} from '../guards/intercoop-auth.guard';
import {
  TwoPhaseReserveService,
  type RouteCommandResponse,
  type RouteCommitResponse,
} from '../services/two-phase-reserve.service';

/**
 * Контроллер маршрутизации и двухфазного каскадного резерва Федерации v4.0
 * (`POST /intercoop/route/{reserve,commit,release,compensate,command}`, FR20–FR25, NFR2, NFR13).
 *
 * Все маршруты защищены криптографической аутентификацией `IntercoopAuthGuard`,
 * строгой `.strict()` Zod-валидацией и запретом анкетных ПДн (`assertNoPersonalData`).
 */
@Controller('intercoop/route')
@UseFilters(IntercoopExceptionFilter)
@UseGuards(IntercoopAuthGuard)
export class IntercoopRouteController {
  constructor(private readonly reserveService: TwoPhaseReserveService) {}

  @Post('reserve')
  @HttpCode(HttpStatus.OK)
  async reserve(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<HoldTicket> {
    const peer = requireAuthenticatedIntercoopPeer(req);
    return this.reserveService.handleIncomingReserve(peer, body);
  }

  @Post('commit')
  @HttpCode(HttpStatus.OK)
  async commit(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<RouteCommitResponse> {
    const peer = requireAuthenticatedIntercoopPeer(req);
    return this.reserveService.handleIncomingCommit(peer, body);
  }

  @Post('release')
  @HttpCode(HttpStatus.OK)
  async release(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<RouteCommitResponse> {
    const peer = requireAuthenticatedIntercoopPeer(req);
    return this.reserveService.handleIncomingRelease(peer, body);
  }

  @Post('compensate')
  @HttpCode(HttpStatus.OK)
  async compensate(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<RouteCommitResponse> {
    const peer = requireAuthenticatedIntercoopPeer(req);
    return this.reserveService.handleIncomingCompensate(peer, body);
  }

  @Post('command')
  @HttpCode(HttpStatus.OK)
  async command(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<RouteCommandResponse> {
    const peer = requireAuthenticatedIntercoopPeer(req);
    return this.reserveService.handleIncomingCommand(peer, body);
  }
}
