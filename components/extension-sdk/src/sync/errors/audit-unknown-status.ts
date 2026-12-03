/**
 * Story 6.5 (Epic 6): helper для эталонной точки `mapStatusToDomain`.
 * При попадании на default-ветку (unknown статус из цепи) пишет `logger.error`
 * с контекстом (entity, статус, ожидаемые статусы) — это audit-trail для schema drift.
 *
 * Возврата нет — caller сам решает, какой UNDEFINED-fallback использовать.
 */

export interface AuditLoggerLike {
  error(message: string, ...meta: any[]): void;
}

/**
 * Запись журнала сервера, а не текст интерфейса: каркас живёт и в
 * приложениях каталога, где словарей ядра нет.
 */
const NOT_SPECIFIED = 'не указано'; // i18n-ignore: журнал сервера

export function auditUnknownStatus(
  entityName: string,
  receivedStatus: unknown,
  logger: AuditLoggerLike,
  allowedStatuses?: ReadonlyArray<string>
): void {
  // Пустой статус — это не schema drift, а отсутствие данных: сущность собрана
  // из БД-строки, где статуса ещё нет, либо из дельты с present=false. Контракт
  // такого значения не присылает, аудировать нечего — молча отдаём UNDEFINED.
  // Без этой отсечки каждый такой конструктор писал error в лог (шум с 12.08.2026).
  if (receivedStatus === undefined || receivedStatus === null || receivedStatus === '') {
    return;
  }

  const expected = allowedStatuses && allowedStatuses.length > 0 ? `[${allowedStatuses.join(', ')}]` : NOT_SPECIFIED;
  logger.error(
    `UNKNOWN_ENTITY_STATUS ${entityName}: получен '${String(receivedStatus)}', ожидаются ${expected}`,
    { entityName, receivedStatus, allowedStatuses }
  );
}
