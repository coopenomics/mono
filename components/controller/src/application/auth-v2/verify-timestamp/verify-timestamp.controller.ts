import { Body, Controller, HttpCode, Post, Req, UseFilters, UseGuards, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthV2ExceptionFilter } from '../exceptions/auth-v2-exception.filter';
import { AuthRateLimit } from '../rate-limit/auth-rate-limit.decorator';
import { AuthRateLimitGuard } from '../rate-limit/auth-rate-limit.guard';
import { LOGIN_IP_RULE } from '../rate-limit/auth-rate-limit.types';
import { VerifyTimestampService } from './verify-timestamp.service';
import type { VerifyTimestampOutcome } from './verify-timestamp.service';
import { decodeCookieValue, setSessionCookie } from '../session-cookie/session-cookie';
import { DomainError } from '@coopenomics/extension-kit';

const BINDING_COOKIE_NAME = 'coop_session_binding';

interface VerifyTimestampBody {
  signature?: string;
  timestamp?: string;
  binding_token?: string;
}

/**
 * Второй этап двухэтапной аутентификации CoopID (Story 1.7). Принимает подпись
 * канонической метки времени (SDK `signTimestamp`, Story 2.4), доказывает владение
 * приватным ключом пайщика против COOPOS и завершает вход.
 *
 * `binding_token` берётся из body (контракт AC) либо, как fallback, из httpOnly
 * cookie `coop_session_binding`, которую ставит этап-мост (Story 1.6) — seam между
 * cookie-хранением и client-side декодированием claims разрешается на стыке 1.6/2.x.
 */
@Controller('coop/verify')
@UseFilters(AuthV2ExceptionFilter)
export class VerifyTimestampController {
  constructor(private readonly verifyService: VerifyTimestampService) {}

  @Post('timestamp')
  @HttpCode(200)
  @UseGuards(AuthRateLimitGuard)
  // per-IP: аккаунт зашит в подписанном binding_token, до хендлера не извлекаем.
  @AuthRateLimit({ ip: LOGIN_IP_RULE })
  async verifyTimestamp(
    @Body() body: VerifyTimestampBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<VerifyTimestampOutcome> {
    const signature = body?.signature;
    const timestamp = body?.timestamp;
    const bindingToken = body?.binding_token ?? this.readBindingCookie(req);

    if (!signature || !timestamp || !bindingToken)
      throw DomainError.badRequest('AUTH_V2_VERIFY_TIMESTAMP_FIELDS_REQUIRED');

    // AuthV2Error из сервиса пробрасывается контурному AuthV2ExceptionFilter
    // (Story 1.11) — единый маппинг код→HTTP/OAuth2.
    const outcome = await this.verifyService.verify({
      signature,
      timestamp,
      bindingToken,
      ip: req.ip ?? null,
      userAgent: req.headers['user-agent'] ?? null,
      acceptLanguage: req.headers['accept-language'] ?? null,
    });
    // Вход состоялся (не вызов второго фактора) — cookie сессии для серверного рендера.
    setSessionCookie(req, res, (outcome as { access_token?: string }).access_token);
    return outcome;
  }

  private readBindingCookie(req: Request): string | undefined {
    const fromParser = (req as Request & { cookies?: Record<string, string> }).cookies?.[BINDING_COOKIE_NAME];
    if (fromParser) return fromParser;
    const header = req.headers.cookie ?? '';
    const match = header.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${BINDING_COOKIE_NAME}=`));
    return match ? decodeCookieValue(match.slice(BINDING_COOKIE_NAME.length + 1)) || undefined : undefined;
  }
}
