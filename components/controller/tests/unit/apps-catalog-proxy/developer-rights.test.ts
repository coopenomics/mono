/**
 * Права столов разработчика и администратора каталога (487-37): право
 * оператора каталога ядро выдаёт только на узле оператора; столы — только
 * кооперативам белого списка издателей каталога (решение владельца 29.11.2026).
 */
import { DeveloperRights, developerRightsTable } from '~/extensions/apps-catalog-proxy/application/access/developer-rights';

function build(hasOperatorAccess: boolean, developer = true) {
  const registry = { register: jest.fn() };
  const catalog = { hasOperatorAccess, developerAccess: jest.fn(() => Promise.resolve(developer)) };
  return Object.assign(new DeveloperRights(registry as never, catalog as never), { stub: catalog });
}

const caller = (role: string, status = 'active') => ({ role, status }) as never;

describe('права столов разработчика и администратора', () => {
  it('happy: председатель узла оператора каталога — администратор, оператор и издатель', async () => {
    expect(await build(true).roles(caller('chairman'))).toEqual(['chairman', 'operator', 'publisher']);
  });

  it('side: председатель узла кооператива без ключа оператора — администратор и издатель, права оператора нет', async () => {
    expect(await build(false).roles(caller('chairman'))).toEqual(['chairman', 'publisher']);
  });

  it('break: принятый пайщик узла оператора — только издатель: право оператора требует председателя', async () => {
    expect(await build(true).roles(caller('user'))).toEqual(['publisher']);
  });

  it('break: не принятый пайщик прав не получает', async () => {
    expect(await build(true).roles(caller('user', 'created'))).toEqual([]);
  });

  // 29.11.2026, слово владельца: «оператор ≠ издатель», стол разработчика
  // предоставляет каталог конкретным кооперативам. Прежде издателем был
  // принятый пайщик любого узла, председатель любого узла видел стол
  // администратора каталога.
  it('break: кооператив вне белого списка каталога — ни председатель, ни пайщик столов не получают', async () => {
    const rights = build(false, false);
    expect(await rights.roles(caller('chairman'))).toEqual([]);
    expect(await rights.roles(caller('user'))).toEqual([]);
    expect(rights.stub.developerAccess).toHaveBeenCalled();
  });

  it('side: узел оператора вне белого списка — модерация остаётся по ключу оператора, столов разработчика нет', async () => {
    expect(await build(true, false).roles(caller('chairman'))).toEqual(['operator']);
  });

  it('side: модерация и запись пакета стоят под правом оператора, пакеты и издатели — под правом администратора', () => {
    expect(developerRightsTable.operator).toEqual([{ when: [], rights: { CatalogOperator: ['manage'] } }]);
    expect(developerRightsTable.chairman).toEqual([{ when: [], rights: { Developer: ['manage'] } }]);
    expect(developerRightsTable.publisher).toEqual([{ when: [], rights: { Publisher: ['manage'] } }]);
  });
});
