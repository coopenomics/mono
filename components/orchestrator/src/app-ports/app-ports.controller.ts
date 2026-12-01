/**
 * Входы посредника портов приложений (01.12.2026).
 *
 *  - `POST /v1/app-ports/:port/:method` — приложение. Вход по исходящему
 *    токену приложения (`APP_PORTS_TOKEN`) и имени пакета (`x-app-package`):
 *    токен выведен из секрета узла и имени, оркестратор сверяет его, не храня.
 *  - `POST /v1/internal/app-ports/:port/:method` и `GET /v1/internal/app-ports/:port`
 *    — ядро узла; служебные маршруты закрыты секретом узла (InternalSecretMiddleware).
 */
import { Body, Controller, Get, Headers, HttpCode, HttpException, Param, Post } from '@nestjs/common';
import { AppPortError, AppPortsBroker, type AppPortCaller } from './app-ports.broker';
import { outboundToken, sameToken } from './app-port-credentials';

interface CallBody {
  args?: unknown;
}

@Controller()
export class AppPortsController {
  constructor(private readonly broker: AppPortsBroker) {}

  @Post('v1/app-ports/:port/:method')
  @HttpCode(200)
  async fromApp(
    @Param('port') port: string,
    @Param('method') method: string,
    @Body() body: CallBody,
    @Headers('authorization') authorization?: string,
    @Headers('x-app-package') packageId?: string,
  ): Promise<{ result: unknown }> {
    const secret = process.env.SERVER_SECRET;
    const presented = (authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!secret || !packageId || !presented || !sameToken(presented, outboundToken(secret, packageId))) {
      throw toHttp(new AppPortError(401, 'APP_PORT_UNAUTHORIZED', 'приложение не опознано: неверный токен портов приложений'));
    }
    return this.invoke({ kind: 'app', packageId }, port, method, body);
  }

  @Post('v1/internal/app-ports/:port/:method')
  @HttpCode(200)
  fromCore(
    @Param('port') port: string,
    @Param('method') method: string,
    @Body() body: CallBody,
    // Адресный вызов: ядро называет пакет, порт которого спрашивает (настройки приложения).
    @Headers('x-app-target') target?: string,
  ): Promise<{ result: unknown }> {
    return this.invoke({ kind: 'core' }, port, method, body, target || undefined);
  }

  @Get('v1/internal/app-ports/:port')
  async status(@Param('port') port: string): Promise<{ port: string; connected: boolean }> {
    return { port, connected: await this.broker.connected(port) };
  }

  private async invoke(caller: AppPortCaller, port: string, method: string, body: CallBody, target?: string): Promise<{ result: unknown }> {
    const args = Array.isArray(body?.args) ? body.args : [];
    try {
      return { result: await this.broker.call(caller, port, method, args, target) };
    } catch (e) {
      throw toHttp(e);
    }
  }
}

/** Отказ — тем же телом, что отказ порта ядра: `{ code, message, params }`. */
function toHttp(e: unknown): HttpException {
  if (e instanceof AppPortError) return new HttpException({ code: e.code, message: e.message, params: e.params }, e.status);
  const message = e instanceof Error ? e.message : String(e);
  return new HttpException({ code: 'APP_PORT_FAILED', message, params: {} }, 500);
}
