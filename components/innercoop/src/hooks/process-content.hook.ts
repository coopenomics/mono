/**
 * Содержание процессов «Стола заказов» в отчётах ядра после выноса в
 * приложение каталога (05.12.2026, 487-46).
 *
 * Отчёт о процессе (поставка, возврат, списание, претензия, паевой взнос в
 * участок, материальная помощь участка) показывает предмет процесса: имущество,
 * стороны, участок, цену. В монолите описание клал в реестр ядра сам «Стол
 * заказов»; в контейнере приложения его реестр ядру не виден, и отчёт
 * показывал только общую сводку. Ядро спрашивает описание у приложения
 * обратным вызовом — тем же путём, что права стола и параметры оферты.
 *
 * Приложение объявляет порт в `coopenomics.provides` с методом `content`:
 * `content(processHash, coopname, processType)` → описание либо `null`
 * (сущности нет — ядро показывает общую сводку).
 */
export const MARKETPLACE_PROCESS_CONTENT_APP_PORT_NAME = 'marketplace-process-content';

/** Имя порта содержания процессов «Стола образования» (487-44). */
export const EDUBRIDGE_PROCESS_CONTENT_APP_PORT_NAME = 'edubridge-process-content';

/** Методы порта, открытые посреднику. */
export const MARKETPLACE_PROCESS_CONTENT_APP_PORT_METHODS = ['content'] as const;

/**
 * Порт содержания процессов, который даёт приложение. Описание процесса —
 * структура отчёта ядра (`ProcessContentDTO` каркаса); пакет контрактов от
 * каркаса не зависит, поэтому тип описан здесь записью.
 */
export interface IMarketplaceProcessContentAppPort {
  content(processHash: string, coopname: string, processType: string): Promise<Record<string, unknown> | null>;
}
