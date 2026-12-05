import { Catch, HttpException, ValidationPipe, type ArgumentsHost } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { GraphQLError } from 'graphql';
import { t, te } from '@coopenomics/i18n/server';
import { CorePortError } from '../ports/core-ports.client';

/**
 * Проверка входа и отказы приложения каталога (05.12.2026).
 *
 * Код приложений перенесён из ядра один к одному. В ядре вход проверял
 * глобальный `ValidationPipe`, а отказ с кодом вписывал в ответ глобальный
 * фильтр контроллера. В контейнере приложения не было ни того, ни другого:
 * декораторы `class-validator` в DTO не выполнялись (у «Стола заказов» их 792),
 * а отказ ядра по порту и `DomainError` каркаса доходили до стола без кода —
 * как `INTERNAL_SERVER_ERROR`. Свой фильтр держал только «Стол заказов»;
 * он и стал образцом общего.
 *
 * `AppPlatformModule` подключает оба сам. Приложение без него подключает
 * их в `main.ts`: `app.useGlobalPipes(appValidationPipe())`,
 * `app.useGlobalFilters(new AppRefusalFilter(app.getHttpAdapter()))`.
 */

/**
 * Установлены ли пакеты проверки входа. В SDK они — необязательные
 * peer-зависимости: приложение без DTO на декораторах (эталон шаблона app-kit)
 * их не устанавливает. `ValidationPipe` Nest без них завершает процесс при старте —
 * контейнер такого приложения падал, и узел не мог его установить (blackbox
 * 05.12.2026). Без пакетов в приложении нет и декораторов: проверять нечего.
 */
export function validationPackagesPresent(resolve: (id: string) => string = require.resolve): boolean {
  try {
    resolve('class-validator');
    resolve('class-transformer');
    return true;
  } catch {
    return false;
  }
}

/** Проверка входа с теми же настройками, что у ядра: отказ — статус 422, лишние поля не отбрасываются. */
export function appValidationPipe(): ValidationPipe {
  return new ValidationPipe({ errorHttpStatusCode: 422 });
}

/** Значение не разобралось как тип колонки базы (не-UUID вместо идентификатора). */
const PG_INVALID_TEXT_REPRESENTATION = '22P02';

type Params = Record<string, unknown>;

/** Ответ HTTP в той части, которой пользуется фильтр: SDK не зависит от типов express. */
interface HttpReply {
  status(code: number): { json(body: unknown): unknown };
}

/** Отказ с кодом, брошенный исключением Nest: `DomainError` каркаса расширений и подобные ему. */
interface CodedHttpException extends HttpException {
  code: string;
  params?: Params;
}

function isCoded(exception: unknown): exception is CodedHttpException {
  return exception instanceof HttpException && typeof (exception as { code?: unknown }).code === 'string';
}

/** Текст отказа: словарь, иначе текст в параметрах, иначе текст исключения. Так же делает каркас (`domainErrorMessage`). */
function messageOf(code: string, params: Params, fallback: string): string {
  const key = `errors.${code}`;
  if (te(key)) return t(key, params);
  return typeof params.message === 'string' ? params.message : fallback;
}

/** Текст исключения Nest: у `ValidationPipe` — перечень замечаний через запятую, как у ядра. */
function httpMessageOf(exception: HttpException): string {
  const response = exception.getResponse() as { message?: unknown } | string;
  const message = typeof response === 'object' ? response?.message : undefined;
  if (Array.isArray(message)) return message.join(', ');
  return typeof message === 'string' ? message : exception.message;
}

interface Refusal {
  code: string | number;
  params?: Params;
  status: number;
  message: string;
}

function refusalFields(exception: unknown): Refusal | null {
  if (exception instanceof GraphQLError) {
    const extensions = exception.extensions as { code?: string | number; params?: Params; status?: number };
    if (extensions?.code === undefined) return null;
    return { code: extensions.code, params: extensions.params ?? {}, status: Number(extensions.status ?? 400), message: exception.message };
  }
  // Отказ ядра по порту: код и текст — те же, что получил бы вызов внутри ядра.
  if (exception instanceof CorePortError) {
    return { code: exception.code, params: exception.params, status: exception.status > 0 ? exception.status : 503, message: exception.message };
  }
  if (isCoded(exception)) {
    const params = exception.params ?? {};
    return { code: exception.code, params, status: exception.getStatus(), message: messageOf(exception.code, params, exception.message) };
  }
  if ((exception as { code?: unknown } | null)?.code === PG_INVALID_TEXT_REPRESENTATION) {
    const code = 'COMMON_INVALID_VALUE_FORMAT';
    return { code, params: {}, status: 400, message: messageOf(code, {}, code) };
  }
  // Прочие исключения Nest (нет входа, проверка входа, нет прав): код — HTTP-статус, как у ядра.
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    return { code: status, status, message: httpMessageOf(exception) };
  }
  return null;
}

/**
 * Отказ в ответе GraphQL — с кодом, параметрами и статусом, как у ядра
 * (`GraphQLExceptionFilter` контроллера). `null` — ошибка не отказ: её
 * оформляет Apollo как сбой.
 */
export function refusalOf(exception: unknown): GraphQLError | null {
  // Отказ приложения с кодом (AppError) уже в нужном виде.
  if (exception instanceof GraphQLError) return exception;
  const refusal = refusalFields(exception);
  if (!refusal) return null;
  const extensions: Params = { code: refusal.code, status: refusal.status };
  if (refusal.params) extensions.params = refusal.params;
  return new GraphQLError(refusal.message, { extensions });
}

/**
 * Глобальный фильтр приложения. GraphQL — отказ с кодом в ответе подграфа.
 * HTTP (публичные адреса, вебхуки) — статус отказа и тело
 * `{ statusCode, code, params, message }`, как отвечало ядро; прочее — обычный
 * ответ Nest.
 */
@Catch()
export class AppRefusalFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): unknown {
    const type = host.getType<string>();
    if (type === 'graphql') return refusalOf(exception) ?? exception;
    // Исключение Nest без кода (нет входа, 404 адреса) Nest оформляет сам, как раньше.
    const plainNest = exception instanceof HttpException && !isCoded(exception);
    const refusal = type === 'http' && !plainNest ? refusalFields(exception) : null;
    if (!refusal) return super.catch(exception, host);
    host
      .switchToHttp()
      .getResponse<HttpReply>()
      .status(refusal.status)
      .json({ statusCode: refusal.status, code: refusal.code, params: refusal.params ?? {}, message: refusal.message });
    return undefined;
  }
}
