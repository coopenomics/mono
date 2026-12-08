import { BlockTransactionStatus, executedIdsOfBlock, waitTxInclusion, type TxInclusionSource } from './tx-inclusion';

const DAY_START = Date.parse('2026-12-08T00:00:00Z');
/** Время блока цепи: секунда на блок от начала суток, без зоны — как отдаёт узел. */
const blockTime = (block_num: number) => new Date(DAY_START + block_num * 1000).toISOString().replace('Z', '');
/**
 * Предохранитель: проверка, которая не завершается, опрашивает голову без
 * конца, а пауза в тестах мгновенная — такой тест исчерпал память проверки CI
 * (08.12.2026). После тысячи опросов заглушка отказывает.
 */
const MAX_HEAD_CALLS = 1000;

/**
 * Цепь для проверки: блоки с их транзакциями и голова, которая растёт на
 * каждом опросе.
 */
function chain(blocks: Record<number, string[]>, heads: number[]) {
  let call = 0;
  const reads: number[] = [];
  const source: TxInclusionSource = {
    head: async () => {
      if (call >= MAX_HEAD_CALLS) throw new Error('проверка не завершилась за тысячу опросов головы');
      const block_num = heads[Math.min(call, heads.length - 1)];
      call += 1;
      return { block_num, block_time: blockTime(block_num) };
    },
    executedTransactionIds: async (block_num) => {
      reads.push(block_num);
      return blocks[block_num] ?? [];
    },
  };
  return { source, reads };
}

/** Часы стоят на начале суток цепи: запас сверх срока не истекает сам. */
const OPTIONS = { poll_ms: 250, grace_ms: 30_000, now: () => DAY_START };
const noWait = jest.fn(async () => undefined);

beforeEach(() => noWait.mockClear());

describe('waitTxInclusion — успех транзакции только по её вхождению в блок', () => {
  it('транзакция в блоке из ответа узла — номер этого блока, без пауз', async () => {
    const { source } = chain({ 10: ['aa'] }, [10]);
    const block = await waitTxInclusion({ transaction_id: 'AA', from_block: 10, expiration: '2026-12-08T00:01:00' }, source, { ...OPTIONS, wait: noWait });
    expect(block).toBe(10);
    expect(noWait).not.toHaveBeenCalled();
  });

  it('узел назвал блок раньше настоящего — ждём, пока транзакция войдёт, и отдаём настоящий блок', async () => {
    const { source } = chain({ 12: ['bb'] }, [10, 11, 12]);
    const block = await waitTxInclusion({ transaction_id: 'bb', from_block: 10, expiration: '2026-12-08T00:01:00' }, source, { ...OPTIONS, wait: noWait });
    expect(block).toBe(12);
    expect(noWait).toHaveBeenCalledTimes(2);
    expect(noWait).toHaveBeenCalledWith(250);
  });

  it('поиск начинается на блок раньше названного узлом', async () => {
    const { source, reads } = chain({ 9: ['cc'] }, [10]);
    const block = await waitTxInclusion({ transaction_id: 'cc', from_block: 10, expiration: '2026-12-08T00:01:00' }, source, { ...OPTIONS, wait: noWait });
    expect(block).toBe(9);
    expect(reads[0]).toBe(9);
  });

  it('чужие транзакции в блоках не принимаются за свою — каждый блок читается один раз', async () => {
    const { source, reads } = chain({ 10: ['x1'], 11: ['x2'], 12: ['dd'] }, [11, 12]);
    const block = await waitTxInclusion({ transaction_id: 'dd', from_block: 10, expiration: '2026-12-08T00:01:00' }, source, { ...OPTIONS, wait: noWait });
    expect(block).toBe(12);
    expect(reads).toEqual([9, 10, 11, 12]);
  });

  it('срок транзакции истёк, в блоках её нет — отказ BLOCKCHAIN_TRANSACTION_NOT_INCLUDED (так пропадала транзакция, подтверждённая узлом)', async () => {
    const { source } = chain({ 10: ['other'] }, [10, 11, 70]);
    await expect(
      waitTxInclusion({ transaction_id: 'ee', from_block: 10, expiration: '2026-12-08T00:00:30' }, source, { ...OPTIONS, wait: noWait })
    ).rejects.toMatchObject({ code: 'BLOCKCHAIN_TRANSACTION_NOT_INCLUDED' });
  });

  it('пока срок не истёк, отсутствие транзакции не отказ — проверка ждёт дальше', async () => {
    const { source } = chain({ 13: ['ff'] }, [10, 11, 12, 13]);
    const block = await waitTxInclusion({ transaction_id: 'ff', from_block: 10, expiration: '2026-12-08T00:00:30' }, source, { ...OPTIONS, wait: noWait });
    expect(block).toBe(13);
  });

  it('голова прошла срок, но блоки до неё ещё не прочитаны — отказа нет, пока не прочитаны все', async () => {
    let unreadable = true;
    const source: TxInclusionSource = {
      head: async () => ({ block_num: 70, block_time: '2026-12-08T00:01:10.000' }),
      executedTransactionIds: async (block_num) => {
        if (block_num === 11 && unreadable) {
          unreadable = false;
          return null;
        }
        return block_num === 11 ? ['gg'] : [];
      },
    };
    const block = await waitTxInclusion({ transaction_id: 'gg', from_block: 10, expiration: '2026-12-08T00:00:30' }, source, { ...OPTIONS, wait: noWait });
    expect(block).toBe(11);
  });

  it('блоки не читаются до конца срока и запаса — BLOCKCHAIN_TRANSACTION_INCLUSION_UNKNOWN, а не ложный успех', async () => {
    const source: TxInclusionSource = {
      head: async () => ({ block_num: 70, block_time: '2026-12-08T00:01:10.000' }),
      executedTransactionIds: async () => null,
    };
    const expirationMs = Date.parse('2026-12-08T00:00:30Z');
    await expect(
      waitTxInclusion({ transaction_id: 'hh', from_block: 10, expiration: '2026-12-08T00:00:30' }, source, {
        ...OPTIONS,
        wait: noWait,
        now: () => expirationMs + OPTIONS.grace_ms + 1,
      })
    ).rejects.toMatchObject({ code: 'BLOCKCHAIN_TRANSACTION_INCLUSION_UNKNOWN' });
  });

  it('неразборный срок транзакции — ошибка сразу, без бесконечного ожидания', async () => {
    const { source } = chain({}, [10]);
    await expect(
      waitTxInclusion({ transaction_id: 'ii', from_block: 10, expiration: 'не время' }, source, { ...OPTIONS, wait: noWait })
    ).rejects.toThrow('Срок транзакции ii не разобран');
  });
});

describe('executedIdsOfBlock — состав блока из ответа get_block', () => {
  it('берёт исполненные транзакции в обеих формах trx: объект с id и строка', () => {
    expect(
      executedIdsOfBlock({
        transactions: [
          { status: BlockTransactionStatus.EXECUTED, trx: { id: 'A1' } },
          { status: BlockTransactionStatus.EXECUTED, trx: 'B2' },
        ],
      })
    ).toEqual(['A1', 'B2']);
  });

  it('неисполненные (hard_fail, soft_fail, expired) не считаются вошедшими', () => {
    expect(
      executedIdsOfBlock({
        transactions: [
          { status: BlockTransactionStatus.HARD_FAIL, trx: { id: 'C3' } },
          { status: BlockTransactionStatus.SOFT_FAIL, trx: 'D4' },
          { status: BlockTransactionStatus.EXPIRED, trx: 'E5' },
        ],
      })
    ).toEqual([]);
  });

  it('пустой блок и пустой ответ — пустой состав', () => {
    expect(executedIdsOfBlock({ transactions: [] })).toEqual([]);
    expect(executedIdsOfBlock(null)).toEqual([]);
  });
});
