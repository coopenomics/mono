/**
 * Мутация `billingConvert`: конвертация идёт только за себя и в своём
 * кооперативе, а сумма должна совпадать с подписанным заявлением. Контракт
 * `billing::convert` проверяет это же в цепи; здесь — отказ до транзакции.
 */
jest.mock('~/config/config', () => ({
  __esModule: true,
  default: { coopname: 'voskhod' },
}));

import { BillingService } from '~/application/billing/services/billing.service';

const input = (over: Record<string, unknown> = {}) => ({
  coopname: 'voskhod',
  username: 'ant',
  amount: '1500.0000 RUB',
  document: {
    version: '1.0.0',
    hash: 'hash',
    doc_hash: 'doc_hash',
    meta_hash: 'meta_hash',
    signatures: [],
    meta: { convert_amount: '1\u00a0500,00 RUB' },
  },
  ...over,
});

const build = () => {
  const blockchainPort = { convert: jest.fn(async () => ({ transaction_id: 'tx-1' })) };
  const cron = { settleCoop: jest.fn(async () => undefined) };
  const utils = {
    convertSignedDocumentToBlockchainFormat: jest.fn((document: unknown) => ({ document, chain: true })),
  };
  const service = new BillingService(
    blockchainPort as any,
    {} as any,
    {} as any,
    utils as any,
    cron as any,
  );
  return { service, blockchainPort, cron, utils };
};

describe('BillingService.convert — привязка к сессии и сверка с заявлением', () => {
  it('happy: своё имя и кооператив узла, сумма заявления «1 500,00 RUB» равна «1500.0000 RUB» → конвертация и списание счёта', async () => {
    const h = build();

    await expect(h.service.convert(input() as any, 'ant')).resolves.toEqual({ transactionId: 'tx-1' });

    expect(h.blockchainPort.convert).toHaveBeenCalledWith({
      coopname: 'voskhod',
      username: 'ant',
      quantity: '1500.0000 RUB',
      document: expect.objectContaining({ chain: true }),
    });
    expect(h.cron.settleCoop).toHaveBeenCalledWith('ant');
  });

  it('break: чужое имя пайщика в запросе → отказ до цепи, счёт не списывается', async () => {
    const h = build();

    await expect(h.service.convert(input({ username: 'ivan' }) as any, 'ant')).rejects.toMatchObject({
      code: 'BILLING_CONVERT_SELF_ONLY',
    });
    expect(h.blockchainPort.convert).not.toHaveBeenCalled();
    expect(h.cron.settleCoop).not.toHaveBeenCalled();
  });

  it('break: чужой кооператив в запросе → отказ до цепи', async () => {
    const h = build();

    await expect(h.service.convert(input({ coopname: 'other' }) as any, 'ant')).rejects.toMatchObject({
      code: 'BILLING_CONVERT_FOREIGN_COOPERATIVE',
    });
    expect(h.blockchainPort.convert).not.toHaveBeenCalled();
  });

  it('break: сумма запроса расходится с суммой подписанного заявления → отказ до цепи', async () => {
    const h = build();

    await expect(
      h.service.convert(
        input({ document: { ...input().document, meta: { convert_amount: '1 400,00 RUB' } } }) as any,
        'ant',
      ),
    ).rejects.toMatchObject({ code: 'BILLING_CONVERT_STATEMENT_AMOUNT_MISMATCH' });
    expect(h.blockchainPort.convert).not.toHaveBeenCalled();
    expect(h.cron.settleCoop).not.toHaveBeenCalled();
  });

  it('break: в заявлении нет суммы или она нечитаемая → отказ до цепи', async () => {
    for (const meta of [{}, { convert_amount: 'abc' }, { convert_amount: '' }]) {
      const h = build();
      await expect(
        h.service.convert(input({ document: { ...input().document, meta } }) as any, 'ant'),
      ).rejects.toMatchObject({ code: 'BILLING_CONVERT_STATEMENT_AMOUNT_MISMATCH' });
      expect(h.blockchainPort.convert).not.toHaveBeenCalled();
    }
  });
});
