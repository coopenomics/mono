/**
 * Ключ индекса в порте цепи приводится к типу индекса (487-46, 04.12.2026).
 *
 * Приложение каталога зовёт порт цепи по сети: типизированный ключ приходит
 * строкой. Клиент цепи считает строку именем аккаунта, и узел отказывал
 * «Unexpected content found while parsing character string» — на странице
 * «Инициаторы участка» не читался договор пайщика с участком.
 */
import { Checksum256, Name, UInt128, UInt64 } from '@wharfkit/antelope';
import { ChainInnercoopAdapter, typedIndexKey } from '~/infrastructure/innercoop/chain-innercoop.adapter';

describe('порт цепи: ключ индекса по типу индекса', () => {
  const key128 = ((BigInt(Name.from('ivanov').value.toString()) << 64n) | BigInt(Name.from('romashka').value.toString())).toString();

  it('[apps.chain-port.index-key.break.01] ключ uint128 строкой становится UInt128, а не именем', async () => {
    const getSingleRow = jest.fn().mockResolvedValue(null);
    const adapter = new ChainInnercoopAdapter({ getSingleRow } as never);
    await adapter.getSingleRow('marketplace', 'voskhod', 'invagrees', key128, 'secondary', 'i128');
    const passed = getSingleRow.mock.calls[0][3];
    expect(passed).toBeInstanceOf(UInt128);
    expect(String(passed)).toBe(key128);
  });

  it('[apps.chain-port.index-key.side.01] имя, объект ключа, i64 из цифр, хэш и границы queryRows', async () => {
    expect(typedIndexKey('romashka', 'name')).toBe('romashka');
    expect(typedIndexKey('romashka', 'i64')).toBe('romashka');
    expect(typedIndexKey('42', 'i64')).toBeInstanceOf(UInt64);
    const typed = UInt128.from('7');
    expect(typedIndexKey(typed, 'i128')).toBe(typed);
    expect(typedIndexKey(7, 'i64')).toBe(7);
    expect(typedIndexKey('a'.repeat(64), 'sha256')).toBeInstanceOf(Checksum256);
    expect(typedIndexKey(undefined, 'i128')).toBeUndefined();

    const query = jest.fn().mockResolvedValue([]);
    const adapter = new ChainInnercoopAdapter({ query } as never);
    await adapter.queryRows('marketplace', 'voskhod', 'invagrees', { indexPosition: 'secondary', keyType: 'i128', from: key128, to: key128 });
    const options = query.mock.calls[0][3];
    expect(options.from).toBeInstanceOf(UInt128);
    expect(options.to).toBeInstanceOf(UInt128);
    expect(options.indexPosition).toBe('secondary');
  });
});
