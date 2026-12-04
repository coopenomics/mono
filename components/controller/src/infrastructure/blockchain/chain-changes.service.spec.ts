/**
 * Лента изменений цепи: кому уходит сигнал об изменении строки.
 *
 * Инварианты:
 *   - только объявленные таблицы своего кооператива;
 *   - таблица, открытая всем, — общий канал;
 *   - личная таблица — канал владельца строки и канал персонала, не общий;
 *   - снятая строка личной таблицы владельца не называет — только персонал;
 *   - служебная таблица — только персоналу; таблица базы узла — с блоком 0;
 *   - персонал: совет всегда, плюс назначенные расширением.
 *   - в сигнале нет данных строки;
 *   - сбой шины разбор цепи не роняет;
 *   - сигнал приложения каталога — в каналы его таблицы и в общий канал
 *     приложений той же видимости (его слушает подписка стола без перечня).
 */
jest.mock('~/config', () => ({ config: { coopname: 'voskhod' } }));

import {
  ChainChangesService,
  chainChangesAppsOwnerTopic,
  chainChangesAppsStaffTopic,
  chainChangesAppsTopic,
  chainChangesStaffTopic,
  chainChangesOwnerTopic,
  chainChangesTopic,
} from './chain-changes.service';

const logger = { setContext: jest.fn(), warn: jest.fn() } as any;

function build() {
  const pubSub = { publish: jest.fn().mockResolvedValue(undefined) } as any;
  const service = new ChainChangesService(logger, pubSub);
  service.declareTables([
    { code: 'capital', table: 'projects' },
    { code: 'capital', table: 'contributors', owner_field: 'username' },
  ]);
  return { service, pubSub };
}

const delta = (over: Record<string, unknown> = {}) =>
  ({
    code: 'capital',
    table: 'projects',
    scope: 'voskhod',
    primary_key: '7',
    block_num: 500,
    present: true,
    value: { username: 'ant', secret: 'x' },
    ...over,
  }) as any;

describe('ChainChangesService', () => {
  afterEach(() => jest.clearAllMocks());

  it('таблица, открытая всем: сигнал в общий канал, без данных строки', async () => {
    const { service, pubSub } = build();

    await service.publish(delta());

    expect(pubSub.publish).toHaveBeenCalledTimes(1);
    expect(pubSub.publish).toHaveBeenCalledWith(chainChangesTopic('voskhod', 'capital', 'projects'), {
      chainChanges: { code: 'capital', table: 'projects', scope: 'voskhod', primary_key: '7', block_num: 500 },
    });
  });

  it('личная таблица: владельцу строки и персоналу, в общий канал — нет', async () => {
    const { service, pubSub } = build();

    await service.publish(delta({ table: 'contributors' }));

    const topics = pubSub.publish.mock.calls.map((c: unknown[]) => c[0]);
    expect(topics).toEqual([
      chainChangesOwnerTopic('voskhod', 'capital', 'contributors', 'ant'),
      chainChangesStaffTopic('voskhod', 'capital', 'contributors'),
    ]);
  });

  it('снятая строка личной таблицы владельца не называет — только персонал', async () => {
    const { service, pubSub } = build();

    await service.publish(delta({ table: 'contributors', present: false, value: undefined }));

    expect(pubSub.publish.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      chainChangesStaffTopic('voskhod', 'capital', 'contributors'),
    ]);
  });

  it('необъявленная таблица и чужой кооператив — тишина', async () => {
    const { service, pubSub } = build();

    await service.publish(delta({ table: 'secrets' }));
    await service.publish(delta({ scope: 'other' }));

    expect(pubSub.publish).not.toHaveBeenCalled();
  });

  it('принадлежность — по правилу потребителя цепи: coopname в строке и общий реестр шаблонов', async () => {
    const { service, pubSub } = build();
    service.declareTables([{ code: 'draft', table: 'drafts' }]);

    // Строка своего кооператива в чужой области — сигнал есть.
    await service.publish(delta({ scope: 'registrator', value: { coopname: 'voskhod' } }));
    // Реестр шаблонов платформы (область draft) принадлежит всем кооперативам.
    await service.publish(delta({ code: 'draft', table: 'drafts', scope: 'draft', value: { registry_id: 1 } }));
    // Строка чужого кооператива — тишина, даже в области своего.
    await service.publish(delta({ value: { coopname: 'other' } }));

    const tables = pubSub.publish.mock.calls.map(([, payload]: any) => payload.chainChanges.table);
    expect(tables).toEqual(['projects', 'drafts']);
  });

  it('кошельки пайщиков ядро объявляет само, как личную таблицу', () => {
    const { service } = build();

    expect(service.tableOf('ledger2', 'userwallets')).toEqual(
      expect.objectContaining({ owner_field: 'username' })
    );
  });

  it('сбой шины — предупреждение в журнал, разбор цепи не падает', async () => {
    const { service, pubSub } = build();
    pubSub.publish.mockRejectedValue(new Error('bus down'));

    await expect(service.publish(delta())).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('bus down'));
  });

  it('таблица базы узла: сигнал с блоком 0, владельцу строки и персоналу', async () => {
    const { service, pubSub } = build();
    service.declareLocalTables([{ code: 'edubridge', table: 'edubridge_lessons', owner_field: 'teacher_username' }]);

    await service.publishLocal('edubridge_lessons', '42', { teacher_username: 'teach', id: '42' });

    expect(pubSub.publish.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      chainChangesOwnerTopic('voskhod', 'edubridge', 'edubridge_lessons', 'teach'),
      chainChangesStaffTopic('voskhod', 'edubridge', 'edubridge_lessons'),
    ]);
    expect(pubSub.publish.mock.calls[0][1]).toEqual({
      chainChanges: { code: 'edubridge', table: 'edubridge_lessons', scope: 'voskhod', primary_key: '42', block_num: 0 },
    });
  });

  it('несколько владельцев строки (участники звонка): сигнал каждому и персоналу, повторы и пустые — отброшены', async () => {
    const { service, pubSub } = build();
    service.declareLocalTables([{ code: 'chatcoop', table: 'chatcoop_call_transcriptions', owner_field: 'participant_usernames' }]);

    await service.publishLocal('chatcoop_call_transcriptions', 't1', { participant_usernames: ['ann', 'bob', 'ann', ''] });

    expect(pubSub.publish.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      chainChangesOwnerTopic('voskhod', 'chatcoop', 'chatcoop_call_transcriptions', 'ann'),
      chainChangesOwnerTopic('voskhod', 'chatcoop', 'chatcoop_call_transcriptions', 'bob'),
      chainChangesStaffTopic('voskhod', 'chatcoop', 'chatcoop_call_transcriptions'),
    ]);
  });

  it('служебная таблица — только персоналу; необъявленная таблица базы — тишина', async () => {
    const { service, pubSub } = build();
    service.declareLocalTables([{ code: 'edubridge', table: 'edubridge_access_tasks', staff_only: true }]);

    await service.publishLocal('edubridge_access_tasks', '1', undefined);
    await service.publishLocal('edubridge_secrets', '1', undefined);

    expect(pubSub.publish.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      chainChangesStaffTopic('voskhod', 'edubridge', 'edubridge_access_tasks'),
    ]);
  });

  // 04.12.2026 (487-46): стол подписан без перечня таблиц, а таблиц приложений
  // ядро не объявляет — сигнал по ним шёл только в каналы таблицы, где его никто не слушал.
  it('сигнал приложения, открытый всем: канал таблицы под кодом пакета и общий канал приложений', async () => {
    const { service, pubSub } = build();

    await service.publishApp('@voskhod/marketplace', { table: 'marketplace_apl_reception', key: 'r1', staffOnly: false, owners: [] });

    expect(pubSub.publish.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      chainChangesTopic('voskhod', '@voskhod/marketplace', 'marketplace_apl_reception'),
      chainChangesAppsTopic('voskhod'),
    ]);
    expect(pubSub.publish.mock.calls[1][1]).toEqual({
      chainChanges: { code: '@voskhod/marketplace', table: 'marketplace_apl_reception', scope: 'voskhod', primary_key: 'r1', block_num: 0 },
    });
  });

  it('сигнал приложения по строкам владельцев: им и совету — и в каналах таблицы, и в общих; повторы отброшены', async () => {
    const { service, pubSub } = build();

    await service.publishApp('@voskhod/marketplace', { table: 'marketplace_cart', key: 'c1', staffOnly: false, owners: ['ann', 'bob', 'ann'] });

    expect(pubSub.publish.mock.calls.map((c: unknown[]) => c[0])).toEqual([
      chainChangesOwnerTopic('voskhod', '@voskhod/marketplace', 'marketplace_cart', 'ann'),
      chainChangesOwnerTopic('voskhod', '@voskhod/marketplace', 'marketplace_cart', 'bob'),
      chainChangesStaffTopic('voskhod', '@voskhod/marketplace', 'marketplace_cart'),
      chainChangesAppsOwnerTopic('voskhod', 'ann'),
      chainChangesAppsOwnerTopic('voskhod', 'bob'),
      chainChangesAppsStaffTopic('voskhod'),
    ]);
  });

  it('служебный сигнал приложения в общий канал приложений не попадает — только совету', async () => {
    const { service, pubSub } = build();

    await service.publishApp('@voskhod/greetings', { table: 'greetings_templates', key: '', staffOnly: true, owners: ['ann'] });

    const topics = pubSub.publish.mock.calls.map((c: unknown[]) => c[0]);
    expect(topics).toEqual([chainChangesStaffTopic('voskhod', '@voskhod/greetings', 'greetings_templates'), chainChangesAppsStaffTopic('voskhod')]);
    expect(topics).not.toContain(chainChangesAppsTopic('voskhod'));
    expect(topics).not.toContain(chainChangesAppsOwnerTopic('voskhod', 'ann'));
  });

  it('сбой шины на сигнале приложения — предупреждение в журнал, порт приложения не падает', async () => {
    const { service, pubSub } = build();
    pubSub.publish.mockRejectedValue(new Error('bus down'));

    await expect(service.publishApp('@voskhod/marketplace', { table: 'marketplace_order', key: '1', staffOnly: false, owners: [] })).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('@voskhod/marketplace::marketplace_order'));
  });

  it('персонал: совет всегда, назначенные расширением — только в своём расширении', () => {
    const { service } = build();
    service.setStaff('edubridge', ['admin1']);

    expect(service.isStaff('edubridge', { username: 'boss', role: 'chairman' })).toBe(true);
    expect(service.isStaff('edubridge', { username: 'm', role: 'member' })).toBe(true);
    expect(service.isStaff('edubridge', { username: 'admin1', role: 'user' })).toBe(true);
    expect(service.isStaff('capital', { username: 'admin1', role: 'user' })).toBe(false);
    expect(service.isStaff('edubridge', { username: 'ant', role: 'user' })).toBe(false);

    service.setStaff('edubridge', []);
    expect(service.isStaff('edubridge', { username: 'admin1', role: 'user' })).toBe(false);
  });
});
