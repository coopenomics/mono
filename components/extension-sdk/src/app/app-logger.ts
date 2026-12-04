import { Logger, Scope, type Provider } from '@nestjs/common';

/**
 * Токен журнала — тот же глобальный символ, что `LOGGER_PORT` пакета
 * `@coopenomics/innercoop`: код, перенесённый из ядра, инжектит журнал по нему.
 * SDK от innercoop не зависит: символ объявлен здесь тем же ключом, что в
 * `innercoop/src/core-ports/logger.port.ts`, и `Symbol.for` даёт один символ.
 */
export const APP_LOGGER = Symbol.for('Innercoop.CorePort.Logger');

/** Дополнение строки журнала: текст или объект. */
export type AppLogMeta = unknown;

function withMeta(message: string, meta?: unknown): string {
  if (meta === undefined || meta === null || meta === '') return message;
  return `${message} ${typeof meta === 'string' ? meta : JSON.stringify(meta)}`;
}

/**
 * Журнал приложения под портом журнала ядра. Строки выводятся в stdout
 * контейнера, их собирает docker узла; по сети журнал ядру не передаётся.
 */
export class AppLogger {
  private logger: Logger;

  constructor(name: string) {
    this.logger = new Logger(name);
  }

  setContext(context: string): void {
    this.logger = new Logger(context);
  }

  log(message: string, meta?: AppLogMeta): void {
    this.logger.log(withMeta(message, meta));
  }

  info(message: string, meta?: AppLogMeta): void {
    this.logger.log(withMeta(message, meta));
  }

  warn(message: string, meta?: AppLogMeta): void {
    this.logger.warn(withMeta(message, meta));
  }

  debug(message: string, meta?: AppLogMeta): void {
    this.logger.debug(withMeta(message, meta));
  }

  error(message: string, errorOrTrace?: AppLogMeta, meta?: string | Record<string, unknown>): void {
    const trace = errorOrTrace instanceof Error ? errorOrTrace.stack : undefined;
    this.logger.error(withMeta(message, meta ?? (errorOrTrace instanceof Error ? undefined : errorOrTrace)), trace);
  }
}

/**
 * Провайдер журнала. Транзиентный: `setContext` меняет экземпляр, у каждого
 * потребителя он свой.
 */
export function appLoggerProvider(name: string): Provider {
  return { provide: APP_LOGGER, useFactory: () => new AppLogger(name), scope: Scope.TRANSIENT };
}
