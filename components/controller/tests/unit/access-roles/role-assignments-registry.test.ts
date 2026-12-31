/**
 * Реестр назначаемых ролей (C28-90, решение владельца 30.12.2026).
 *
 * Общие роли платформы (кассир, бухгалтер, ревизор) живут в справочнике, а
 * приложения дают им вклад полномочиями. Собственные роли приложения оно
 * объявляет само; назначение такой роли помнит приложение.
 */
import { RoleAssignmentsRegistry } from '~/application/access-roles/role-assignments.registry';
import { PLATFORM_ROLE_KEYS } from '~/application/access-roles/platform-roles';

const STOREKEEPER = { key: 'storekeeper', title: 'Кладовщик', description: 'Ведёт склад', permissions: [] };
const PICKER = { key: 'picker', title: 'Сборщик', description: 'Собирает заказы', permissions: [] };
const CASHIER_READ = [{ title: 'Реестр платежей', access: 'read' as const, rights: ['Payment:read:all'] }];
const DESK_READ = [{ title: 'Отчёты', access: 'read' as const, rights: ['Report:read'] }];

interface ActiveRow {
  username: string;
  role: string;
  extension_name: string | null;
}

function makeRegistry(active: ActiveRow[] = []) {
  const repository = {
    findActiveByUser: jest.fn(async (_coopname: string, username: string) => active.filter((row) => row.username === username)),
    findActive: jest.fn(async () => active),
  };
  return { registry: new RoleAssignmentsRegistry(repository as any), repository };
}

describe('объявление собственных ролей приложения', () => {
  // access.roles.happy.01
  it('собственные роли разных приложений складываются в один перечень с именем приложения', () => {
    const { registry } = makeRegistry();
    registry.declare('market', [STOREKEEPER]);
    registry.declare('soviet', [PICKER]);
    expect(registry.list()).toEqual([
      { ...STOREKEEPER, extensionName: 'market' },
      { ...PICKER, extensionName: 'soviet' },
    ]);
    expect(registry.find('storekeeper')?.extensionName).toBe('market');
    expect(registry.find('unknown')).toBeUndefined();
  });

  // access.roles.break.01
  it('повтор ключа у другого приложения останавливает запуск и называет оба приложения', () => {
    const { registry } = makeRegistry();
    registry.declare('soviet', [STOREKEEPER]);
    expect(() => registry.declare('market', [{ ...PICKER, key: 'storekeeper' }])).toThrow(/storekeeper.*soviet.*market/);
  });

  // access.roles.break.06
  it.each(['chairman', 'council', 'participant', 'member'])('ключ роли узла «%s» объявить назначаемой ролью нельзя', (key) => {
    const { registry } = makeRegistry();
    expect(() => registry.declare('market', [{ ...STOREKEEPER, key }])).toThrow(/занят ролью узла/);
  });

  it('ключ общей роли платформы нельзя объявить собственной ролью приложения', () => {
    const { registry } = makeRegistry();
    for (const key of PLATFORM_ROLE_KEYS) {
      expect(() => registry.declare('market', [{ ...STOREKEEPER, key }])).toThrow(/общей ролью платформы/);
    }
  });

  // access.roles.break.02
  it('повтор ключа внутри одного приложения тоже отказ', () => {
    const { registry } = makeRegistry();
    expect(() => registry.declare('soviet', [STOREKEEPER, STOREKEEPER])).toThrow(/storekeeper/);
  });

  it('повторное объявление тем же приложением заменяет весь прежний перечень ролей', () => {
    const { registry } = makeRegistry();
    registry.declare('market', [STOREKEEPER]);
    registry.declare('market', [PICKER]);
    expect(registry.find('storekeeper')).toBeUndefined();
    expect(registry.find('picker')).toEqual({ ...PICKER, extensionName: 'market' });
  });

  it('отказ объявления не оставляет часть новых ролей', () => {
    const { registry } = makeRegistry();
    registry.declare('soviet', [STOREKEEPER]);
    const clash = { ...PICKER, key: 'storekeeper' };
    expect(() => registry.declare('market', [PICKER, clash])).toThrow(/storekeeper/);
    expect(registry.find('picker')).toBeUndefined();
    expect(registry.find('storekeeper')?.extensionName).toBe('soviet');
  });
});

describe('роли пайщика', () => {
  // access.roles.happy.02
  it('приложение получает назначенные общие роли со своим вкладом и собственные роли', async () => {
    const { registry } = makeRegistry([
      { username: 'ivan', role: 'cashier', extension_name: null },
      { username: 'ivan', role: 'storekeeper', extension_name: 'market' },
      { username: 'petr', role: 'storekeeper', extension_name: 'market' },
    ]);
    registry.attach('core', [{ key: 'cashier', permissions: CASHIER_READ }]);
    registry.declare('market', [STOREKEEPER]);
    expect(await registry.rolesOf('core', 'ivan')).toEqual(['cashier']);
    expect(await registry.rolesOf('market', 'ivan')).toEqual(['storekeeper']);
    expect(await registry.rolesOf('soviet', 'ivan')).toEqual([]);
    expect(await registry.rolesOf('market', 'petr')).toEqual(['storekeeper']);
  });

  // access.roles.happy.14
  it('приложение узнаёт держателей своей роли и общей роли со своим вкладом; чужую роль не видит', async () => {
    const { registry } = makeRegistry([
      { username: 'ivan', role: 'cashier', extension_name: null },
      { username: 'ivan', role: 'storekeeper', extension_name: 'market' },
      { username: 'petr', role: 'storekeeper', extension_name: 'market' },
    ]);
    registry.attach('core', [{ key: 'cashier', permissions: CASHIER_READ }]);
    registry.declare('market', [STOREKEEPER]);
    expect(await registry.holdersOf('core', 'cashier')).toEqual(['ivan']);
    expect(await registry.holdersOf('soviet', 'cashier')).toEqual([]);
    expect(await registry.holdersOf('market', 'storekeeper')).toEqual(['ivan', 'petr']);
    expect(await registry.holdersOf('soviet', 'storekeeper')).toEqual([]);
    expect(await registry.holdersOf('soviet', 'unknown')).toEqual([]);
  });

  // access.roles.side.01
  it('назначение роли, которую больше никто не объявляет, прав не даёт', async () => {
    const { registry } = makeRegistry([{ username: 'ivan', role: 'retired', extension_name: null }]);
    registry.attach('soviet', [{ key: 'cashier', permissions: CASHIER_READ }]);
    expect(await registry.rolesOf('soviet', 'ivan')).toEqual([]);
  });

  it('прежнее назначение собственной роли другого приложения не наследуется новым приложением с тем же ключом', async () => {
    const { registry } = makeRegistry([{ username: 'ivan', role: 'storekeeper', extension_name: 'old' }]);
    registry.declare('market', [STOREKEEPER]);
    expect(await registry.rolesOf('market', 'ivan')).toEqual([]);
    expect(await registry.holdersOf('market', 'storekeeper')).toEqual([]);
  });

  it('назначение общей роли остаётся, когда приложение забирает свой вклад или приходит новое', async () => {
    const { registry } = makeRegistry([{ username: 'ivan', role: 'cashier', extension_name: null }]);
    registry.attach('sberkassa', [{ key: 'cashier', permissions: CASHIER_READ }]);
    expect(await registry.rolesOf('sberkassa', 'ivan')).toEqual(['cashier']);
    registry.attach('sberkassa', []);
    expect(await registry.rolesOf('sberkassa', 'ivan')).toEqual([]);
    registry.attach('reports', [{ key: 'cashier', permissions: DESK_READ }]);
    expect(await registry.rolesOf('reports', 'ivan')).toEqual(['cashier']);
  });

  // access.roles.side.02
  it('приложение без своего вклада и собственных ролей базу не читает', async () => {
    const { registry, repository } = makeRegistry([{ username: 'ivan', role: 'cashier', extension_name: null }]);
    registry.attach('core', [{ key: 'cashier', permissions: CASHIER_READ }]);
    expect(await registry.rolesOf('capital', 'ivan')).toEqual([]);
    expect(repository.findActiveByUser).not.toHaveBeenCalled();
  });
});

describe('вклад приложения в общую роль', () => {
  // access.roles.happy.13
  it('общая роль получает полномочия всех приложений со своим вкладом', async () => {
    const { registry } = makeRegistry([{ username: 'ivan', role: 'auditor', extension_name: null }]);
    registry.attach('core', [{ key: 'auditor', permissions: CASHIER_READ }]);
    registry.attach('reports', [{ key: 'auditor', permissions: DESK_READ }]);
    registry.onApplicationBootstrap();
    expect(await registry.rolesOf('core', 'ivan')).toEqual(['auditor']);
    expect(await registry.rolesOf('reports', 'ivan')).toEqual(['auditor']);
    expect(await registry.rolesOf('market', 'ivan')).toEqual([]);
    expect(registry.attachmentsOf('auditor')).toEqual([
      { extensionName: 'core', permissions: CASHIER_READ },
      { extensionName: 'reports', permissions: DESK_READ },
    ]);
  });

  // access.roles.break.07
  it('вклад в неизвестную общую роль останавливает запуск и называет приложение и роль', () => {
    const { registry } = makeRegistry();
    expect(() => registry.attach('reports', [{ key: 'retired', permissions: DESK_READ }])).toThrow(/reports.*retired/);
  });

  it('повторное присоединение полномочий тем же приложением заменяет их, а не задваивает', () => {
    const { registry } = makeRegistry();
    registry.attach('reports', [{ key: 'auditor', permissions: DESK_READ }]);
    registry.attach('reports', [{ key: 'auditor', permissions: DESK_READ }]);
    expect(registry.attachmentsOf('auditor')).toEqual([{ extensionName: 'reports', permissions: DESK_READ }]);
  });
});
