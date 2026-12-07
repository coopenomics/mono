/**
 * Общий слой приложения каталога (04.12.2026, 487-50): отказ с кодом, права
 * операций, сигнал ленты изменений. Слой заменил копии `backend/src/platform/`
 * в каждом приложении — расхождение копий давало отказы без кода.
 */
import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { SetMetadata } from '@nestjs/common';
import { GraphQLError } from 'graphql';
import { registerMessages } from '@coopenomics/i18n/server';
import { AppError, DomainError } from './app-error';
import { APP_LOGGER } from './app-logger';
import { hasRight, memberRolesOf, RightsGuard, RequireRight, SELF, type RightsTable } from './app-rights';
import { changeOf } from '../database/live-changes.plugin';
import { AppDatabaseModule, APP_PG_POOL } from '../database/app-database.module';
import { KYSELY } from '../database/kysely';
import { LIVE_FEED_PORT } from '../ports/extension-ports.module';

registerMessages('ru', { errors: { SPEC_DENIED: 'Нет прав', SPEC_LIMIT: 'Не больше {max}' } }, 'extension:spec');

const table: RightsTable = {
  participant: { Card: ['read:own'], Doc: ['generate:own'] },
  council: { Doc: ['generate:all'], Room: ['read'] },
  chairman: { Room: ['manage'] },
};

const active = (role: string, username = 'ant') => ({ username, role, status: 'active' });

describe('AppError — отказ приложения с кодом', () => {
  it('[apps.platform.error.happy.01] код, параметры и статус лежат в extensions, текст — из словаря', () => {
    const error = AppError.badRequest('SPEC_LIMIT', { max: 5 });
    expect(error).toBeInstanceOf(GraphQLError);
    expect(error.message).toBe('Не больше 5');
    expect(error.extensions).toEqual({ code: 'SPEC_LIMIT', params: { max: 5 }, status: 400 });
  });

  it('[apps.platform.error.side.01] статусы фабрик: 401, 403, 404, 409, 500, 503', () => {
    expect(
      [AppError.unauthorized, AppError.forbidden, AppError.notFound, AppError.conflict, AppError.internal, AppError.serviceUnavailable].map(
        (make) => make('SPEC_DENIED').status,
      ),
    ).toEqual([401, 403, 404, 409, 500, 503]);
  });

  it('[apps.platform.error.side.02] DomainError — то же имя класса для перенесённого из ядра кода', () => {
    expect(DomainError).toBe(AppError);
    expect(DomainError.forbidden('SPEC_DENIED').extensions.code).toBe('SPEC_DENIED');
  });
});

describe('Журнал под портом ядра', () => {
  it('[apps.platform.logger.happy.01] токен журнала совпадает с LOGGER_PORT innercoop', () => {
    expect(APP_LOGGER).toBe(Symbol.for('Innercoop.CorePort.Logger'));
  });
});

describe('Права операций', () => {
  it('[apps.platform.rights.happy.01] роли пайщика: принятый, совет, председатель', () => {
    expect(memberRolesOf({ role: 'user', status: 'active' })).toEqual(['participant']);
    expect(memberRolesOf({ role: 'member', status: 'active' })).toEqual(['participant', 'council']);
    expect(memberRolesOf({ role: 'chairman', status: 'blocked' })).toEqual(['council', 'chairman']);
  });

  it('[apps.platform.rights.break.01] кандидат без статуса active прав пайщика не получает', () => {
    expect(hasRight(table, { username: 'ant', role: 'user', status: 'pending' }, { resource: 'Card', actions: ['read:own'], self: true })).toBe(false);
  });

  it('[apps.platform.rights.happy.02] охват «своё» с SELF подтверждён самой операцией', () => {
    expect(hasRight(table, active('user'), { resource: 'Card', actions: ['read:own'], self: true })).toBe(true);
  });

  it('[apps.platform.rights.break.02] охват «своё» без источника не подтверждается', () => {
    expect(hasRight(table, active('user'), { resource: 'Card', actions: ['read:own'] })).toBe(false);
  });

  it('[apps.platform.rights.side.01] источник по пути в аргументах: своё — да, чужое — нет, совету — :all', () => {
    const requirement = { resource: 'Doc', actions: ['generate:own', 'generate:all'], owner: 'data.username' };
    expect(hasRight(table, active('user'), requirement, { data: { username: 'ant' } })).toBe(true);
    expect(hasRight(table, active('user'), requirement, { data: { username: 'bee' } })).toBe(false);
    expect(hasRight(table, active('member'), requirement, { data: { username: 'bee' } })).toBe(true);
  });

  it('[apps.platform.rights.side.02] таблица без строки роли — нет прав, а не падение', () => {
    expect(hasRight({ chairman: { Room: ['manage'] } }, active('user'), { resource: 'Room', actions: ['manage'] })).toBe(false);
    expect(hasRight(table, active('chairman'), { resource: 'Room', actions: ['manage'] })).toBe(true);
  });

  it('[apps.platform.rights.break.03] гард отказывает кодом приложения со статусом 403', () => {
    class Resolver {
      @RequireRight('Room', 'manage')
      manage(): void {}
      @RequireRight('Card', 'read:own', SELF)
      card(): void {}
      open(): void {}
    }
    const guard = new RightsGuard(new Reflector(), { table, deniedCode: 'SPEC_DENIED' });
    const contextOf = (handler: () => void, user?: object, owner: object = Resolver) =>
      ({ getType: () => 'http', getHandler: () => handler, getClass: () => owner, switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;

    expect(guard.canActivate(contextOf(Resolver.prototype.open))).toBe(true);
    expect(guard.canActivate(contextOf(Resolver.prototype.card, active('user')))).toBe(true);
    let refusal: unknown;
    try {
      guard.canActivate(contextOf(Resolver.prototype.manage, active('member')));
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(AppError);
    expect((refusal as AppError).extensions).toMatchObject({ code: 'SPEC_DENIED', status: 403 });
    expect(() => guard.canActivate(contextOf(Resolver.prototype.manage))).toThrow(AppError);
  });
});

describe('Право на классе резолвера', () => {
  it('[apps.platform.rights.side.03] требование класса действует на все операции, метод его переопределяет', () => {
    @RequireRight('Room', 'manage')
    class ChairmanOnly {
      list(): void {}
      @RequireRight('Room', 'read')
      read(): void {}
    }
    const guard = new RightsGuard(new Reflector(), { table, deniedCode: 'SPEC_DENIED' });
    const contextOf = (handler: () => void, user: object) =>
      ({ getType: () => 'http', getHandler: () => handler, getClass: () => ChairmanOnly, switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;

    expect(() => guard.canActivate(contextOf(ChairmanOnly.prototype.list, active('member')))).toThrow(AppError);
    expect(guard.canActivate(contextOf(ChairmanOnly.prototype.list, active('chairman')))).toBe(true);
    expect(guard.canActivate(contextOf(ChairmanOnly.prototype.read, active('member')))).toBe(true);
  });
});

describe('Декоратор права чужой библиотеки (находка Б5 аудита каталога)', () => {
  it('[apps.platform.rights.break.05] право, объявленное декоратором каркаса ядра, под гардом SDK даёт отказ, а не пропуск', () => {
    class Mixed {
      @SetMetadata('required_right', { resource: 'Room', action: 'manage' })
      kitDecorated(): void {}
    }
    const guard = new RightsGuard(new Reflector(), { table, deniedCode: 'SPEC_DENIED' });
    const context = { getType: () => 'http', getHandler: () => Mixed.prototype.kitDecorated, getClass: () => Mixed, switchToHttp: () => ({ getRequest: () => ({ user: active('chairman') }) }) } as never;
    expect(() => guard.canActivate(context)).toThrow(AppError);
  });
});

describe('Сигнал ленты изменений о строке', () => {
  it('[apps.platform.live.happy.01] ключ и владелец строки — адресат сигнала', () => {
    expect(changeOf({ table: 't', ownerField: 'username' }, { id: 7, username: 'ant' })).toEqual({ table: 't', key: '7', owners: ['ant'] });
  });

  it('[apps.platform.live.side.01] таблица совета — сигнал только совету, без ключа у строки без id', () => {
    expect(changeOf({ table: 't', staffOnly: true }, { name: 'x' })).toEqual({ table: 't', staffOnly: true });
  });
});

describe('База приложения', () => {
  const kyselyOf = (module: ReturnType<typeof AppDatabaseModule.forRoot>) =>
    module.providers?.find((p) => (p as { provide?: unknown }).provide === KYSELY) as { inject?: unknown[] };

  it('[apps.platform.database.happy.01] без таблиц ленты — соединение без порта liveFeed', () => {
    const module = AppDatabaseModule.forRoot();
    expect(module.global).toBe(true);
    expect(module.exports).toEqual([KYSELY, APP_PG_POOL]);
    expect(kyselyOf(module).inject).toEqual([APP_PG_POOL]);
  });

  it('[apps.platform.database.side.01] таблицы ленты — соединение берёт порт liveFeed', () => {
    const module = AppDatabaseModule.forRoot({ liveTables: [{ table: 't', ownerField: 'username' }] });
    expect(kyselyOf(module).inject).toEqual([APP_PG_POOL, LIVE_FEED_PORT]);
  });

  it('[apps.platform.database.side.02] таблицы поиском по имени — тоже с портом liveFeed; пустой список — без него', () => {
    expect(kyselyOf(AppDatabaseModule.forRoot({ liveTables: () => undefined })).inject).toEqual([APP_PG_POOL, LIVE_FEED_PORT]);
    expect(kyselyOf(AppDatabaseModule.forRoot({ liveTables: [] })).inject).toEqual([APP_PG_POOL]);
  });
});
