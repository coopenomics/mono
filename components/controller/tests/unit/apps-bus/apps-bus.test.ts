// parser2 — ESM-пакет; потребителю цепи в модульном тесте он не нужен.
jest.mock('@coopenomics/parser2', () => ({ ParserClient: class {} }), { virtual: true });

/**
 * Шина событий узла для приложений каталога (487-42, решение владельца
 * 30.11.2026): ядро — единственный издатель, событие идёт в шину после
 * обработки ядром и не теряется при падении ядра.
 */
import { config } from '~/config';
import { BlockchainConsumerService } from '~/infrastructure/blockchain/blockchain-consumer.service';
import { AppsBusOutboxService } from '~/infrastructure/apps-bus/apps-bus-outbox.service';
import { AppsBusCoreEventsService, APPS_BUS_CORE_EVENTS } from '~/infrastructure/apps-bus/apps-bus-core-events.service';
import { APPS_BUS_FORK_EVENT, AppsBusTopic, appsBusStream } from '~/infrastructure/apps-bus/apps-bus.types';
import { recordingKysely } from '../helpers/kysely-recorder';

const enabled = config.apps_bus.enabled;
beforeEach(() => {
  config.apps_bus.enabled = true;
});
afterAll(() => {
  config.apps_bus.enabled = enabled;
});

/** Потребитель цепи с записью порядка вызовов: `calls` — общий журнал шагов. */
function consumerHarness() {
  const calls: string[] = [];
  const bus = {
    stage: jest.fn(async (_event: { eventId: string }) => void calls.push('bus.stage')),
    release: jest.fn(async () => void calls.push('bus.release')),
    emit: jest.fn(async (event: { type: string }) => void calls.push(`bus.emit:${event.type}`)),
    dropStagedAfterBlock: jest.fn(async () => void calls.push('bus.dropStaged')),
  };
  const parser = {
    saveFork: jest.fn(async () => void calls.push('saveFork')),
    saveDelta: jest.fn(async () => void calls.push('saveDelta')),
    saveAction: jest.fn(async () => void calls.push('saveAction')),
    isEventApplied: jest.fn(async () => false),
    markEventApplied: jest.fn(async () => void calls.push('markApplied')),
    deleteDedupAfterBlock: jest.fn(async () => 0),
  };
  const events = {
    emit: jest.fn(() => void calls.push('listeners.action')),
    emitAsyncWithTimeout: jest.fn(async () => {
      calls.push('listeners.delta');
      return true;
    }),
  };
  const gate: { queued: Array<() => void>; enqueue: jest.Mock; onFork: jest.Mock; setActive: jest.Mock; onBlockSeen: jest.Mock } = {
    queued: [],
    enqueue: jest.fn((_block: number, release: () => void) => void gate.queued.push(release)),
    onFork: jest.fn(() => void calls.push('gate.onFork')),
    setActive: jest.fn(),
    onBlockSeen: jest.fn(),
  };
  const fork = { runAll: jest.fn(async () => void calls.push('rollback')), size: jest.fn(() => 0) };
  const logger = { setContext: jest.fn(), log: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const service = new BlockchainConsumerService(
    logger as any,
    events as any,
    parser as any,
    fork as any,
    { wake: jest.fn(() => void calls.push('wake')) } as any,
    gate as any,
    null,
    bus as any
  );
  return { service, calls, bus, parser, gate };
}

const delta = () =>
  ({ code: 'soviet', table: 'decisions', primary_key: '7', value: { coopname: config.coopname }, scope: config.coopname, block_num: 100, present: true }) as any;

const action = () =>
  ({ account: 'soviet', name: 'createagenda', receiver: 'soviet', data: { coopname: config.coopname }, block_num: 100, global_sequence: 5 }) as any;

describe('потребитель цепи пишет события в шину приложений', () => {
  it('happy: дельта сохраняется для шины ДО отметки «обработано» и выпускается ПОСЛЕ слушателей ядра', async () => {
    const h = consumerHarness();
    await (h.service as any).processDeltaDelayed(delta());
    expect(h.calls).toEqual(['saveDelta', 'bus.stage', 'markApplied', 'listeners.delta', 'wake', 'bus.release']);
    expect(h.bus.stage).toHaveBeenCalledWith(
      expect.objectContaining({ topic: AppsBusTopic.CHAIN, type: 'delta::soviet::decisions', blockNum: 100, subject: 'soviet::decisions#7' })
    );
    // Выпускается то же событие, что сохранено.
    expect(h.bus.release).toHaveBeenCalledWith(h.bus.stage.mock.calls[0][0].eventId);
  });

  it('happy: действие выпускается в шину только при разборе блока — вместе со слушателями ядра', async () => {
    const h = consumerHarness();
    await (h.service as any).processActionDelayed(action());
    expect(h.calls).toEqual(['saveAction', 'bus.stage', 'markApplied']);
    expect(h.bus.release).not.toHaveBeenCalled();
    h.gate.queued[0]();
    expect(h.calls.slice(-2)).toEqual(['listeners.action', 'bus.release']);
    expect(h.bus.stage.mock.calls[0][0]).toEqual(expect.objectContaining({ type: 'action::soviet::createagenda', blockNum: 100 }));
  });

  it('break: запись события для шины упала — событие не отмечено обработанным, parser2 доставит его снова', async () => {
    const h = consumerHarness();
    h.bus.stage.mockRejectedValueOnce(new Error('postgres недоступен'));
    await expect((h.service as any).processDeltaDelayed(delta())).rejects.toThrow('postgres недоступен');
    expect(h.parser.markEventApplied).not.toHaveBeenCalled();
    expect(h.bus.release).not.toHaveBeenCalled();
  });

  it('side: повтор уже обработанного события в шину не пишется', async () => {
    const h = consumerHarness();
    h.parser.isEventApplied.mockResolvedValue(true);
    await (h.service as any).processDeltaDelayed(delta());
    await (h.service as any).processActionDelayed(action());
    expect(h.bus.stage).not.toHaveBeenCalled();
  });

  it('side: событие чужого кооператива в шину не пишется', async () => {
    const h = consumerHarness();
    await (h.service as any).processDeltaDelayed({ ...delta(), value: { coopname: 'chuzhoy' }, scope: 'chuzhoy' });
    expect(h.bus.stage).not.toHaveBeenCalled();
  });

  it('happy: форк — подготовленные события отрезанных блоков стёрты, событие форка издаётся после отката ядра', async () => {
    const h = consumerHarness();
    await (h.service as any).processFork(90, 'chain:fork:90:abcd');
    expect(h.calls).toEqual(['gate.onFork', 'bus.dropStaged', 'rollback', 'saveFork', `bus.emit:${APPS_BUS_FORK_EVENT}`]);
    expect(h.bus.dropStagedAfterBlock).toHaveBeenCalledWith(90);
    expect(h.bus.emit).toHaveBeenCalledWith(
      expect.objectContaining({ topic: AppsBusTopic.CHAIN, eventId: 'chain:fork:90:abcd', blockNum: 90, data: { block_num: 90 } })
    );
  });

  it('break: откат ядра упал — событие форка приложениям не издаётся', async () => {
    const h = consumerHarness();
    (h.service as any).forkRegistry.runAll.mockRejectedValueOnce(new Error('откат не выполнен'));
    await expect((h.service as any).processFork(90, 'chain:fork:90:abcd')).rejects.toThrow('откат не выполнен');
    expect(h.bus.emit).not.toHaveBeenCalled();
  });
});

describe('таблица исходящих событий шины', () => {
  const event = { topic: AppsBusTopic.CHAIN, eventId: 'e1', type: 'delta::soviet::decisions', subject: 's', blockNum: 5, data: { a: 1 } };

  it('happy: сохранение не дублирует строку при повторе, выпуск назначает порядок издания и будит издателя', async () => {
    const { db, queries } = recordingKysely();
    const outbox = new AppsBusOutboxService(db as any);
    const woke = jest.fn();
    outbox.setReleaseListener(woke);
    await outbox.stage(event);
    await outbox.release('e1');
    expect(queries[0].sql).toContain('INSERT INTO "apps_bus_outbox"');
    expect(queries[0].sql).toContain('ON CONFLICT ("event_id") DO NOTHING');
    expect(queries[0].parameters).toEqual(['chain', 'e1', 'delta::soviet::decisions', 's', 5, '{"a":1}']);
    expect(queries[1].sql).toContain(`"seq" = nextval('apps_bus_outbox_seq')`);
    expect(queries[1].sql).toContain('"seq" IS NULL');
    expect(woke).toHaveBeenCalledTimes(1);
  });

  it('happy: записи идут одной очередью — порядок выпуска равен порядку вызовов без ожидания', async () => {
    const { db, queries } = recordingKysely();
    const outbox = new AppsBusOutboxService(db as any);
    const all = [outbox.release('a'), outbox.release('b'), outbox.release('c')];
    await Promise.all(all);
    expect(queries.map((q) => q.parameters[0])).toEqual(['a', 'b', 'c']);
  });

  it('side: форк стирает только подготовленные строки отрезанных блоков', async () => {
    const { db, queries } = recordingKysely();
    await new AppsBusOutboxService(db as any).dropStagedAfterBlock(90);
    expect(queries[0].sql).toContain('DELETE FROM "apps_bus_outbox" WHERE "seq" IS NULL AND "block_num" > $1');
    expect(queries[0].parameters).toEqual([90]);
  });

  it('side: застоявшиеся подготовленные строки выпускаются по порядку сохранения', async () => {
    const { db, queries } = recordingKysely([{ rows: [{ id: '3' }, { id: '4' }] }]);
    const outbox = new AppsBusOutboxService(db as any);
    expect(await outbox.releaseStale(1000)).toBe(2);
    expect(queries[0].sql).toContain('ORDER BY "id"');
    expect(queries.slice(1).map((q) => q.parameters[0])).toEqual(['3', '4']);
  });

  it('side: узел без приложений каталога — шина выключена, в базу ничего не пишется', async () => {
    config.apps_bus.enabled = false;
    const { db, queries } = recordingKysely();
    const outbox = new AppsBusOutboxService(db as any);
    await outbox.stage(event);
    await outbox.release('e1');
    await outbox.dropStagedAfterBlock(1);
    expect(await outbox.releaseStale(0)).toBe(0);
    expect(queries).toEqual([]);
  });

  it('break: сбой выпуска вызывающему не поднимается — событие сохранено и будет выпущено проверкой застоявшихся', async () => {
    const failing = { getExecutor: () => { throw new Error('postgres недоступен'); } };
    const outbox = new AppsBusOutboxService(failing as any);
    await expect(outbox.release('e1')).resolves.toBeUndefined();
    // Очередь после сбоя работает дальше.
    await expect(outbox.release('e2')).resolves.toBeUndefined();
  });
});

describe('события ядра в шине приложений', () => {
  const harness = () => {
    const outbox = { emit: jest.fn(async () => undefined) };
    return { outbox, service: new AppsBusCoreEventsService(outbox as any) };
  };

  it('happy: «профиль изменён» идёт в шину без даты рождения — личные данные отдаёт порт', async () => {
    const h = harness();
    await h.service.onProfileUpdated({ username: 'ant', account_type: 'individual' as any, birthdate: '1990-05-01' });
    const sent = (h.outbox.emit.mock.calls[0] as any[])[0];
    expect(sent).toEqual(
      expect.objectContaining({ topic: AppsBusTopic.CORE, type: 'participant::profile-updated', subject: 'ant', data: { username: 'ant', account_type: 'individual' } })
    );
    expect(JSON.stringify(sent)).not.toContain('1990-05-01');
    expect(sent.eventId).toMatch(/^core:participant::profile-updated:/);
  });

  it('happy: «пайщик вступил» и «роль назначена» идут в тему ядра; перечень открытых событий их содержит', async () => {
    const h = harness();
    await h.service.onRegistered({ username: 'ant', account_type: 'individual', braname: 'uchastok1', blagorost_offer_hash: 'HASH' } as any);
    await h.service.onRoleAssignmentChanged({ username: 'ant', extensionName: 'market', role: 'operator' } as any);
    const [registered, role] = h.outbox.emit.mock.calls.map((call) => (call as any[])[0]);
    expect(registered.data).toEqual({ username: 'ant', account_type: 'individual', braname: 'uchastok1' });
    expect(role.data).toEqual({ username: 'ant', extensionName: 'market', role: 'operator' });
    expect(APPS_BUS_CORE_EVENTS).toEqual([
      'participant::registered',
      'participant::profile-updated',
      'innercoop.role-assignment.changed',
      'capital.project.created',
      'chatcoop.capital_project_room.ensure_member',
      'onboarding.completed',
    ]);
  });

  it('happy: «проект Благороста создан» и «добавить пайщика в комнату проекта» идут в тему ядра для «Стола связи»', async () => {
    const h = harness();
    await h.service.onCapitalProjectCreated({ project_hash: 'a'.repeat(64), title: 'Сад' });
    await h.service.onCapitalProjectRoomEnsureMember({ username: 'ant', matrix_room_id: '!r:matrix.example' });
    const [created, ensure] = h.outbox.emit.mock.calls.map((call) => (call as any[])[0]);
    expect(created).toMatchObject({ type: 'capital.project.created', subject: 'a'.repeat(64), data: { project_hash: 'a'.repeat(64), title: 'Сад' } });
    expect(ensure).toMatchObject({ type: 'chatcoop.capital_project_room.ensure_member', subject: 'ant', data: { username: 'ant', matrix_room_id: '!r:matrix.example' } });
  });

  it('happy: «совет прошёл шаги подключения» идёт в тему ядра — «Стол заказов» в приложении отмечает согласие кооператива', async () => {
    const h = harness();
    await h.service.onOnboardingCompleted({ extension_name: 'market' });
    const sent = (h.outbox.emit.mock.calls[0] as any[])[0];
    expect(sent).toMatchObject({ topic: AppsBusTopic.CORE, type: 'onboarding.completed', subject: 'market', data: { extension_name: 'market' } });
  });

  it('break: сбой шины не роняет операцию ядра, которая объявила событие', async () => {
    const h = harness();
    h.outbox.emit.mockRejectedValueOnce(new Error('postgres недоступен'));
    await expect(h.service.onRegistered({ username: 'ant', account_type: 'individual' } as any)).resolves.toBeUndefined();
  });
});

describe('имя потока темы', () => {
  it('happy: поток — bus:<кооператив>:<тема>', () => {
    expect(appsBusStream('voskhod', AppsBusTopic.CHAIN)).toBe('bus:voskhod:chain');
    expect(appsBusStream('voskhod', AppsBusTopic.CORE)).toBe('bus:voskhod:core');
  });
});
