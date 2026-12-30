/**
 * Управление доступом: общие роли платформы и собственные роли приложений
 * (C28-90, случаи access.roles.* в test-registry/platform.access-roles.yaml).
 */
import { Workflows } from '@coopenomics/notifications';
import { ROLE_ASSIGNMENT_CHANGED_EVENT } from '@coopenomics/innercoop';
import { AccessRolesService } from '~/application/access-roles/access-roles.service';
import { RoleAssignmentsRegistry } from '~/application/access-roles/role-assignments.registry';

const CASHIER_READ = [{ title: 'Реестр платежей', access: 'read' as const, rights: ['Payment:read:all'] }];
const ACCOUNTANT_WRITE = [{ title: 'Черновики и отчёты', access: 'write' as const, rights: ['Report:generate'] }];
const REPORT_READ = [{ title: 'Отчёты', access: 'read' as const, rights: ['Report:read'] }];
const EDU_ADMIN = {
  key: 'edu_admin',
  title: 'Администратор образования',
  description: 'Ведёт курсы и допуски',
  permissions: [{ title: 'Курсы и группы', access: 'write' as const, rights: ['EduCourse:manage'] }],
  appTitle: 'Стол образования',
};

interface Row {
  username: string;
  role: string;
  extension_name: string | null;
  assigned_by: string;
  assigned_at: Date;
}

function makeService(
  options: {
    users?: Record<string, boolean>;
    notifyFails?: boolean;
    installed?: string[];
    attach?: boolean;
    appRole?: boolean;
  } = {}
) {
  const rows: Row[] = [];
  const repository = {
    findActiveByUser: jest.fn(async (_coop: string, username: string) => rows.filter((row) => row.username === username)),
    findActive: jest.fn(async () => [...rows]),
    assign: jest.fn(
      async (data: { username: string; role: string; extension_name: string | null; assigned_by: string }) => {
        if (
          rows.some(
            (row) =>
              row.username === data.username &&
              row.role === data.role &&
              row.extension_name === data.extension_name
          )
        ) {
          return false;
        }
        rows.push({
          username: data.username,
          role: data.role,
          extension_name: data.extension_name,
          assigned_by: data.assigned_by,
          assigned_at: new Date(0),
        });
        return true;
      }
    ),
    revoke: jest.fn(async (_coop: string, username: string, role: string, extensionName: string | null) => {
      const index = rows.findIndex(
        (row) => row.username === username && row.role === role && row.extension_name === extensionName
      );
      if (index < 0) return false;
      rows.splice(index, 1);
      return true;
    }),
  };
  const known = options.users ?? { ivan: true };
  const users = {
    findByUsername: jest.fn(async (username: string) =>
      username in known
        ? { username, email: `${username}@coop.test`, subscriber_id: `sub-${username}`, isActive: () => known[username] }
        : null
    ),
  };
  const accounts = { getDisplayName: jest.fn(async (username: string) => `Пайщик ${username}`) };
  const notifications = {
    notify: jest.fn(async () => {
      if (options.notifyFails) throw new Error('очередь недоступна');
      return { acknowledged: true, outboxIds: [] };
    }),
  };
  const logger = { setContext: jest.fn(), error: jest.fn() };
  const registry = new RoleAssignmentsRegistry(repository as any);
  registry.attach('core', [{ key: 'cashier', permissions: CASHIER_READ }]);
  registry.attach('reports', [{ key: 'accountant', permissions: ACCOUNTANT_WRITE }]);
  if (options.attach) registry.attach('reports', [{ key: 'cashier', permissions: REPORT_READ }]);
  if (options.appRole) registry.declare('edubridge', [EDU_ADMIN]);
  const extensions = {
    getCombinedAppList: jest.fn(async () => (options.installed ?? ['reports']).map((name) => ({ name }))),
  };
  const events = { emit: jest.fn() };
  const service = new AccessRolesService(
    registry,
    extensions as any,
    repository as any,
    users as any,
    accounts as any,
    notifications as any,
    logger as any,
    events as any
  );
  return { service, repository, notifications, logger, rows, events, registry };
}

describe('назначение роли', () => {
  // access.roles.happy.03
  it('председатель назначает общую роль действующему пайщику: назначение записано, пайщик уведомлён', async () => {
    const { service, repository, notifications } = makeService();
    const role = await service.assign('ant', { username: 'ivan', role: 'cashier' });
    expect(repository.assign).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'ivan', role: 'cashier', extension_name: null, assigned_by: 'ant' })
    );
    expect(role.assignments).toEqual([
      expect.objectContaining({ username: 'ivan', display_name: 'Пайщик ivan', assigned_by: 'ant', assigned_by_name: 'Пайщик ant' }),
    ]);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: Workflows.AccessRoleAssigned.id,
        to: expect.objectContaining({ username: 'ivan', subscriberId: 'sub-ivan' }),
        payload: expect.objectContaining({ roleTitle: 'Кассир' }),
      })
    );
  });

  // access.roles.happy.14
  it('назначение и снятие сообщают приложению о смене держателей роли; повтор без изменений молчит', async () => {
    const { service, events } = makeService();
    await service.assign('ant', { username: 'ivan', role: 'cashier' });
    await service.assign('ant', { username: 'ivan', role: 'cashier' });
    expect(events.emit).toHaveBeenCalledTimes(1);
    expect(events.emit).toHaveBeenCalledWith(ROLE_ASSIGNMENT_CHANGED_EVENT, {
      extensionName: 'platform',
      role: 'cashier',
      username: 'ivan',
    });
    await service.revoke('ant', { username: 'ivan', role: 'cashier' });
    await service.revoke('ant', { username: 'ivan', role: 'cashier' });
    expect(events.emit).toHaveBeenCalledTimes(2);
  });

  // access.roles.side.03
  it('повторное назначение ничего не меняет и пайщика второй раз не уведомляет', async () => {
    const { service, notifications, rows } = makeService();
    await service.assign('ant', { username: 'ivan', role: 'cashier' });
    const role = await service.assign('ant', { username: 'ivan', role: 'cashier' });
    expect(rows).toHaveLength(1);
    expect(role.assignments).toHaveLength(1);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  // access.roles.break.03
  it('роль, которой нет в справочнике и у приложений, назначить нельзя', async () => {
    const { service, repository } = makeService();
    await expect(service.assign('ant', { username: 'ivan', role: 'director' })).rejects.toMatchObject({ code: 'ACCESS_ROLE_UNKNOWN' });
    expect(repository.assign).not.toHaveBeenCalled();
  });

  // access.roles.break.04
  it('кандидату, вышедшему и несуществующему пайщику роль не назначается', async () => {
    const { service, repository } = makeService({ users: { cand: false } });
    await expect(service.assign('ant', { username: 'cand', role: 'cashier' })).rejects.toMatchObject({
      code: 'ACCESS_ROLE_PARTICIPANT_REQUIRED',
    });
    await expect(service.assign('ant', { username: 'ghost', role: 'cashier' })).rejects.toMatchObject({
      code: 'ACCESS_ROLE_PARTICIPANT_REQUIRED',
    });
    expect(repository.assign).not.toHaveBeenCalled();
  });

  // access.roles.break.05
  it('отказ доставки уведомления назначение не отменяет', async () => {
    const { service, rows, logger } = makeService({ notifyFails: true });
    const role = await service.assign('ant', { username: 'ivan', role: 'cashier' });
    expect(rows).toHaveLength(1);
    expect(role.assignments).toHaveLength(1);
    expect(logger.error).toHaveBeenCalled();
  });

  it('собственная роль приложения назначается со своей областью и не смешивается с общей', async () => {
    const { service, repository, events } = makeService({ appRole: true, installed: [] });
    const role = await service.assign('ant', { username: 'ivan', role: 'edu_admin' });
    expect(repository.assign).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'edu_admin', extension_name: 'edubridge' })
    );
    expect(role).toMatchObject({ key: 'edu_admin', extension_name: 'edubridge', extension_title: 'Стол образования' });
    expect(events.emit).toHaveBeenCalledWith(ROLE_ASSIGNMENT_CHANGED_EVENT, {
      extensionName: 'edubridge',
      role: 'edu_admin',
      username: 'ivan',
    });
  });
});

describe('снятие роли', () => {
  // access.roles.happy.04
  it('председатель снимает роль: держателей нет, пайщик уведомлён', async () => {
    const { service, notifications, repository } = makeService();
    await service.assign('ant', { username: 'ivan', role: 'cashier' });
    const role = await service.revoke('ant', { username: 'ivan', role: 'cashier' });
    expect(repository.revoke).toHaveBeenCalledWith(expect.any(String), 'ivan', 'cashier', null, 'ant');
    expect(role.assignments).toEqual([]);
    expect(notifications.notify).toHaveBeenLastCalledWith(expect.objectContaining({ workflowId: Workflows.AccessRoleRevoked.id }));
  });

  // access.roles.side.04
  it('снятие роли, которой у пайщика нет, проходит без уведомления', async () => {
    const { service, notifications } = makeService();
    const role = await service.revoke('ant', { username: 'ivan', role: 'cashier' });
    expect(role.assignments).toEqual([]);
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

describe('перечень ролей', () => {
  // access.roles.happy.05
  it('показывает общие роли с приложениями-вкладчиками и держателями', async () => {
    const { service } = makeService({ users: { ivan: true, petr: true } });
    await service.assign('ant', { username: 'ivan', role: 'cashier' });
    await service.assign('ant', { username: 'petr', role: 'cashier' });
    const roles = await service.list();
    expect(roles.map((role) => role.key)).toEqual(['cashier', 'accountant']);
    expect(roles[0]).toMatchObject({ key: 'cashier', title: 'Кассир', extension_name: 'platform' });
    expect(roles[0].extension_title).toContain('Платформа');
    // access.roles.happy.11
    expect(roles[0].permissions).toEqual([{ title: 'Реестр платежей', access: 'read' }]);
    expect(roles[0].assignments.map((row) => row.username)).toEqual(['ivan', 'petr']);
  });

  // access.roles.side.12
  it('общая роль с держателем остаётся в перечне, даже когда приложения забрали вклад', async () => {
    const { service, rows } = makeService({ installed: [] });
    rows.push({
      username: 'ivan',
      role: 'accountant',
      extension_name: null,
      assigned_by: 'ant',
      assigned_at: new Date(0),
    });
    const role = (await service.list()).find((item) => item.key === 'accountant');
    expect(role).toMatchObject({ key: 'accountant', extension_name: 'platform', permissions: [] });
    expect(role?.assignments.map((row) => row.username)).toEqual(['ivan']);
  });

  // access.roles.side.09
  it('роль приложения, которое не установлено, не показывается и не назначается', async () => {
    const { service, repository } = makeService({ installed: [] });
    expect((await service.list()).map((role) => role.key)).toEqual(['cashier']);
    await expect(service.assign('ant', { username: 'ivan', role: 'accountant' })).rejects.toMatchObject({
      code: 'ACCESS_ROLE_UNKNOWN',
    });
    expect(repository.assign).not.toHaveBeenCalled();
  });

  // access.roles.happy.13
  it('полномочия общей роли складываются из вкладов установленных приложений', async () => {
    const withReports = makeService({ attach: true });
    const role = (await withReports.service.list()).find((item) => item.key === 'cashier');
    expect(role?.permissions.map((permission) => permission.title)).toEqual(['Реестр платежей', 'Отчёты']);
    expect(role?.extension_title).toContain(' · ');
    const withoutReports = makeService({ attach: true, installed: [] });
    const alone = (await withoutReports.service.list()).find((item) => item.key === 'cashier');
    expect(alone?.permissions.map((permission) => permission.title)).toEqual(['Реестр платежей']);
    expect(alone?.extension_title).not.toContain(' · ');
  });
});
