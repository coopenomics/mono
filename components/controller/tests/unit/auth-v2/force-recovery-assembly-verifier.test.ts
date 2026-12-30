/**
 * Решение общего собрания для force-recovery: берём его из журнала действий цепи
 * (`meet::newgdecision` в транзакции подписания протокола) и раскрытых итогов
 * `meet_processed`. Формат tx_id сам по себе ничего не доказывает.
 */
import { ChainForceRecoveryAssemblyVerifier } from '~/infrastructure/auth-v2/chain-force-recovery-assembly.verifier';

const TX = 'a'.repeat(64);
const HASH = 'B'.repeat(64);

function make(opts: {
  actions?: any[];
  processed?: any | null;
  processedThrows?: boolean;
  quorumPassed?: boolean;
} = {}) {
  const actions = {
    findByTransactionId: jest.fn(async () => opts.actions ?? [
      {
        account: 'meet',
        name: 'newgdecision',
        data: {
          coopname: 'voskhod',
          hash: HASH,
          quorum_passed: opts.quorumPassed ?? true,
          results: [
            { number: 1, title: 'T', decision: 'D', context: '', accepted: true },
            { number: 2, title: 'T2', decision: 'D2', context: '', accepted: false },
          ],
        },
      },
    ]),
  };
  const processed = {
    findByHash: jest.fn(async () => {
      if (opts.processedThrows) throw new Error('db down');
      if (opts.processed !== undefined) return opts.processed;
      return {
        coopname: 'voskhod',
        hash: HASH,
        quorum_passed: true,
        results: [
          { number: 1, title: 'О восстановлении', decision: 'Восстановить доступ пайщику victim', context: '', accepted: true },
          { number: 2, title: 'О другом', decision: 'Не принят', context: '', accepted: false },
        ],
      };
    }),
  };
  const verifier = new ChainForceRecoveryAssemblyVerifier(actions as any, processed as any);
  return { verifier, actions, processed };
}

describe('ChainForceRecoveryAssemblyVerifier', () => {
  it('находит newgdecision в транзакции и возвращает только принятые вопросы с текстами', async () => {
    const { verifier, actions, processed } = make();
    const result = await verifier.findByTransactionId(TX);

    expect(actions.findByTransactionId).toHaveBeenCalledWith(TX);
    expect(processed.findByHash).toHaveBeenCalledWith(HASH);
    expect(result).toEqual({
      txId: TX.toLowerCase(),
      coopname: 'voskhod',
      quorumPassed: true,
      acceptedQuestions: [
        { number: 1, title: 'О восстановлении', decision: 'Восстановить доступ пайщику victim', context: '' },
      ],
    });
  });

  it('в транзакции нет newgdecision — решения нет', async () => {
    const { verifier } = make({ actions: [{ account: 'soviet', name: 'authorize', data: {} }] });
    await expect(verifier.findByTransactionId(TX)).resolves.toBeNull();
  });

  it('невалидный идентификатор транзакции не читает журнал', async () => {
    const { verifier, actions } = make();
    await expect(verifier.findByTransactionId('not-a-tx')).resolves.toBeNull();
    expect(actions.findByTransactionId).not.toHaveBeenCalled();
  });

  it('нет записи meet_processed — берёт сырые результаты действия, кворум из действия', async () => {
    const { verifier } = make({ processed: null });
    const result = await verifier.findByTransactionId(TX);
    expect(result?.quorumPassed).toBe(true);
    expect(result?.acceptedQuestions).toHaveLength(1);
    expect(result?.acceptedQuestions[0].title).toBe('T');
  });

  it('сбой чтения meet_processed не роняет проверку: остаются сырые данные действия', async () => {
    const { verifier } = make({ processedThrows: true });
    const result = await verifier.findByTransactionId(TX);
    expect(result?.coopname).toBe('voskhod');
    expect(result?.acceptedQuestions).toHaveLength(1);
  });

  it('meet_processed чужого кооператива с тем же хешем игнорируется — берутся данные цепи', async () => {
    const { verifier } = make({
      processed: {
        coopname: 'other-coop',
        hash: HASH,
        quorum_passed: true,
        results: [{ number: 1, title: 'О восстановлении', decision: 'Восстановить victim', context: '', accepted: true }],
      },
    });
    const result = await verifier.findByTransactionId(TX);
    expect(result?.coopname).toBe('voskhod');
    expect(result?.acceptedQuestions[0].title).toBe('T');
  });

  it('кворум берётся из действия цепи: processed не может «включить» его сам', async () => {
    const { verifier } = make({ quorumPassed: false });
    const result = await verifier.findByTransactionId(TX);
    expect(result?.quorumPassed).toBe(false);
  });
});
