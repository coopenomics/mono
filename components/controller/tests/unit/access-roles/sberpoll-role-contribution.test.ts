/**
 * Вклад робота Сбер-платежей в общие роли: кассир видит реестр, ведёт
 * синхронизацию и разбор; бухгалтер — только читает. Проверяем права роли и
 * привязку полномочий к ролям платформы.
 */
import { SberpollRights } from '~/extensions/sberpoll/application/access/sberpoll-rights';
import { NO_RIGHT, guardOver, participant, type Caller } from '../rights/core-rights.harness';

const CONFIGURED = {
  sber_account_number: '40703810000000000000',
  sber_p12_enc: 'cert',
  sber_p12_passphrase_enc: 'pass',
  sber_access_token_enc: 'token',
};

function stand(options: { assigned?: string[]; enabled?: boolean } = {}) {
  const assigned = options.assigned ?? [];
  const roleAssignments = {
    attach: jest.fn(),
    rolesOf: jest.fn(async (extension: string, username: string) => (extension === 'sberpoll' && username === 'kassa' ? assigned : [])),
  };
  const extensionRepository = { findByName: jest.fn(async () => ({ enabled: options.enabled ?? true })) };
  const repository = { findCredentials: jest.fn(async () => CONFIGURED) };
  const rights = new SberpollRights(
    { register: jest.fn() } as any,
    roleAssignments as any,
    extensionRepository as any,
    repository as any
  );
  return { rights, roleAssignments };
}

const kassa: Caller = { username: 'kassa', role: 'user', status: 'active' };
const requirement = (action: string) => ({ resource: 'Sberpoll', action });

describe('робот Сбер-платежей: полномочия общим ролям', () => {
  it('кассир видит реестр, ведёт синхронизацию и разбор поступлений', async () => {
    const { rights } = stand({ assigned: ['cashier'] });
    const pass = guardOver(rights);
    for (const action of ['read', 'sync', 'resolve']) {
      await expect(pass(requirement(action), kassa)).resolves.toBe(true);
    }
  });

  it('бухгалтер читает реестр, но не ведёт синхронизацию и разбор', async () => {
    const { rights } = stand({ assigned: ['accountant'] });
    const pass = guardOver(rights);
    await expect(pass(requirement('read'), kassa)).resolves.toBe(true);
    for (const action of ['sync', 'resolve']) {
      await expect(pass(requirement(action), kassa)).rejects.toMatchObject(NO_RIGHT);
    }
  });

  it('член совета читает реестр, рядовой пайщик прав не имеет', async () => {
    const { rights } = stand();
    const pass = guardOver(rights);
    await expect(pass(requirement('read'), { username: 'sovet', role: 'member', status: 'active' })).resolves.toBe(true);
    for (const action of ['read', 'sync', 'resolve']) {
      await expect(pass(requirement(action), participant)).rejects.toMatchObject(NO_RIGHT);
    }
  });

  it('выключенное расширение закрывает доступ всем ролям', async () => {
    const { rights } = stand({ assigned: ['cashier'], enabled: false });
    const pass = guardOver(rights);
    await expect(pass(requirement('read'), kassa)).rejects.toMatchObject(NO_RIGHT);
  });

  it('запуск привязывает к общей роли кассира просмотр и управление, к роли бухгалтера — только чтение', () => {
    const { rights, roleAssignments } = stand();
    rights.onModuleInit();
    expect(roleAssignments.attach).toHaveBeenCalledWith('sberpoll', [
      expect.objectContaining({
        key: 'cashier',
        permissions: expect.arrayContaining([
          expect.objectContaining({ access: 'read', rights: ['Sberpoll:read'] }),
          expect.objectContaining({ access: 'write', rights: ['Sberpoll:sync'] }),
          expect.objectContaining({ access: 'write', rights: ['Sberpoll:resolve'] }),
        ]),
      }),
      expect.objectContaining({
        key: 'accountant',
        permissions: [expect.objectContaining({ access: 'read', rights: ['Sberpoll:read'] })],
      }),
    ]);
  });
});
