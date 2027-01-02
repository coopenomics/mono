/**
 * История ledger2 читает кошельки корректировки walmove из полей
 * from_wallet/to_wallet (у walletop они называются wallet_from/wallet_to)
 * и находит walmove-родителя фильтром по кошельку.
 */
jest.mock('@coopenomics/extension-kit', () => ({
  ...jest.requireActual('@coopenomics/extension-kit'),
  rawQuery: jest.fn(async () => []),
}));

import { rawQuery } from '@coopenomics/extension-kit';
import { Ledger2StateKyselyRepository } from '~/infrastructure/database/kysely/repositories/ledger2-state.kysely-repository';

describe('Ledger2StateKyselyRepository.getHistory — поля кошельков walmove', () => {
  it('фильтр по кошельку ищет walmove по from_wallet/to_wallet', async () => {
    const repo = new Ledger2StateKyselyRepository({} as any);

    await repo.getHistory({ coopname: 'voskhod', walletName: 'w.cap.blago' });

    const calls = (rawQuery as jest.Mock).mock.calls;
    expect(calls).toHaveLength(2);
    const countSql = calls[0][1] as string;
    const rowsSql = calls[1][1] as string;
    expect(countSql).toContain("a.name = 'walmove'");
    expect(countSql).toContain("from_wallet");
    expect(countSql).toContain("to_wallet");
    expect(rowsSql).toContain("NULLIF(a.data ->> 'from_wallet', '')");
    expect(rowsSql).toContain("NULLIF(a.data ->> 'to_wallet', '')");
  });
});
