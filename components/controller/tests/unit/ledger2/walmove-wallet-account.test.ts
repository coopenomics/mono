/**
 * walmove: связь кошелёк → бух.счёт берётся из реестра контракта
 * (LEDGER2_WALLET_REGISTRY, поле account), а не выводится из сторон
 * OPERATION_REGISTRY. Проверка до подписания не пускает перевод между
 * кошельками разных счетов и пропускает кошельки одного счёта.
 */
import { Ledger2Service } from '~/application/ledger2/services/ledger2.service';

function build() {
  const state = {} as any;
  const chain = { walmove: jest.fn(async () => ({ transaction_id: 'tx-1' })) } as any;
  return { service: new Ledger2Service(state, chain), chain };
}

const input = (fromWallet: string, toWallet: string) =>
  ({
    coopname: 'voskhod',
    username: 'voskhod',
    fromWallet,
    toWallet,
    quantity: '1.0000 RUB',
    memo: 'корректировка',
  }) as any;

describe('Ledger2Service.walmove — счёт кошелька из реестра контракта', () => {
  it('кошельки одного счёта (80) пропускаются к подписанию', async () => {
    const { service, chain } = build();

    const result = await service.walmove(input('w.mkt.order', 'w.mkt.share'));

    expect(chain.walmove).toHaveBeenCalledWith(
      expect.objectContaining({ fromWallet: 'w.mkt.order', toWallet: 'w.mkt.share' })
    );
    expect(result.transactionId).toBe('tx-1');
    expect(result.processHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('кошельки разных счетов (80 и 86) отклоняются до подписания', async () => {
    const { service, chain } = build();

    await expect(service.walmove(input('w.cap.blago', 'w.brn.common'))).rejects.toThrow();
    expect(chain.walmove).not.toHaveBeenCalled();
  });

  it('кошелёк без счёта в реестре отклоняется с кодом', async () => {
    const { service, chain } = build();

    await expect(service.walmove(input('w.exp.adv', 'w.cap.pgexp'))).rejects.toMatchObject({
      code: 'LEDGER2_WALMOVE_ACCOUNT_UNRESOLVED',
    });
    expect(chain.walmove).not.toHaveBeenCalled();
  });
});
