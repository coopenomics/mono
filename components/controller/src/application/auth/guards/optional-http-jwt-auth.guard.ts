import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { DomainError } from '@coopenomics/extension-kit';

/** В запросе есть заголовок Authorization: клиент представился, это не гость. */
function hasAuthorizationHeader(headers: Record<string, unknown> | undefined): boolean {
  const value = headers?.authorization ?? headers?.Authorization;
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Необязательная проверка входа для HTTP-ручек ядра (09.12.2026): ручка
 * открыта и гостю, и пайщику. Без заголовка Authorization — гость,
 * `request.user` пустой. Заголовок с негодным токеном — отказ, а не
 * молчаливое понижение до гостя: клиент, который представился, иначе получил
 * бы ответ «для незнакомца» и принял бы его за свой (правило
 * `OptionalGqlJwtAuthGuard` в наборе приложений).
 */
@Injectable()
export class OptionalHttpJwtAuthGuard extends AuthGuard('jwt') {
  handleRequest<TUser = unknown>(err: unknown, user: TUser, _info: unknown, context: ExecutionContext): TUser | null {
    if (user) return user;
    const request = context.switchToHttp().getRequest<{ headers?: Record<string, unknown> }>();
    if (!hasAuthorizationHeader(request?.headers)) return null;
    if (err instanceof Error) throw err;
    throw DomainError.unauthorized('KIT_SESSION_ENDED');
  }
}
