/**
 * Мутация `billingConvert`: конвертация идёт только за себя и в своём
 * кооперативе, а сумма должна совпадать с суммой подписанного заявления.
 * Подмена meta при сохранённой подписи отклоняется до транзакции.
 */
import { createHash } from 'node:crypto';
import { serializeSignedDocumentMeta } from '@coopenomics/extension-kit';

jest.mock('~/config/config', () => ({
  __esModule: true,
  default: {
    coopname: 'voskhod',
    blockchain: { root_govern_symbol: 'RUB' },
  },
}));

import { BillingService } from '~/application/billing/services/billing.service';

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function signedStatement(meta: Record<string, unknown>) {
  const metaJson = serializeSignedDocumentMeta(meta, '1.0.0');
  const meta_hash = sha256(metaJson);
  const doc_hash = 'A'.repeat(64);
  return {
    version: '1.0.0',
    hash: sha256(meta_hash + doc_hash),
    doc_hash,
    meta_hash,
    signatures: [],
    meta,
  };
}

const input = (over: Record<string, unknown> = {}, meta: Record<string, unknown> = { convert_amount: '1\u00a0500,00 RUB' }) => ({
  coopname: 'voskhod',
  username: 'ant',
  amount: '1500.0000 RUB',
  document: signedStatement(meta),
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

  it('break: подмена суммы в meta при сохранённых подписи и хэшах → отказ до цепи', async () => {
    const h = build();
    const valid = input();
    const tampered = {
      ...valid,
      document: {
        ...valid.document,
        meta: { convert_amount: '999 999,00 RUB' },
      },
    };

    await expect(h.service.convert(tampered as any, 'ant')).rejects.toMatchObject({
      code: 'KIT_DOCUMENT_META_HASH_MISMATCH',
    });
    expect(h.blockchainPort.convert).not.toHaveBeenCalled();
    expect(h.cron.settleCoop).not.toHaveBeenCalled();
  });

  it('break: сумма запроса расходится с суммой подписанного заявления → отказ до цепи', async () => {
    const h = build();

    await expect(
      h.service.convert(input({}, { convert_amount: '1 400,00 RUB' }) as any, 'ant'),
    ).rejects.toMatchObject({ code: 'BILLING_CONVERT_STATEMENT_AMOUNT_MISMATCH' });
    expect(h.blockchainPort.convert).not.toHaveBeenCalled();
    expect(h.cron.settleCoop).not.toHaveBeenCalled();
  });

  it('break: в заявлении нет суммы, она нечитаема или в чужой валюте → отказ до цепи', async () => {
    for (const meta of [
      {},
      { convert_amount: 'abc' },
      { convert_amount: '' },
      { convert_amount: '1 500,00 USD' },
      { convert_amount: '1 500,00 rub' },
    ]) {
      const h = build();
      await expect(
        h.service.convert(input({}, meta) as any, 'ant'),
      ).rejects.toMatchObject({ code: 'BILLING_CONVERT_STATEMENT_AMOUNT_MISMATCH' });
      expect(h.blockchainPort.convert).not.toHaveBeenCalled();
    }
  });
});
