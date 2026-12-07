/**
 * Порт ядра `capitalProjectRooms` (02.12.2026, 487-42): «Стол связи» в
 * приложении узнаёт допуск к проектам Благороста и сообщает Благоросту адрес
 * комнаты проекта и привязку пайщика к Matrix теми же событиями, что слало
 * встроенное расширение.
 */
import {
  CAPITAL_PROJECT_MATRIX_ROOM_ASSIGNED_EVENT,
  CHATCOOP_MATRIX_USER_LINKED_FOR_CAPITAL_PROJECT_ROOMS_EVENT,
} from '@coopenomics/innercoop';
import { CapitalProjectRoomsRemote } from '~/extensions/apps-catalog-proxy/application/services/capital-project-rooms.remote';

const PKG = '@voskhod/chatcoop';
const HASH = 'ab'.repeat(32);

function harness(withCapital = true) {
  const events = { emit: jest.fn() };
  const clearance = {
    listUsernamesWithConfirmedProjectClearance: jest.fn(async () => ['ant', 'bob']),
    canReadProjectCommunication: jest.fn(async () => true),
  };
  const remote = new CapitalProjectRoomsRemote(events as any, withCapital ? (clearance as any) : undefined);
  return { remote, events, clearance };
}

describe('порт ядра «Комнаты проектов Благороста»', () => {
  it('happy: допуск к проекту — хэш проекта приводится к строчным, ответ Благороста как есть', async () => {
    const h = harness();
    await expect(h.remote.call(PKG, 'listUsernamesWithConfirmedProjectClearance', [HASH.toUpperCase()])).resolves.toEqual(['ant', 'bob']);
    expect(h.clearance.listUsernamesWithConfirmedProjectClearance).toHaveBeenCalledWith(HASH);
  });

  it('happy: право читать переписку проекта решает матрица доступа Благороста', async () => {
    const h = harness();
    await expect(h.remote.call(PKG, 'canReadProjectCommunication', [{ username: 'ant', role: 'member', projectHash: HASH }])).resolves.toBe(true);
    expect(h.clearance.canReadProjectCommunication).toHaveBeenCalledWith({ username: 'ant', role: 'member', projectHash: HASH });
  });

  it('happy: адрес комнаты проекта и привязка пайщика передаются Благоросту событиями ядра', async () => {
    const h = harness();
    await expect(h.remote.call(PKG, 'roomAssigned', [{ project_hash: HASH, matrix_room_id: '!abc:matrix.voskhod.coop' }])).resolves.toBeNull();
    await h.remote.call(PKG, 'memberLinked', [{ username: 'ant' }]);
    expect(h.events.emit).toHaveBeenNthCalledWith(1, CAPITAL_PROJECT_MATRIX_ROOM_ASSIGNED_EVENT, { project_hash: HASH, matrix_room_id: '!abc:matrix.voskhod.coop' });
    expect(h.events.emit).toHaveBeenNthCalledWith(2, CHATCOOP_MATRIX_USER_LINKED_FOR_CAPITAL_PROJECT_ROOMS_EVENT, { username: 'ant' });
  });

  it('side: Благороста в кооперативе нет — допущенных нет, читать переписку проекта никому нельзя', async () => {
    const h = harness(false);
    await expect(h.remote.call(PKG, 'listUsernamesWithConfirmedProjectClearance', [HASH])).resolves.toEqual([]);
    await expect(h.remote.call(PKG, 'canReadProjectCommunication', [{ username: 'ant', projectHash: HASH }])).resolves.toBe(false);
  });

  it('break: неверный хэш, имя пайщика, роль или адрес комнаты — отказ без обращения к Благоросту и без событий', async () => {
    const h = harness();
    const bad: Array<[string, unknown]> = [
      ['listUsernamesWithConfirmedProjectClearance', 'not-a-hash'],
      ['listUsernamesWithConfirmedProjectClearance', 42],
      ['canReadProjectCommunication', { username: 'Ant!', projectHash: HASH }],
      ['canReadProjectCommunication', { username: 'ant', role: 'chairman; drop', projectHash: HASH }],
      ['roomAssigned', { project_hash: HASH, matrix_room_id: 'room-without-server' }],
      ['roomAssigned', { project_hash: 'x', matrix_room_id: '!a:b' }],
      ['memberLinked', { username: '' }],
      ['memberLinked', null],
    ];
    for (const [method, arg] of bad) {
      await expect(h.remote.call(PKG, method, [arg])).rejects.toMatchObject({ code: 'APPS_CATALOG_PROXY_CAPITAL_ROOMS_INVALID' });
    }
    expect(h.clearance.listUsernamesWithConfirmedProjectClearance).not.toHaveBeenCalled();
    expect(h.clearance.canReadProjectCommunication).not.toHaveBeenCalled();
    expect(h.events.emit).not.toHaveBeenCalled();
  });
});

describe('порт комнат проектов — только «Стол связи» (находка Я7 аудита)', () => {
  it('[apps.capital-rooms.keeper.break.01] другой пакет получает отказ с кодом, комната проекта не трогается', async () => {
    const h = harness();
    await expect(h.remote.call('@voskhod/ku', 'roomAssigned', [{ projectHash: HASH, roomId: '!room:matrix.example' }])).rejects.toMatchObject({
      code: 'APPS_CATALOG_PROXY_CAPITAL_ROOMS_NOT_KEEPER',
    });
    await expect(h.remote.call('@voskhod/ku', 'listUsernamesWithConfirmedProjectClearance', [HASH])).rejects.toMatchObject({
      code: 'APPS_CATALOG_PROXY_CAPITAL_ROOMS_NOT_KEEPER',
    });
  });
});
