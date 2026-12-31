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
import { IntercoopError, IntercoopErrorCode } from '@coopenomics/intercoop';
import { IntercoopExceptionFilter } from '../filters/intercoop-exception.filter';
import {
  IntercoopAuthGuard,
  type AuthenticatedIntercoopPeer,
  type IntercoopAuthenticatedRequest,
} from '../guards/intercoop-auth.guard';
import {
  IntercoopGovernanceAction,
  IntercoopLinkService,
  type LinkStatusResponse,
} from '../services/intercoop-link.service';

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

  private requirePeer(req: IntercoopAuthenticatedRequest): AuthenticatedIntercoopPeer {
    if (!req.intercoopPeer) {
      throw new IntercoopError(
        IntercoopErrorCode.INTERCOOP_INVALID_SIGNATURE,
        'Missing authenticated intercoop peer context',
        { retryable: false },
      );
    }
    return req.intercoopPeer;
  }

  @Post('propose')
  @HttpCode(HttpStatus.OK)
  async propose(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handlePropose(this.requirePeer(req), body);
  }

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  async accept(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleAccept(this.requirePeer(req), body);
  }

  @Post('app-enable')
  @HttpCode(HttpStatus.OK)
  async appEnable(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleAppEnable(this.requirePeer(req), body);
  }

  @Post('pause')
  @HttpCode(HttpStatus.OK)
  async pause(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleGovernanceAction(this.requirePeer(req), IntercoopGovernanceAction.PAUSE, body);
  }

  @Post('resume')
  @HttpCode(HttpStatus.OK)
  async resume(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleGovernanceAction(this.requirePeer(req), IntercoopGovernanceAction.RESUME, body);
  }

  @Post('suspend')
  @HttpCode(HttpStatus.OK)
  async suspend(
    @Req() req: IntercoopAuthenticatedRequest,
    @Body() body: unknown,
  ): Promise<LinkStatusResponse> {
    return this.linkService.handleGovernanceAction(this.requirePeer(req), IntercoopGovernanceAction.SUSPEND, body);
  }
}
