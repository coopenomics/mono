/**
 * Проверка входа и отказы приложения каталога (05.12.2026). В ядре их держали
 * глобальный `ValidationPipe` и фильтр контроллера; в контейнере приложения не
 * было ни того, ни другого — декораторы DTO не выполнялись, отказ ядра по
 * порту доходил до стола как `INTERNAL_SERVER_ERROR`.
 */
import 'reflect-metadata';
import { ForbiddenException, HttpException, UnauthorizedException, type ArgumentsHost } from '@nestjs/common';
import { APP_FILTER, APP_PIPE, BaseExceptionFilter } from '@nestjs/core';
import { GraphQLError } from 'graphql';
import { IsString, MaxLength, Min } from 'class-validator';
import { registerMessages } from '@coopenomics/i18n/server';
import { AppError } from './app-error';
import { AppPlatformModule } from './app-platform.module';
import { AppRefusalFilter, appValidationPipe, refusalOf, validationPackagesPresent } from './app-refusals';
import { CorePortError } from '../ports/core-ports.client';

registerMessages('ru', { errors: { SPEC_REFUSED: 'Отказ {what}' } }, 'extension:spec-refusals');

/** Отказ каркаса расширений: исключение Nest с кодом и параметрами, как `DomainError` extension-kit. */
class KitRefusal extends HttpException {
  constructor(
    readonly code: string,
    readonly params: Record<string, unknown>,
    status: number,
  ) {
    super({ code, params }, status);
  }
}

class NameInput {
  @IsString()
  @MaxLength(5)
  name!: string;

  @Min(1)
  limit!: number;
}

function httpHost(reply: { status: jest.Mock; json: jest.Mock }): ArgumentsHost {
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getResponse: () => reply }),
  } as unknown as ArgumentsHost;
}

function replyStub() {
  const reply = { status: jest.fn(), json: jest.fn() };
  reply.status.mockReturnValue(reply);
  return reply;
}

describe('отказы приложения — код, параметры и статус, как у ядра', () => {
  it('[apps.platform.refusal.happy.01] отказ ядра по порту доходит со своим кодом, параметрами и статусом; ядро не ответило — статус 503', () => {
    const refusal = refusalOf(new CorePortError(409, 'DOCUMENT_ALREADY_SIGNED', 'Документ уже подписан', { hash: 'AB' }));
    expect(refusal?.message).toBe('Документ уже подписан');
    expect(refusal?.extensions).toEqual({ code: 'DOCUMENT_ALREADY_SIGNED', params: { hash: 'AB' }, status: 409 });
    expect(refusalOf(new CorePortError(0, 'CORE_UNREACHABLE', 'ядро не ответило'))?.extensions).toMatchObject({ status: 503 });
  });

  it('[apps.platform.refusal.happy.02] отказ каркаса с кодом: текст из словаря, без словаря — текст из параметров', () => {
    const known = refusalOf(new KitRefusal('SPEC_REFUSED', { what: 'поставщику' }, 403));
    expect(known?.message).toBe('Отказ поставщику');
    expect(known?.extensions).toEqual({ code: 'SPEC_REFUSED', params: { what: 'поставщику' }, status: 403 });
    expect(refusalOf(new KitRefusal('SPEC_UNKNOWN_CODE', { message: 'Пояснение отказа' }, 400))?.message).toBe('Пояснение отказа');
  });

  it('[apps.platform.refusal.side.01] свой отказ приложения (AppError) не меняется; нет входа и нет прав — код равен статусу, как у ядра', () => {
    const own = AppError.forbidden('SPEC_REFUSED', { what: 'всем' });
    expect(refusalOf(own)).toBe(own);
    expect(refusalOf(new UnauthorizedException())?.extensions).toEqual({ code: 401, status: 401 });
    expect(refusalOf(new ForbiddenException())?.extensions).toEqual({ code: 403, status: 403 });
  });

  it('[apps.platform.refusal.side.02] значение не разобралось как тип колонки базы — неверный ввод 400, а не сбой', () => {
    const pg = Object.assign(new Error('invalid input syntax for type uuid'), { code: '22P02' });
    expect(refusalOf(pg)?.extensions).toEqual({ code: 'COMMON_INVALID_VALUE_FORMAT', params: {}, status: 400 });
  });

  it('[apps.platform.refusal.break.01] сбой кода без признаков отказа фильтр не подменяет: его оформляет Apollo', () => {
    expect(refusalOf(new Error('сбой'))).toBeNull();
    const host = { getType: () => 'graphql' } as unknown as ArgumentsHost;
    const failure = new Error('сбой');
    expect(new AppRefusalFilter().catch(failure, host)).toBe(failure);
  });

  it('[apps.platform.refusal.happy.03] публичный адрес: отказ с кодом — статус отказа и тело { statusCode, code, params, message }', () => {
    const reply = replyStub();
    new AppRefusalFilter().catch(AppError.forbidden('SPEC_REFUSED', { what: 'сети' }), httpHost(reply));
    expect(reply.status).toHaveBeenCalledWith(403);
    expect(reply.json).toHaveBeenCalledWith({ statusCode: 403, code: 'SPEC_REFUSED', params: { what: 'сети' }, message: 'Отказ сети' });
  });

  it('[apps.platform.refusal.side.03] публичный адрес: исключение Nest без кода Nest оформляет сам, как раньше', () => {
    const base = jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockReturnValue(undefined);
    const reply = replyStub();
    const notFound = new HttpException('Not Found', 404);
    new AppRefusalFilter().catch(notFound, httpHost(reply));
    expect(base).toHaveBeenCalledWith(notFound, expect.anything());
    expect(reply.status).not.toHaveBeenCalled();
    base.mockRestore();
  });
});

describe('проверка входа — настройки ядра', () => {
  const pipe = appValidationPipe();
  const meta = { type: 'body' as const, metatype: NameInput };

  it('[apps.platform.validation.happy.01] вход по правилам DTO проходит', async () => {
    await expect(pipe.transform({ name: 'Хлеб', limit: 10 }, meta)).resolves.toMatchObject({ name: 'Хлеб', limit: 10 });
  });

  it('[apps.platform.validation.break.01] вход против правил DTO — отказ 422 с перечнем замечаний, как у ядра', async () => {
    const error = await pipe.transform({ name: 'Слишком длинно', limit: 0 }, meta).catch((e: unknown) => e);
    const refusal = refusalOf(error);
    expect(refusal).toBeInstanceOf(GraphQLError);
    expect(refusal?.extensions).toEqual({ code: 422, status: 422 });
    expect(refusal?.message).toContain('name');
    expect(refusal?.message).toContain('limit');
  });

  it('[apps.platform.validation.side.01] лишнее поле не отбрасывается и не отклоняется — как у ядра (whitelist выключен)', async () => {
    await expect(pipe.transform({ name: 'Хлеб', limit: 1, extra: 'x' }, meta)).resolves.toMatchObject({ extra: 'x' });
  });

  it('[apps.platform.validation.happy.02] общий слой подключает проверку входа и фильтр отказов сам', () => {
    const providers = AppPlatformModule.forRoot({ name: 'spec' }).providers as Array<{ provide?: unknown }>;
    expect(providers.map((p) => p.provide)).toEqual(expect.arrayContaining([APP_PIPE, APP_FILTER]));
  });

  it('[apps.platform.validation.side.02] приложение без class-validator: проверка входа не подключается, фильтр отказов подключается, модуль создаётся', () => {
    const missing = (id: string): string => {
      throw new Error(`Cannot find module '${id}'`);
    };
    expect(validationPackagesPresent(missing)).toBe(false);
    expect(validationPackagesPresent()).toBe(true);
    const providers = AppPlatformModule.forRoot({ name: 'spec' }, false).providers as Array<{ provide?: unknown }>;
    const provided = providers.map((p) => p.provide);
    expect(provided).not.toContain(APP_PIPE);
    expect(provided).toContain(APP_FILTER);
  });
});
