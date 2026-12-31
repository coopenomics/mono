/**
 * GraphQL-фасад billing: конвертация получает имя пайщика из сессии, а ручной
 * мутации оплаты подписок (`billingPay`) в API больше нет — платит только хаб-крон
 * через журнал платежей и счёт провайдера.
 */
import { BillingResolver } from '~/application/billing/resolvers/billing.resolver';

describe('BillingResolver', () => {
  it('billingConvert передаёт имя вошедшего пайщика в сервис', async () => {
    const service = { convert: jest.fn(async () => ({ transactionId: 'tx-1' })) };
    const resolver = new BillingResolver(service as any);
    const input = { coopname: 'voskhod', username: 'ant', amount: '1500 RUB', document: {} };

    await expect(resolver.billingConvert(input as any, { username: 'ant' } as any)).resolves.toEqual({
      transactionId: 'tx-1',
    });
    expect(service.convert).toHaveBeenCalledWith(input, 'ant');
  });

  it('billingPay в API отсутствует', () => {
    expect((BillingResolver.prototype as any).billingPay).toBeUndefined();
  });
});
