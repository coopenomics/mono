import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import { IntercoopError, IntercoopErrorCode } from '@coopenomics/intercoop';

/**
 * Фильтр исключений HTTP-маршрутов протокола Федерации v4.0 (`/intercoop/*`).
 *
 * Гарантирует ответ строго в формате `IntercoopErrorPayload` (`{ code, message, params?, retryable }`)
 * со статусом из `INTERCOOP_ERROR_HTTP_STATUS`, соответствующим OpenAPI v1.
 */
@Catch()
export class IntercoopExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    if (exception instanceof IntercoopError) {
      response.status(exception.httpStatus).json(exception.toPayload());
      return;
    }

    if (exception instanceof HttpException) {
      this.writeHttpException(exception, response);
      return;
    }

    const message = exception instanceof Error ? exception.message : String(exception);
    const wrapped = new IntercoopError(IntercoopErrorCode.INTERCOOP_ENGINE_UNAVAILABLE, message, {
      httpStatus: 500,
      retryable: true,
    });
    response.status(500).json(wrapped.toPayload());
  }

  private writeHttpException(exception: HttpException, response: Response): void {
    const status = exception.getStatus();
    const body = exception.getResponse();
    if (this.isIntercoopPayload(body)) {
      response.status(status).json(body);
      return;
    }
    const message = this.extractMessage(body, exception.message);
    const wrapped = new IntercoopError(IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD, message, {
      httpStatus: status,
      retryable: status === 429 || status >= 500,
    });
    response.status(status).json(wrapped.toPayload());
  }

  private isIntercoopPayload(body: unknown): boolean {
    return typeof body === 'object' && body !== null && 'code' in body && 'retryable' in body;
  }

  private extractMessage(body: unknown, fallback: string): string {
    if (typeof body === 'string') return body;
    const nested = (body as { message?: unknown } | null)?.message;
    return typeof nested === 'string' ? nested : fallback;
  }
}
