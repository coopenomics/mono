/**
 * Подписка на ленту изменений цепи: какие каналы получает пайщик.
 *
 * Инварианты:
 *   - каналы выбирает сервер по праву пайщика, клиент выбрать чужие не может;
 *   - личная таблица: пайщику — только его строки, персоналу — все строки;
 *   - служебная таблица — только персоналу, остальным канала нет;
 *   - необъявленная таблица, чужой кооператив, соединение без пайщика — отказ;
 *   - без перечня таблиц — все таблицы ленты, в том числе таблицы приложений
 *     каталога общим каналом приложений той же видимости.
 */
jest.mock('~/config/config', () => ({
  __esModule: true,
  default: { ...jest.requireActual('~/config/config').default, coopname: 'voskhod' },
}));

import { ForbiddenException } from '@nestjs/common';
import { ChainChangesResolver } from '~/application/chain-changes/resolvers/chain-changes.resolver';
import {
  chainChangesAppsOwnerTopic,
  chainChangesAppsStaffTopic,
  chainChangesAppsTopic,
  chainChangesStaffTopic,
  chainChangesOwnerTopic,
  chainChangesTopic,
} from '~/infrastructure/blockchain/chain-changes.service';

const TABLES = [
  { code: 'capital', table: 'projects' },
  { code: 'capital', table: 'contributors', owner_field: 'username' },
  { code: 'edubridge', table: 'edubridge_access_tasks', staff_only: true },
];
const STAFF: Record<string, string[]> = { edubridge: ['eduadmin'] };

function build() {
  const feed = {
    declared: jest.fn(() => TABLES),
    tableOf: jest.fn((code: string, table: string) => TABLES.find((t) => t.code === code && t.table === table)),
    isStaff: jest.fn(
      (code: string, user: { username?: string; role?: string }) =>
        ['chairman', 'member'].includes(String(user.role)) || Boolean(STAFF[code]?.includes(String(user.username)))
    ),
  } as any;
  const iterator = {} as AsyncIterator<unknown>;
  const pubSub = { asyncIterator: jest.fn().mockReturnValue(iterator) } as any;
  return { resolver: new ChainChangesResolver(feed, pubSub), pubSub, iterator };
}

const input = (tables?: { code: string; table: string }[]) => ({ coopname: 'voskhod', tables }) as any;

describe('ChainChangesResolver.chainChanges', () => {
  it('пайщик: открытая таблица — общий канал, личная — только свои строки', () => {
    const { resolver, pubSub, iterator } = build();

    const result = resolver.chainChanges({ username: 'ant', role: 'user' }, input());

    expect(pubSub.asyncIterator).toHaveBeenCalledWith([
      chainChangesTopic('voskhod', 'capital', 'projects'),
      chainChangesOwnerTopic('voskhod', 'capital', 'contributors', 'ant'),
      chainChangesAppsTopic('voskhod'),
      chainChangesAppsOwnerTopic('voskhod', 'ant'),
    ]);
    expect(result).toBe(iterator);
  });

  // 04.12.2026 (487-46): стол подписывается без перечня, а таблицы приложений
  // ядро не объявляет — сигналы «Стола заказов» до стола и рамки не доходили.
  it('без перечня: пайщику — общий и свой каналы приложений, совету — ещё служебный', () => {
    const member = build();
    member.resolver.chainChanges({ username: 'ant', role: 'user' }, input());
    const memberTopics = member.pubSub.asyncIterator.mock.calls[0][0] as string[];
    expect(memberTopics).toEqual(expect.arrayContaining([chainChangesAppsTopic('voskhod'), chainChangesAppsOwnerTopic('voskhod', 'ant')]));
    expect(memberTopics).not.toContain(chainChangesAppsStaffTopic('voskhod'));

    const chairman = build();
    chairman.resolver.chainChanges({ username: 'chair', role: 'chairman' }, input([]));
    expect(chairman.pubSub.asyncIterator.mock.calls[0][0]).toEqual(
      expect.arrayContaining([
        chainChangesAppsTopic('voskhod'),
        chainChangesAppsOwnerTopic('voskhod', 'chair'),
        chainChangesAppsStaffTopic('voskhod'),
      ])
    );
  });

  it('перечень таблиц: общих каналов приложений нет — только названные таблицы', () => {
    const { resolver, pubSub } = build();

    resolver.chainChanges({ username: 'ant', role: 'user' }, input([{ code: '@voskhod/marketplace', table: 'marketplace_order' }]));

    expect(pubSub.asyncIterator).toHaveBeenCalledWith([
      chainChangesTopic('voskhod', '@voskhod/marketplace', 'marketplace_order'),
      chainChangesOwnerTopic('voskhod', '@voskhod/marketplace', 'marketplace_order', 'ant'),
    ]);
  });

  it('пайщик вне совета без перечня служебного канала приложений не получает, даже назначенный персоналом расширения', () => {
    const { resolver, pubSub } = build();

    resolver.chainChanges({ username: 'eduadmin', role: 'user' }, input());

    const topics = pubSub.asyncIterator.mock.calls[0][0] as string[];
    expect(topics).toContain(chainChangesStaffTopic('voskhod', 'edubridge', 'edubridge_access_tasks'));
    expect(topics).not.toContain(chainChangesAppsStaffTopic('voskhod'));
    expect(topics).not.toContain(chainChangesAppsOwnerTopic('voskhod', 'ant'));
  });

  it('председатель и член совета: личная таблица — все строки', () => {
    for (const role of ['chairman', 'member']) {
      const { resolver, pubSub } = build();

      resolver.chainChanges({ username: 'boss', role }, input([{ code: 'capital', table: 'contributors' }]));

      expect(pubSub.asyncIterator).toHaveBeenCalledWith([chainChangesStaffTopic('voskhod', 'capital', 'contributors')]);
    }
  });

  it('перечень таблиц сужает каналы', () => {
    const { resolver, pubSub } = build();

    resolver.chainChanges({ username: 'ant', role: 'user' }, input([{ code: 'capital', table: 'projects' }]));

    expect(pubSub.asyncIterator).toHaveBeenCalledWith([chainChangesTopic('voskhod', 'capital', 'projects')]);
  });

  it('необъявленная таблица — отказ', () => {
    const { resolver, pubSub } = build();

    expect(() =>
      resolver.chainChanges({ username: 'ant', role: 'user' }, input([{ code: 'capital', table: 'secrets' }]))
    ).toThrow(ForbiddenException);
    expect(pubSub.asyncIterator).not.toHaveBeenCalled();
  });

  it('чужой кооператив и соединение без пайщика — отказ', () => {
    const { resolver } = build();

    expect(() => resolver.chainChanges({ username: 'ant', role: 'user' }, { coopname: 'other' } as any)).toThrow(
      ForbiddenException
    );
    expect(() => resolver.chainChanges({}, input())).toThrow(ForbiddenException);
  });

  it('служебная таблица: персоналу расширения — канал, пайщику — нет', () => {
    const tables = [{ code: 'edubridge', table: 'edubridge_access_tasks' }];
    const admin = build();
    admin.resolver.chainChanges({ username: 'eduadmin', role: 'user' }, input(tables));
    expect(admin.pubSub.asyncIterator).toHaveBeenCalledWith([chainChangesStaffTopic('voskhod', 'edubridge', 'edubridge_access_tasks')]);

    const member = build();
    member.resolver.chainChanges({ username: 'ant', role: 'user' }, input(tables));
    expect(member.pubSub.asyncIterator).toHaveBeenCalledWith([]);
  });

  // 30.11.2026 (487-39): таблицы приложений каталога в их собственных базах.
  it('таблица приложения: пайщику — общий и свой каналы, председателю — ещё служебный; объявлять таблицу не требуется', () => {
    const tables = [{ code: '@voskhod/greetings', table: 'greetings_templates' }];
    const member = build();
    member.resolver.chainChanges({ username: 'ant', role: 'user' }, input(tables));
    expect(member.pubSub.asyncIterator).toHaveBeenCalledWith([
      chainChangesTopic('voskhod', '@voskhod/greetings', 'greetings_templates'),
      chainChangesOwnerTopic('voskhod', '@voskhod/greetings', 'greetings_templates', 'ant'),
    ]);

    const chairman = build();
    chairman.resolver.chainChanges({ username: 'chair', role: 'chairman' }, input(tables));
    expect(chairman.pubSub.asyncIterator).toHaveBeenCalledWith([
      chainChangesTopic('voskhod', '@voskhod/greetings', 'greetings_templates'),
      chainChangesOwnerTopic('voskhod', '@voskhod/greetings', 'greetings_templates', 'chair'),
      chainChangesStaffTopic('voskhod', '@voskhod/greetings', 'greetings_templates'),
    ]);
  });

  it('таблица под кодом не пакета либо с именем вне формата — отказ, как необъявленная', () => {
    for (const tables of [[{ code: 'greetings', table: 'greetings_templates' }], [{ code: '@voskhod/greetings', table: 'Bad Name' }]]) {
      const { resolver } = build();
      expect(() => resolver.chainChanges({ username: 'ant', role: 'user' }, input(tables))).toThrow(ForbiddenException);
    }
  });
});
