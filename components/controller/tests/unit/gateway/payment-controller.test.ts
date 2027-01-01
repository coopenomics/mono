import { Logger } from '@nestjs/common';
import { PaymentController } from '~/application/gateway/controllers/payment.controller';

describe('PaymentController.catchIPN', () => {
  function build(provider: any) {
    const providerPort = { getProvider: jest.fn(() => provider) };
    return { controller: new PaymentController(providerPort as any), providerPort };
  }

  it('неизвестный провайдер — отказ 404 с кодом, а не падение на undefined', async () => {
    const { controller } = build(undefined);
    const err = await controller.catchIPN('unknown', { event: 'payment.succeeded' }).catch((e) => e);
    expect(err).toMatchObject({ code: 'GATEWAY_PROVIDER_NOT_FOUND' });
    expect(err.getStatus()).toBe(404);
  });

  it('провайдер без обработчика уведомлений (оплата по реквизитам) — тоже 404', async () => {
    const { controller } = build({ createPayment: jest.fn() });
    const err = await controller.catchIPN('qrpay', {}).catch((e) => e);
    expect(err).toMatchObject({ code: 'GATEWAY_PROVIDER_NOT_FOUND' });
    expect(err.getStatus()).toBe(404);
  });

  it('провайдер получает тело уведомления, а карта, код авторизации и секрет платежа не попадают в журнал', async () => {
    const handleIPN = jest.fn(async () => undefined);
    const { controller } = build({ handleIPN });
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const body = {
      event: 'payment.succeeded',
      object: {
        id: 'yk-1',
        metadata: { secret: 's3cret-payment-secret' },
        payment_method: { card: { first6: '411111', last4: '5555' } },
        authorization_details: { auth_code: 'AUTH-CODE-9' },
      },
    };

    await controller.catchIPN('yookassa', body);

    expect(handleIPN).toHaveBeenCalledWith(body);
    const logged = JSON.stringify(logSpy.mock.calls);
    expect(logged).not.toContain('s3cret-payment-secret');
    expect(logged).not.toContain('411111');
    expect(logged).not.toContain('AUTH-CODE-9');
  });
});
