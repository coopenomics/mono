import { GraphQLError } from 'graphql';
import { t } from '@coopenomics/i18n/server';

/** Параметры текста отказа: подставляются в сообщение из словаря. */
export type AppErrorParams = Record<string, string | number>;

/**
 * Отказ приложения для клиента: код, параметры и текст из словаря
 * `errors.<код>`. Тот же вид, что у отказов ядра: стол показывает текст и
 * различает отказы по коду, а не по тексту.
 *
 * Словарь приложение регистрирует при импорте своего модуля переводов
 * (`registerMessages` из `@coopenomics/i18n/server`), поэтому текст готов к
 * первому отказу. Исключение Nest в ответе подграфа GraphQL код теряет —
 * правило выпуска `app-kit check` его не пропускает.
 */
export class AppError extends GraphQLError {
  constructor(
    readonly code: string,
    readonly params: AppErrorParams = {},
    readonly status = 400,
  ) {
    super(t(`errors.${code}`, params), { extensions: { code, params, status } });
  }

  static badRequest(code: string, params: AppErrorParams = {}): AppError {
    return new AppError(code, params, 400);
  }

  static unauthorized(code: string, params: AppErrorParams = {}): AppError {
    return new AppError(code, params, 401);
  }

  static forbidden(code: string, params: AppErrorParams = {}): AppError {
    return new AppError(code, params, 403);
  }

  static notFound(code: string, params: AppErrorParams = {}): AppError {
    return new AppError(code, params, 404);
  }

  static conflict(code: string, params: AppErrorParams = {}): AppError {
    return new AppError(code, params, 409);
  }

  static internal(code: string, params: AppErrorParams = {}): AppError {
    return new AppError(code, params, 500);
  }

  static serviceUnavailable(code: string, params: AppErrorParams = {}): AppError {
    return new AppError(code, params, 503);
  }
}

/**
 * Прежнее имя отказа в коде, перенесённом из ядра (`DomainError` каркаса
 * расширений). Тот же класс: перенесённый код не меняется.
 */
export { AppError as DomainError };
