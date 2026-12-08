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

/** Точная версия: `1.6.17`, без диапазона и меток. */
const EXACT = /^\d+\.\d+\.\d+$/;

/**
 * Пакеты, которые пакеты mono требуют точной версией (`peerDependencies`), —
 * шаблоны документов и фабрика (находка Б20 аудита приложений каталога,
 * 06.12.2026). Они выходят из своего репозитория своими версиями, и `app-kit
 * sdk` их не обновлял: `extension-kit` требовал `docs-templates` 1.6.17, а
 * приложения оставались на 1.6.16.
 *
 * @param {Array<Record<string, string> | undefined>} peerMaps требования пакетов mono выбранной версии
 * @param {(name: string) => boolean} isMono пакет mono — его версию пишет сам `app-kit sdk`
 * @returns {Record<string, string>} имя → точная версия; разные точные версии одного пакета — отказ
 */
export function pinnedPeers(peerMaps, isMono) {
  const pins = {};
  for (const peers of peerMaps) {
    for (const [name, spec] of Object.entries(peers ?? {})) {
      if (isMono(name) || !EXACT.test(String(spec))) continue;
      if (pins[name] && pins[name] !== spec) {
        throw new Error(`пакеты mono требуют ${name} разных версий: ${pins[name]} и ${spec}`);
      }
      pins[name] = spec;
    }
  }
  return pins;
}

/**
 * Записать точные версии в зависимости части приложения — только тем пакетам,
 * которые часть уже использует.
 * @returns {string[]} записи вида `имя → версия` для отчёта
 */
export function applyPinnedPeers(pkg, pins) {
  const changed = [];
  for (const field of ['dependencies', 'devDependencies']) {
    for (const [name, version] of Object.entries(pins)) {
      if (!pkg[field] || !(name in pkg[field]) || pkg[field][name] === version) continue;
      pkg[field][name] = version;
      changed.push(`${name} → ${version}`);
    }
  }
  return changed;
}

/**
 * Сравнение версий semver: `-1`, `0`, `1`. Выпуск старше своей
 * предварительной версии (`3.1.0` > `3.1.0-dev.5`), числовые части
 * предварительной версии сравниваются как числа.
 */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre] = String(v).split('-', 2);
    return { nums: core.split('.').map(Number), pre: pre === undefined ? null : pre.split('.') };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    if ((x.nums[i] ?? 0) !== (y.nums[i] ?? 0)) return (x.nums[i] ?? 0) < (y.nums[i] ?? 0) ? -1 : 1;
  }
  if (x.pre === null || y.pre === null) return x.pre === y.pre ? 0 : x.pre === null ? 1 : -1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) < Number(q) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

/** Старшая версия из списка; пустые значения пропускаются. */
export function maxVersion(versions) {
  return versions.filter(Boolean).reduce((best, v) => (!best || compareVersions(v, best) > 0 ? v : best), '');
}

/**
 * Версия пакета mono для выбранного выпуска платформы (487-69, 08.12.2026).
 *
 * Выпуск mono публикует в npm только изменившиеся библиотеки: неизменившаяся
 * остаётся с номером того выпуска, где менялась последний раз. Приложение
 * поэтому получает у каждого пакета его последнюю версию не старше выпуска
 * платформы. Выпуск без предварительной части берёт только выпуски пакета:
 * промежуточная сборка dev в боевой каталог не пропускается.
 *
 * @param {string[]} published версии пакета в npm
 * @param {string} target выбранный выпуск платформы
 * @returns {string} версия пакета; пустая строка — подходящей нет
 */
export function versionUpTo(published, target) {
  const release = !String(target).includes('-');
  return maxVersion(published.filter((v) => (!release || !v.includes('-')) && compareVersions(v, target) <= 0));
}
