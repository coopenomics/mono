import { Controller, Post, Param, Body, HttpCode, Inject } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { DomainError } from '@coopenomics/extension-kit';
import { ProviderPort, PROVIDER_PORT } from '~/domain/gateway/ports/provider.port';

@Controller('payment')
export class PaymentController {
  private readonly logger = new Logger(PaymentController.name);

  constructor(@Inject(PROVIDER_PORT) private readonly providerPort: ProviderPort) {}

  @Post('ipn/:provider')
  @HttpCode(200)
  async catchIPN(@Param('provider') providerName: string, @Body() body: Record<string, any>): Promise<void> {
    const provider = this.providerPort.getProvider(providerName);
    if (!provider || typeof provider.handleIPN !== 'function') {
      throw DomainError.notFound('GATEWAY_PROVIDER_NOT_FOUND', { provider: providerName });
    }

    // Тело уведомления не пишем в журнал: в нём реквизиты карты, код
    // авторизации и секрет платежа — журналу они не нужны.
    this.logger.log(`Получено уведомление платёжного провайдера ${providerName}`, 'catchIPN');

    await provider.handleIPN(body);
  }
}
