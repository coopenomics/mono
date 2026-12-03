/**
 * Исход вызова для матрицы прав. Коды — из GraphQLExceptionFilter контроллера
 * и гвардов extension-kit / Стола заказов (extensions.code).
 *
 *  - deny-auth    — не вошёл: нет токена, токен плохой, сессия закрыта;
 *  - deny-role    — вошёл, но роль или статус не пускают (гвард);
 *  - deny-service — проверка прав внутри сервиса («чужой объект», «не
 *                   председатель участка»). Узнаётся по HTTP-статусу отказа
 *                   (401/403 в `extensions.status`): кодов у сервисов больше
 *                   сотни, и список по именам отставал — отказ с незнакомым
 *                   кодом записывался проходом (C28-87);
 *  - pass         — проверки прав пройдены: ответ или деловая ошибка
 *                   (объекта нет, неверные данные — после гвардов);
 *  - invalid      — вызов не прошёл проверку схемы (дефект генератора);
 *  - throttled    — ограничение частоты, решение гварда неизвестно.
 */
import type { GqlError } from '../core/client'

export type Outcome = 'deny-auth' | 'deny-role' | 'deny-service' | 'pass' | 'invalid' | 'throttled'

const AUTH = new Set(['401', 'UNAUTHENTICATED', 'KIT_USER_NOT_AUTHORIZED', 'AUTH_SESSION_TERMINATED', 'KIT_SESSION_ENDED', 'MARKETPLACE_AUTH_REQUIRED', 'GRAPHQL_FIELD_UNAUTHORIZED'])
const ROLE = new Set(['KIT_INSUFFICIENT_RIGHTS', 'KIT_MEMBERS_ONLY', 'KIT_AUTHORIZED_USER_REQUIRED', 'KIT_ACTIVE_MEMBERS_ONLY', 'MARKETPLACE_NOT_A_MEMBER', 'GRAPHQL_FIELD_FORBIDDEN', 'FORBIDDEN'])
const INVALID = new Set(['GRAPHQL_VALIDATION_FAILED', 'BAD_USER_INPUT', 'GRAPHQL_PARSE_FAILED'])
const THROTTLED = new Set(['429', 'GRAPHQL_RATE_LIMITED', 'THROTTLED'])

export function classify(err: GqlError | null): Outcome {
  if (!err)
    return 'pass'
  const code = err.code === null ? '' : String(err.code)
  const msg = err.message
  if (THROTTLED.has(code) || err.httpStatus === 429)
    return 'throttled'
  if (INVALID.has(code) || /^(Variable "\$|Unknown argument|Field ".*" of required type|Cannot query field|Syntax Error)/.test(msg))
    return 'invalid'
  // 401 без «Unauthorized» — сервис проверил токен или секрет из аргументов
  // (подтверждение выхода по ссылке и т.п.), а не вход вызывающего.
  if (code === '401' && !/^Unauthorized$/.test(msg))
    return 'deny-service'
  if (AUTH.has(code) || /^Unauthorized$/.test(msg))
    return 'deny-auth'
  // Приложения каталога отвечают теми же отказами гварда со своей приставкой
  // (CARDCOOP_INSUFFICIENT_RIGHTS, CHATCOOP_AUTHORIZED_USER_REQUIRED, …).
  if (ROLE.has(code) || /_(INSUFFICIENT_RIGHTS|AUTHORIZED_USER_REQUIRED|MEMBERS_ONLY|ACTIVE_MEMBERS_ONLY)$/.test(code))
    return 'deny-role'
  // Собственный код сервиса с FORBIDDEN — проверка по данным («только для
  // себя»), даже если текст похож на отказ гварда.
  if (/[A-Z]_FORBIDDEN$|_NOT_TRUSTEE|_SELF_ONLY|_FOREIGN/.test(code))
    return 'deny-service'
  // Прежние гарды Стола заказов отвечали по-английски «Forbidden: marketplace …»,
  // CASL — «Forbidden resource»/«Forbidden Exception», ядро — по-русски.
  if (/^Forbidden: marketplace/.test(msg) || /Недостаточно прав доступа|Доступ только для пайщиков/.test(msg))
    return 'deny-role'
  if (code === '403' || /FORBIDDEN|NOT_TRUSTEE|SELF_ONLY|FOREIGN|NOT_OWNER|ACCESS_DENIED|NOT_ALLOWED/.test(code) || /^Forbidden/.test(msg))
    return 'deny-service'
  // Любой другой отказ со статусом 401/403 — решение сервиса: «только
  // председатель», «не адресат», неверный секрет из аргументов.
  if (err.httpStatus === 401 || err.httpStatus === 403)
    return 'deny-service'
  return 'pass'
}

export function isDenied(o: Outcome): boolean {
  return o === 'deny-auth' || o === 'deny-role' || o === 'deny-service'
}
