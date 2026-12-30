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
import type { LinkStatusResponse } from '@coopenomics/intercoop';
import { IntercoopExceptionFilter } from '../filters/intercoop-exception.filter';
import {
  IntercoopAuthGuard,
  type IntercoopAuthenticatedRequest,
} from '../guards/intercoop-auth.guard';
import { IntercoopLinkService } from '../services/intercoop-link.service';

/**
 * Контроллер управления жизненным циклом двухуровневой федеративной связи
 * (`POST /intercoop/link/{propose,accept,app-enable,pause,resume,suspend}`, FR5–FR8, FR13).
 *
 * Все маршруты защищены криптографической аутентификацией `IntercoopAuthGuard`
 * и возвращают строго типизированные ответы `LinkStatusResponse` / `IntercoopErrorPayload`.
 */
@Controller('intercoop/link')
@UseFilters(IntercoopExceptionFilter)
@UseGuards(IntercoopAuthGuard)
export class IntercoopLinkController {
  constructor(private readonly linkService: IntercoopLinkService) {}

  @Post('propose')
  @HttpCode(HttpStatus.OK)
  async propose(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handlePropose(req.intercoopPeer!, body);
  }

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  async accept(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleAccept(req.intercoopPeer!, body);
  }

  @Post('app-enable')
  @HttpCode(HttpStatus.OK)
  async appEnable(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleAppEnable(req.intercoopPeer!, body);
  }

  @Post('pause')
  @HttpCode(HttpStatus.OK)
  async pause(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleGovernanceAction(req.intercoopPeer!, 'pause', body);
  }

  @Post('resume')
  @HttpCode(HttpStatus.OK)
  async resume(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleGovernanceAction(req.intercoopPeer!, 'resume', body);
  }

  @Post('suspend')
  @HttpCode(HttpStatus.OK)
  async suspend(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleGovernanceAction(req.intercoopPeer!, 'suspend', body);
  }
}
