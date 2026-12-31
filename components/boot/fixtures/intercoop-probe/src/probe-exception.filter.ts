import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { CorePortError } from '@coopenomics/extension-sdk';
import { IntercoopError } from '@coopenomics/intercoop';

interface HttpResponseLike {
  status(code: number): { json(body: unknown): void };
}

/**
 * Пробрасывает типизированные отказы портов ядра (`CorePortError` / `IntercoopError`)
 * в HTTP-ответы стендового контроллера `/public/probe/*` с сохранением статуса и `code`.
 */
@Catch()
export class ProbeExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<HttpResponseLike>();

    if (exception instanceof IntercoopError) {
      res.status(exception.httpStatus).json(exception.toPayload());
      return;
    }

    if (exception instanceof CorePortError) {
      const status = exception.status >= 400 && exception.status < 600 ? exception.status : 502;
      res.status(status).json({
        code: exception.code,
        message: exception.message,
        params: exception.params,
      });
      return;
    }

    if (exception instanceof HttpException) {
      res.status(exception.getStatus()).json(exception.getResponse());
      return;
    }

    const message = exception instanceof Error ? exception.message : String(exception);
    res.status(500).json({ code: 'PROBE_INTERNAL_ERROR', message });
  }
}
