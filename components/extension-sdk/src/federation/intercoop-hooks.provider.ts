/**
 * Декоратор и обёртка регистрации провайдера входящих хуков `intercoop-hooks`
 * для контейнерных приложений каталога (FR38).
 *
 * Приложение помечает класс обработчика декоратором `@IntercoopHooks(...)` и
 * подключает `IntercoopHooksModule.forRoot({ inboundToken, provider })` либо
 * добавляет `intercoopHooksProvision(MyHooksService)` в `AppPortsProviderModule`.
 */
import { type DynamicModule, Module, type Type } from '@nestjs/common';
import type { IIntercoopHooksProvider, IntercoopHookMethod } from '@coopenomics/intercoop';
import { AppPortsProviderModule, type AppPortProvision } from '../ports/app-ports.provider';

/** Имя входящего порта хуков федерации в `coopenomics.provides` и посреднике оркестратора. */
export const INTERCOOP_HOOKS_PORT_NAME = 'intercoop-hooks' as const;

/** Полный набор методов входящего порта `intercoop-hooks`. */
export const ALL_INTERCOOP_HOOK_METHODS: readonly IntercoopHookMethod[] = [
  'onSync',
  'onRoute',
  'onClearingEvent',
];

/** Ключ метаданных класса-провайдера хуков `intercoop-hooks`. */
export const INTERCOOP_HOOKS_METADATA_KEY = Symbol.for('ExtensionSdk.IntercoopHooksMeta');

export interface IntercoopHooksDecoratorOptions {
  /** Имя федеративного приложения (`eosio::name`), как в `coopenomics.federation.app`. */
  app?: string;
  /** Поддерживаемые версии DTO приложения. */
  dtoVersions?: readonly string[];
  /** Подмножество открываемых методов хуков; по умолчанию все три. */
  hooks?: readonly IntercoopHookMethod[];
}

/**
 * Декоратор класса, реализующего входящий порт `intercoop-hooks`
 * (`onSync`, `onRoute`, `onClearingEvent`).
 */
export function IntercoopHooks(options: IntercoopHooksDecoratorOptions = {}): ClassDecorator {
  return (target) => {
    const metadata: IntercoopHooksDecoratorOptions = {
      ...(options.app ? { app: options.app } : {}),
      ...(options.dtoVersions ? { dtoVersions: [...options.dtoVersions] } : {}),
      hooks: options.hooks && options.hooks.length > 0 ? [...options.hooks] : [...ALL_INTERCOOP_HOOK_METHODS],
    };
    Reflect.defineMetadata(INTERCOOP_HOOKS_METADATA_KEY, metadata, target);
  };
}

/** Прочитать метаданные декоратора `@IntercoopHooks` с класса-провайдера. */
export function getIntercoopHooksMetadata(
  target: object | ((...args: any[]) => unknown),
): IntercoopHooksDecoratorOptions | undefined {
  return Reflect.getMetadata(INTERCOOP_HOOKS_METADATA_KEY, target) as IntercoopHooksDecoratorOptions | undefined;
}

/**
 * Собирает описание порта `intercoop-hooks` для `AppPortsProviderModule.forRoot({ ports: [...] })`.
 * Если класс помечен `@IntercoopHooks({ hooks })`, список методов берётся из декоратора.
 */
export function intercoopHooksProvision(
  provider: Type<Partial<IIntercoopHooksProvider>>,
  methods?: readonly IntercoopHookMethod[],
): AppPortProvision {
  const meta = getIntercoopHooksMetadata(provider);
  const resolved = methods && methods.length > 0 ? methods : meta?.hooks ?? ALL_INTERCOOP_HOOK_METHODS;
  return {
    port: INTERCOOP_HOOKS_PORT_NAME,
    methods: [...resolved],
    provider,
  };
}

export interface IntercoopHooksModuleOptions {
  /** Входящий токен приложения (`APP_PORTS_INBOUND_TOKEN`). */
  inboundToken?: string;
  /**
   * Класс реализации `IIntercoopHooksProvider`. Как и в `AppPortsProviderModule`,
   * класс остаётся провайдером своего модуля приложения (со всеми зависимостями);
   * здесь он находится по классу во всём приложении через `ModuleRef.get`.
   */
  provider: Type<Partial<IIntercoopHooksProvider>>;
  /** Явный список методов; если не задан, берётся из `@IntercoopHooks` или все 3 метода. */
  methods?: readonly IntercoopHookMethod[];
}

/**
 * Модуль-обёртка для регистрации провайдера `intercoop-hooks` поверх
 * `AppPortsProviderModule` (`POST /app-ports/intercoop-hooks/:method`).
 */
@Module({})
export class IntercoopHooksModule {
  static forRoot(options: IntercoopHooksModuleOptions): DynamicModule {
    return {
      module: IntercoopHooksModule,
      imports: [
        AppPortsProviderModule.forRoot({
          inboundToken: options.inboundToken,
          ports: [intercoopHooksProvision(options.provider, options.methods)],
        }),
      ],
      exports: [AppPortsProviderModule],
    };
  }
}
