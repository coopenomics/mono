/**
 * Фильтры ledger2 проверяются до запроса в базу:
 * нечисловой global_sequence не должен ронять SQL-приведение ::bigint,
 * а пустой process_hash не должен молча раскрывать весь журнал.
 */
import { validate } from 'class-validator';
import { GetLedger2HistoryInputDTO, GetLedger2PostingsInputDTO } from '@coopenomics/extension-kit';

async function failedProps<T extends object>(dto: T, data: Record<string, unknown>): Promise<string[]> {
  Object.assign(dto, data);
  const errors = await validate(dto);
  return errors.map((e) => e.property);
}

describe('GetLedger2HistoryInputDTO / GetLedger2PostingsInputDTO — валидация фильтров', () => {
  it('нечисловые номера последовательностей отклоняются', async () => {
    expect(await failedProps(new GetLedger2HistoryInputDTO(), { coopname: 'voskhod', applyGlobalSequence: 'abc' })).toContain(
      'applyGlobalSequence'
    );
    expect(
      await failedProps(new GetLedger2HistoryInputDTO(), { coopname: 'voskhod', parentApplyGlobalSequence: '12x' })
    ).toContain('parentApplyGlobalSequence');
    expect(
      await failedProps(new GetLedger2HistoryInputDTO(), { coopname: 'voskhod', walletopGlobalSequence: '-1' })
    ).toContain('walletopGlobalSequence');
    expect(await failedProps(new GetLedger2PostingsInputDTO(), { coopname: 'voskhod', debitGlobalSequence: 'abc' })).toContain(
      'debitGlobalSequence'
    );
    expect(await failedProps(new GetLedger2PostingsInputDTO(), { coopname: 'voskhod', applyGlobalSequence: 'abc' })).toContain(
      'applyGlobalSequence'
    );
  });

  it('числовые номера последовательностей проходят', async () => {
    expect(await failedProps(new GetLedger2HistoryInputDTO(), { coopname: 'voskhod', applyGlobalSequence: '123456789' })).toEqual(
      []
    );
    expect(await failedProps(new GetLedger2PostingsInputDTO(), { coopname: 'voskhod', debitGlobalSequence: '123' })).toEqual([]);
  });

  it('пустой или мусорный process_hash отклоняется в реестре проводок', async () => {
    expect(await failedProps(new GetLedger2PostingsInputDTO(), { coopname: 'voskhod', processHash: '' })).toContain('processHash');
    expect(await failedProps(new GetLedger2PostingsInputDTO(), { coopname: 'voskhod', processHash: 'zz' })).toContain('processHash');
    expect(await failedProps(new GetLedger2PostingsInputDTO(), { coopname: 'voskhod', processHash: 'ab'.repeat(32) })).toEqual([]);
  });

  it('пустое имя кооператива отклоняется', async () => {
    expect(await failedProps(new GetLedger2HistoryInputDTO(), { coopname: '' })).toContain('coopname');
    expect(await failedProps(new GetLedger2PostingsInputDTO(), { coopname: '' })).toContain('coopname');
  });
});
