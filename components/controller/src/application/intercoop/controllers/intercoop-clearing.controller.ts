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
import { IntercoopExceptionFilter } from '../filters/intercoop-exception.filter';
import {
  IntercoopAuthGuard,
  requireAuthenticatedIntercoopPeer,
  type IntercoopAuthenticatedRequest,
} from '../guards/intercoop-auth.guard';
import {
  ClearingReconciliationService,
  type ClearingConfirmResponse,
  type ClearingReconcileResponse,
} from '../services/clearing-reconciliation.service';

/**
 * Контроллер межузлового клиринга и сверки книги обязательств
 * (`POST /intercoop/clearing/{confirm,reconcile}`, FR28, FR31, NFR7).
 *
 * Все маршруты защищены криптографической аутентификацией `IntercoopAuthGuard`
 * и возвращают строго типизированные ответы OpenAPI v1 из `@coopenomics/intercoop`.
 */
@Controller('intercoop/clearing')
@UseFilters(IntercoopExceptionFilter)
@UseGuards(IntercoopAuthGuard)
export class IntercoopClearingController {
  constructor(private readonly clearingService: ClearingReconciliationService) {}

  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  async confirm(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<ClearingConfirmResponse> {
    const peer = requireAuthenticatedIntercoopPeer(req);
    return this.clearingService.handleClearingConfirm(peer, body);
  }

  @Post('reconcile')
  @HttpCode(HttpStatus.OK)
  async reconcile(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<ClearingReconcileResponse> {
    const peer = requireAuthenticatedIntercoopPeer(req);
    return this.clearingService.handleClearingReconcile(peer, body);
  }
}
