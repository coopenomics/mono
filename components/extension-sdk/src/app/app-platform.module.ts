import { Global, Module, type DynamicModule, type Provider } from '@nestjs/common';
import { ExtensionAccessGuard } from '../auth/extension-access.guard';
import { appLoggerProvider, APP_LOGGER } from './app-logger';
import { APP_RIGHTS, RightsGuard, type AppRightsConfig } from './app-rights';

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
 * портом журнала ядра, права операций. Подключается один раз в корневом
 * модуле: `AppPlatformModule.forRoot({ name: 'ku', rights: { table, deniedCode } })`.
 */
@Global()
@Module({})
export class AppPlatformModule {
  static forRoot(options: AppPlatformOptions): DynamicModule {
    const providers: Provider[] = [ExtensionAccessGuard, appLoggerProvider(options.name), ...(options.providers ?? [])];
    const exported: Array<Provider | symbol> = [ExtensionAccessGuard, APP_LOGGER, ...(options.providers ?? [])];
    if (options.rights) {
      providers.push({ provide: APP_RIGHTS, useValue: options.rights }, RightsGuard);
      exported.push(APP_RIGHTS, RightsGuard);
    }
    return { module: AppPlatformModule, global: true, providers, exports: exported };
  }
}
