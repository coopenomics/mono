/**
 * Порты, которые приложение даёт ядру и другим приложениям (01.12.2026).
 *
 * Посредник оркестратора вызывает приложение-поставщика по адресу
 * `POST /app-ports/:port/:method` с входящим токеном приложения
 * (`APP_PORTS_INBOUND_TOKEN`). Модуль сверяет токен, находит реализацию порта
 * и вызывает только перечисленные методы: имя метода берётся из адреса, и
 * без списка вызов дотянулся бы до любого метода объекта.
 *
 * Порт объявляется и в манифесте пакета (`coopenomics.provides`): без этого
 * посредник не знает, что приложение — поставщик.
 *
 * ```ts
 * AppPortsProviderModule.forRoot({
 *   inboundToken: cfg.appPortsInboundToken,
 *   ports: [{ port: 'organization-lookup', methods: ['countries', 'findByInn'], provider: LookupService }],
 * })
 * ```
 */
import {
  Body,
  Controller,
  type DynamicModule,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  Module,
  Param,
  Post,
  type Provider,
  type Type,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { timingSafeEqual } from 'node:crypto';

export interface AppPortProvision {
  /** Имя порта, как в манифесте (`coopenomics.provides`). */
  port: string;
  /** Методы, открытые посреднику. */
  methods: readonly string[];
  /**
   * Класс реализации. Он остаётся провайдером своего модуля приложения со
   * всеми зависимостями; модуль находит его по классу во всём приложении.
   */
  provider: Type<object>;
}

export interface AppPortsProviderOptions {
  /** Входящий токен приложения (`APP_PORTS_INBOUND_TOKEN`); не задан — порты закрыты. */
  inboundToken?: string;
  ports: AppPortProvision[];
}

/** Отказ реализации порта, который посредник передаст вызывающему с кодом. */
export class AppPortRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly params: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'AppPortRefusal';
  }
}

const APP_PORTS_PROVIDER_OPTIONS = Symbol('ExtensionSdk.AppPortsProviderOptions');

function sameToken(presented: string, expected: string): boolean {
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Controller('app-ports')
export class AppPortsProviderController {
  constructor(
    @Inject(APP_PORTS_PROVIDER_OPTIONS) private readonly options: AppPortsProviderOptions,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
  ) {}

  @Post(':port/:method')
  @HttpCode(200)
  async call(
    @Param('port') port: string,
    @Param('method') method: string,
    @Body() body: { args?: unknown },
    @Headers('authorization') authorization?: string,
  ): Promise<{ result: unknown }> {
    const expected = this.options.inboundToken;
    const presented = (authorization ?? '').replace(/^Bearer\s+/i, '');
    if (!expected || !presented || !sameToken(presented, expected)) {
      throw refusal(new AppPortRefusal(401, 'APP_PORT_UNAUTHORIZED', 'вызов порта не от посредника узла'));
    }
    const provision = this.options.ports.find((p) => p.port === port);
    if (!provision || !provision.methods.includes(method)) {
      throw refusal(new AppPortRefusal(404, 'APP_PORT_METHOD_UNKNOWN', `приложение не даёт ${port}.${method}`));
    }
    const impl = this.moduleRef.get(provision.provider, { strict: false }) as Record<string, unknown>;
    const fn = impl[method];
    if (typeof fn !== 'function') {
      throw refusal(new AppPortRefusal(404, 'APP_PORT_METHOD_UNKNOWN', `приложение не даёт ${port}.${method}`));
    }
    const args = Array.isArray(body?.args) ? body.args : [];
    try {
      return { result: (await (fn as (...a: unknown[]) => unknown).apply(impl, args)) ?? null };
    } catch (e) {
      throw refusal(e);
    }
  }
}

/** Отказ — телом `{ code, message, params }`, как отказы портов ядра. */
function refusal(e: unknown): HttpException {
  if (e instanceof AppPortRefusal) return new HttpException({ code: e.code, message: e.message, params: e.params }, e.status);
  if (e && typeof e === 'object') {
    const err = e as { code?: unknown; httpStatus?: unknown; message?: unknown; params?: unknown; retryable?: unknown };
    if (
      typeof err.code === 'string' &&
      err.code.startsWith('INTERCOOP_') &&
      typeof err.httpStatus === 'number' &&
      err.httpStatus >= 400 &&
      err.httpStatus < 600
    ) {
      return new HttpException(
        {
          code: err.code,
          message: typeof err.message === 'string' ? err.message : err.code,
          params: err.params && typeof err.params === 'object' ? err.params : {},
          ...(typeof err.retryable === 'boolean' ? { retryable: err.retryable } : {}),
        },
        err.httpStatus,
      );
    }
  }
  const message = e instanceof Error ? e.message : String(e);
  return new HttpException({ code: 'APP_PORT_PROVIDER_FAILED', message, params: {} }, 500);
}

@Module({})
export class AppPortsProviderModule {
  static forRoot(options: AppPortsProviderOptions): DynamicModule {
    const providers: Provider[] = [{ provide: APP_PORTS_PROVIDER_OPTIONS, useValue: options }];
    return { module: AppPortsProviderModule, controllers: [AppPortsProviderController], providers };
  }
}
