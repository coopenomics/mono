/**
 * Выбор версии пакетов mono для `app-kit sdk auto` (05.12.2026, blago 487-58;
 * заключение аудита приложений каталога, находка Б3).
 *
 * `auto` берёт из меток npm `dev` (промежуточная версия из dev mono) и `latest`
 * (выпуск) ту, что опубликована позже. До правки метки сравнивались по semver:
 * выпуск mono с суффиксом (`2026.12.5-4`) — предварительная версия, а числовая
 * метка по semver младше буквенной (`4` < `dev`). `auto` поэтому всегда выбирал
 * промежуточную версию, даже когда выпуск вышел после неё.
 *
 * Время публикации неизвестно (npm не ответил на запрос времени) — выпуск:
 * он проверен тестнетом, промежуточная версия — нет.
 */

/**
 * @param {string} dev версия метки `dev` либо пустая строка
 * @param {string} latest версия метки `latest` либо пустая строка
 * @param {Record<string, string>} time время публикации по версиям (`npm view <пакет> time --json`)
 * @returns {string} выбранная версия; пустая строка — меток нет
 */
export function pickSdkVersion(dev, latest, time = {}) {
  if (!dev || !latest) return dev || latest || '';
  if (dev === latest) return latest;
  const devAt = Date.parse(time[dev] ?? '');
  const latestAt = Date.parse(time[latest] ?? '');
  if (Number.isNaN(devAt) || Number.isNaN(latestAt)) return latest;
  return devAt > latestAt ? dev : latest;
}
