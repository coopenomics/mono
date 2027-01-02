/**
 * Резолвер старого ledger обслуживает только кооператив этого узла:
 * чужое имя кооператива отклоняется до чтения цепи и журнала.
 */
jest.mock('~/config/config', () => ({ __esModule: true, default: { coopname: 'voskhod' } }));

import { LedgerResolver } from '~/application/ledger/resolvers/ledger.resolver';

function build() {
  const service = {
    getLedger: jest.fn(async (data: any) => ({ coopname: data.coopname, chartOfAccounts: [] })),
    getLedgerHistory: jest.fn(async (data: any) => ({
      items: [],
      totalCount: 0,
      totalPages: 0,
      currentPage: data.page || 1,
    })),
  } as any;
  return { resolver: new LedgerResolver(service), service };
}

describe('LedgerResolver — только свой кооператив', () => {
  it('чужой coopname отклоняется до чтения цепи и журнала', async () => {
    const { resolver, service } = build();

    await expect(resolver.getLedger({ coopname: 'alienco' } as any)).rejects.toMatchObject({
      code: 'LEDGER_COOPERATIVE_NOT_SERVED',
    });
    await expect(resolver.getLedgerHistory({ coopname: 'alienco' } as any)).rejects.toMatchObject({
      code: 'LEDGER_COOPERATIVE_NOT_SERVED',
    });
    expect(service.getLedger).not.toHaveBeenCalled();
    expect(service.getLedgerHistory).not.toHaveBeenCalled();
  });

  it('свой кооператив проходит к чтению', async () => {
    const { resolver, service } = build();

    expect(await resolver.getLedger({ coopname: 'voskhod' } as any)).toMatchObject({ coopname: 'voskhod' });
    expect(await resolver.getLedgerHistory({ coopname: 'voskhod' } as any)).toMatchObject({ currentPage: 1 });
    expect(service.getLedger).toHaveBeenCalledWith({ coopname: 'voskhod' });
    expect(service.getLedgerHistory).toHaveBeenCalledWith({ coopname: 'voskhod' });
  });
});
