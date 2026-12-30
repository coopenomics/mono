/**
 * HTTP-клиент провайдера для биллинга: запрос сводки обязан иметь срок
 * ожидания, как и остальные запросы клиента. Без него зависший провайдер
 * навсегда держит `running` у тика оплат, и следующие такты пропускаются.
 */
jest.mock('axios');
jest.mock('~/config/config', () => ({
  __esModule: true,
  default: { provider_base_url: 'http://provider:3000/', server_secret: 'secret-test' },
}));

import axios from 'axios';
import { BillingProviderClient } from '~/infrastructure/billing/billing-provider.client';

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('BillingProviderClient.getBillingSummary', () => {
  afterEach(() => jest.clearAllMocks());

  it('happy: передаёт срок ожидания и server-secret, возвращает ответ провайдера', async () => {
    const payload = {
      coopname: 'partner1',
      period_days: 30,
      total_amount: 1500,
      currency: 'RUB',
      items: [],
      payment_hash: 'a'.repeat(64),
      next_payment_due: null,
    };
    mockedAxios.get.mockResolvedValue({ data: payload });

    const result = await new BillingProviderClient().getBillingSummary('partner1', 30);

    expect(mockedAxios.get).toHaveBeenCalledWith(
      'http://provider:3000/subscriptions/billing-summary/partner1',
      expect.objectContaining({
        params: { period: 30 },
        headers: { 'server-secret': 'secret-test' },
        timeout: 10_000,
      }),
    );
    expect(result).toEqual(payload);
  });
});
