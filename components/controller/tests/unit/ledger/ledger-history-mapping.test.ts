/**
 * Журнал старого ledger отдаёт все операции одинаково: счёт, сумма и
 * комментарий не теряются у строки с типом операции transfer.
 */
import { LedgerService } from '~/application/ledger/services/ledger.service';

describe('история ledger — единый формат операции', () => {
  it('операция transfer получила account_id, quantity и comment', async () => {
    const interactor = {
      getLedgerHistory: jest.fn(async () => ({
        items: [
          {
            global_sequence: 3,
            coopname: 'voskhod',
            action: 'transfer',
            account_id: 51,
            quantity: '5.0000 RUB',
            comment: 'перевод',
            created_at: new Date(0),
          },
        ],
        totalCount: 1,
        totalPages: 1,
        currentPage: 1,
      })),
    } as any;

    const result = await new LedgerService(interactor).getLedgerHistory({ coopname: 'voskhod' } as any);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      action: 'transfer',
      account_id: 51,
      quantity: '5.0000 RUB',
      comment: 'перевод',
    });
    expect(result.items[0]).not.toHaveProperty('from_account_id');
    expect(result.items[0]).not.toHaveProperty('to_account_id');
  });
});
