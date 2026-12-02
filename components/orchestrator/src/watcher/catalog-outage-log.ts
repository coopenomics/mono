/**
 * Журнал недоступности каталога для опроса подписок (01.12.2026).
 *
 * Один неудачный опрос — не авария: каталог перезапускается (выкладка,
 * пересборка dev-стенда), и следующий опрос через 15 секунд проходит. Раньше
 * каждая неудача писалась ошибкой, и короткий перезапуск каталога выглядел в
 * журнале как обрыв сети. Теперь:
 *   - первые неудачи — предупреждение один раз за перерыв;
 *   - каталог не отвечает дольше ERROR_AFTER_MS — ошибка с длительностью,
 *     пока перерыв длится — повтор раз в REPEAT_ERROR_MS;
 *   - связь вернулась после перерыва — запись о восстановлении.
 * Сторож здоровья и оповещения Prometheus смотрят на сам оркестратор, этот
 * журнал нужен человеку, который разбирает перерыв.
 */

/** Перерыв дольше этого — авария, а не перезапуск каталога. */
export const CATALOG_OUTAGE_ERROR_AFTER_MS = 60_000;
/** Пока авария длится, ошибка повторяется не чаще этого. */
export const CATALOG_OUTAGE_REPEAT_ERROR_MS = 10 * 60_000;

export interface OutageLogLine {
  level: 'warn' | 'error' | 'log';
  text: string;
}

export class CatalogOutageLog {
  private since: number | null = null;
  private failures = 0;
  private lastErrorAt: number | null = null;

  /** Опрос не прошёл: что написать в журнал (или ничего). */
  failed(now: number, reason: string): OutageLogLine | null {
    this.failures += 1;
    if (this.since === null) {
      this.since = now;
      return { level: 'warn', text: `каталог не ответил (${reason}) — повтор следующим опросом` };
    }
    const lasting = now - this.since;
    if (lasting < CATALOG_OUTAGE_ERROR_AFTER_MS) return null;
    if (this.lastErrorAt !== null && now - this.lastErrorAt < CATALOG_OUTAGE_REPEAT_ERROR_MS) return null;
    this.lastErrorAt = now;
    return {
      level: 'error',
      text: `каталог не отвечает ${Math.round(lasting / 1000)} с, неудачных опросов подряд: ${this.failures} (${reason})`,
    };
  }

  /** Опрос прошёл: запись о восстановлении, если до этого был перерыв. */
  succeeded(now: number): OutageLogLine | null {
    if (this.since === null) return null;
    const lasting = now - this.since;
    const failures = this.failures;
    this.since = null;
    this.failures = 0;
    this.lastErrorAt = null;
    return { level: 'log', text: `связь с каталогом восстановлена: перерыв ${Math.round(lasting / 1000)} с, неудачных опросов ${failures}` };
  }
}
