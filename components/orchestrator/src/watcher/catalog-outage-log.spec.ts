/**
 * Журнал недоступности каталога (01.12.2026): короткий перезапуск каталога —
 * предупреждение, перерыв дольше минуты — ошибка, восстановление — запись.
 */
import { CATALOG_OUTAGE_ERROR_AFTER_MS, CATALOG_OUTAGE_REPEAT_ERROR_MS, CatalogOutageLog } from './catalog-outage-log';

const T0 = 1_000_000;

describe('журнал недоступности каталога', () => {
  it('happy: опросы проходят — журнал молчит', () => {
    const log = new CatalogOutageLog();
    expect(log.succeeded(T0)).toBeNull();
    expect(log.succeeded(T0 + 15_000)).toBeNull();
  });

  it('side: каталог перезапустился на 15 секунд — одно предупреждение и запись о восстановлении, ошибки нет', () => {
    const log = new CatalogOutageLog();
    expect(log.failed(T0, 'fetch failed')).toMatchObject({ level: 'warn' });
    expect(log.failed(T0 + 15_000, 'fetch failed')).toBeNull();
    const back = log.succeeded(T0 + 30_000);
    expect(back?.level).toBe('log');
    expect(back?.text).toContain('перерыв 30 с');
    expect(back?.text).toContain('неудачных опросов 2');
  });

  it('break: каталог не отвечает дольше минуты — ошибка с длительностью, повтор не чаще раза в 10 минут', () => {
    const log = new CatalogOutageLog();
    log.failed(T0, 'fetch failed');
    expect(log.failed(T0 + CATALOG_OUTAGE_ERROR_AFTER_MS - 1, 'fetch failed')).toBeNull();
    const error = log.failed(T0 + CATALOG_OUTAGE_ERROR_AFTER_MS, 'fetch failed');
    expect(error?.level).toBe('error');
    expect(error?.text).toContain('60 с');
    expect(log.failed(T0 + CATALOG_OUTAGE_ERROR_AFTER_MS + 15_000, 'fetch failed')).toBeNull();
    expect(log.failed(T0 + CATALOG_OUTAGE_ERROR_AFTER_MS + CATALOG_OUTAGE_REPEAT_ERROR_MS, 'fetch failed')?.level).toBe('error');
  });

  it('side: после восстановления новый перерыв снова начинается с предупреждения', () => {
    const log = new CatalogOutageLog();
    log.failed(T0, 'fetch failed');
    log.failed(T0 + CATALOG_OUTAGE_ERROR_AFTER_MS, 'fetch failed');
    log.succeeded(T0 + CATALOG_OUTAGE_ERROR_AFTER_MS + 15_000);
    expect(log.failed(T0 + 10 * CATALOG_OUTAGE_ERROR_AFTER_MS, 'HTTP 502')).toMatchObject({ level: 'warn' });
  });
});
