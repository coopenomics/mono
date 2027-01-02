/**
 * Резолвер ledger2 обслуживает только кооператив этого узла:
 * чужое имя отклоняется до чтения базы и подписания корректировки.
 */
jest.mock('~/config/config', () => ({ __esModule: true, default: { coopname: 'voskhod' } }));

import { Ledger2Resolver } from '~/application/ledger2/resolvers/ledger2.resolver';

function build() {
  const service = {
    getAccounts: jest.fn(async () => []),
    getWallets: jest.fn(async () => []),
    getHistory: jest.fn(async () => ({ items: [], totalCount: 0, totalPages: 1, currentPage: 1 })),
    getPostings: jest.fn(async () => ({ items: [], totalCount: 0, totalPages: 1, currentPage: 1 })),
    walmove: jest.fn(async () => ({ processHash: 'h', transactionId: 't' })),
  } as any;
  return { resolver: new Ledger2Resolver(service), service };
}

describe('Ledger2Resolver — только свой кооператив', () => {
  it('чужой coopname отклоняется во всех запросах и мутации', async () => {
    const { resolver, service } = build();
    const alien = [
      async () => resolver.getLedger2Accounts('alienco'),
      async () => resolver.getLedger2Wallets('alienco'),
      async () => resolver.getLedger2History({ coopname: 'alienco' } as any),
      async () => resolver.getLedger2Postings({ coopname: 'alienco' } as any),
      async () => resolver.walmoveWallets({ coopname: 'alienco' } as any),
    ];

    for (const call of alien) {
      await expect(call()).rejects.toMatchObject({ code: 'LEDGER2_COOPERATIVE_NOT_SERVED' });
    }
    expect(service.getAccounts).not.toHaveBeenCalled();
    expect(service.getWallets).not.toHaveBeenCalled();
    expect(service.getHistory).not.toHaveBeenCalled();
    expect(service.getPostings).not.toHaveBeenCalled();
    expect(service.walmove).not.toHaveBeenCalled();
  });

  it('свой кооператив проходит ко всем операциям', async () => {
    const { resolver, service } = build();

    await resolver.getLedger2Accounts('voskhod');
    await resolver.getLedger2Wallets('voskhod');
    await resolver.getLedger2History({ coopname: 'voskhod' } as any);
    await resolver.getLedger2Postings({ coopname: 'voskhod' } as any);
    await resolver.walmoveWallets({ coopname: 'voskhod' } as any);

    expect(service.getAccounts).toHaveBeenCalledWith('voskhod');
    expect(service.getWallets).toHaveBeenCalledWith('voskhod');
    expect(service.getHistory).toHaveBeenCalledWith({ coopname: 'voskhod' });
    expect(service.getPostings).toHaveBeenCalledWith({ coopname: 'voskhod' });
    expect(service.walmove).toHaveBeenCalledWith({ coopname: 'voskhod' });
  });
});
