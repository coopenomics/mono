/**
 * Роль узла следует за составом совета без промежуточного сброса.
 *
 * Прежде обработчик `soviet::updateboard` сбрасывал всем членам совета и
 * председателю роль `user` и назначал роли заново. Запрос председателя,
 * пришедший в этот промежуток, получал отказ в правах председателя: на втором
 * кооперативе матрица прав «Робота совета» пополняла совет и сразу входила
 * председателем (04.12.2026). Теперь меняется только роль, которая другая.
 */
import { AccountRoleEventService } from '~/domain/account/services/account-role-event.service';
import config from '~/config/config';

type Row = { username: string; role: string };

function setup(rows: Row[]) {
  const roles = new Map(rows.map((r) => [r.username, r.role]));
  const history: Array<[string, string]> = [];
  const userRepository = {
    findByRoles: jest.fn(async (wanted: string[]) =>
      [...roles].filter(([, role]) => wanted.includes(role)).map(([username, role]) => ({ username, role }))
    ),
    updateByUsername: jest.fn(async (username: string, updates: { role: string }) => {
      roles.set(username, updates.role);
      history.push([username, updates.role]);
      return null;
    }),
  };
  const logger = { setContext: jest.fn(), info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const service = new AccountRoleEventService(logger as any, userRepository as any);
  return { service, roles, history, logger };
}

const board = (members: Array<{ username: string; position: string }>) => ({
  data: { coopname: config.coopname, members },
});

describe('роли узла при обновлении совета', () => {
  it('[core.board-roles.happy.01] совет пополнили — председателю роль не переписывается, новому члену назначается member', async () => {
    const { service, roles, history } = setup([
      { username: 'ant', role: 'chairman' },
      { username: 'petr', role: 'member' },
    ]);
    await service.handleUpdateBoard(
      board([
        { username: 'ant', position: 'chairman' },
        { username: 'petr', position: 'member' },
        { username: 'cncl1', position: 'member' },
      ]) as any
    );
    expect(history).toEqual([['cncl1', 'member']]);
    expect(roles.get('ant')).toBe('chairman');
    expect(roles.get('petr')).toBe('member');
  });

  it('[core.board-roles.side.01] выбывший член совета получает роль user, сменивший должность — новую роль', async () => {
    const { service, roles, history } = setup([
      { username: 'ant', role: 'chairman' },
      { username: 'petr', role: 'member' },
      { username: 'anna', role: 'member' },
    ]);
    await service.handleCreateBoard(
      board([
        { username: 'anna', position: 'chairman' },
        { username: 'ant', position: 'member' },
      ]) as any
    );
    expect(roles.get('petr')).toBe('user');
    expect(roles.get('anna')).toBe('chairman');
    expect(roles.get('ant')).toBe('member');
    expect(history).toHaveLength(3);
    expect(history.filter(([u]) => u === 'anna' || u === 'ant').every(([, role]) => role !== 'user')).toBe(true);
  });

  it('[core.board-roles.break.01] действие чужого кооператива роли узла не трогает', async () => {
    const { service, history } = setup([{ username: 'ant', role: 'chairman' }]);
    await service.handleUpdateBoard({ data: { coopname: `${config.coopname}x`, members: [] } } as any);
    expect(history).toEqual([]);
  });
});
