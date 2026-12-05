import { Global, Module, type DynamicModule, type Provider } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { ExtensionAccessGuard } from '../auth/extension-access.guard';
import { appLoggerProvider, APP_LOGGER } from './app-logger';
import { APP_RIGHTS, RightsGuard, type AppRightsConfig } from './app-rights';
import { AppRefusalFilter, appValidationPipe, validationPackagesPresent } from './app-refusals';

/** Что приложение объявляет о себе общему слою. */
export interface AppPlatformOptions {
  /** Имя приложения в журнале контейнера. */
  name: string;
  /** Таблица прав и код отказа — если операции приложения стоят под `RightsGuard`. */
  rights?: AppRightsConfig;
  /** Свои общие провайдеры приложения: их получают все его модули. */
  providers?: Provider[];
}

/**
 * Общий слой приложения каталога: опознание пайщика ядром, журнал под
 * портом журнала ядра, права операций, проверка входа (`ValidationPipe`
 * с настройками ядра, если в приложении установлен `class-validator`) и отказы с
 * кодом в ответе (`AppRefusalFilter`). Подключается один раз в корневом
 * модуле: `AppPlatformModule.forRoot({ name: 'ku', rights: { table, deniedCode } })`.
 */
@Global()
@Module({})
export class AppPlatformModule {
  static forRoot(options: AppPlatformOptions, canValidate = validationPackagesPresent()): DynamicModule {
    const providers: Provider[] = [
      ExtensionAccessGuard,
      appLoggerProvider(options.name),
      ...(canValidate ? [{ provide: APP_PIPE, useFactory: appValidationPipe }] : []),
      { provide: APP_FILTER, useClass: AppRefusalFilter },
      ...(options.providers ?? []),
    ];
    const exported: Array<Provider | symbol> = [ExtensionAccessGuard, APP_LOGGER, ...(options.providers ?? [])];
    if (options.rights) {
      providers.push({ provide: APP_RIGHTS, useValue: options.rights }, RightsGuard);
      exported.push(APP_RIGHTS, RightsGuard);
    }
    return { module: AppPlatformModule, global: true, providers, exports: exported };
  }
}
