import { PaymentInnercoopAdapter } from '~/infrastructure/innercoop/payment-innercoop.adapter';
import { PaymentStatusEnum } from '~/domain/gateway/enums/payment-status.enum';

/**
 * Провайдеры обновляют платёж через порт расширения. Закрытый или занятый
 * обработкой платёж нельзя вернуть в «оплачен»: иначе запоздавшее уведомление
 * провайдера затирает итог и запускает вторую проводку.
 */
describe('PaymentInnercoopAdapter.update — статус не затирает закрытый платёж', () => {
  function build(current: any) {
    const payments = {
      findById: jest.fn(async () => current),
      update: jest.fn(async (_id: string, patch: any) => ({ ...current, ...patch })),
      setPaymentStatusIf: jest.fn(async (_id: string, status: PaymentStatusEnum) => ({ ...current, status })),
    };
    const adapter = new PaymentInnercoopAdapter(payments as any, {} as any);
    return { adapter, payments };
  }

  it('завершённый платёж не возвращается в PAID, прочие поля обновляются', async () => {
    const { adapter, payments } = build({ id: 'p1', status: PaymentStatusEnum.COMPLETED });
    const result = await adapter.update('p1', { status: PaymentStatusEnum.PAID, message: 'опоздало' } as any);

    expect(payments.setPaymentStatusIf).not.toHaveBeenCalled();
    expect(payments.update).toHaveBeenCalledWith('p1', { message: 'опоздало' });
    expect(result?.status).toBe(PaymentStatusEnum.COMPLETED);
  });

  it('обычный переход PENDING → PAID идёт атомарно по текущему статусу', async () => {
    const { adapter, payments } = build({ id: 'p1', status: PaymentStatusEnum.PENDING });
    const result = await adapter.update('p1', { status: PaymentStatusEnum.PAID } as any);

    expect(payments.setPaymentStatusIf).toHaveBeenCalledWith('p1', PaymentStatusEnum.PAID, PaymentStatusEnum.PENDING);
    expect(result?.status).toBe(PaymentStatusEnum.PAID);
  });
});
