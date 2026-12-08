#!/usr/bin/env node
/**
 * Номер выпуска платформы и журнал изменений (06.12.2026, blago C28-1).
 *
 * Решение владельца 06.12.2026: одна версия на все пакеты, образы и тег
 * выкладки, как прежде, но вместо даты — semver от 3.0.0 («платформа v3»).
 * Календарный номер (`2026.12.5`, `-1`, `-2`) по semver шёл в обратном
 * порядке: `2026.12.5-2` младше `2026.12.5`, а промежуточная сборка
 * `2026.12.5-dev.30` старше выпуска `-2` (находка Б4 аудита приложений
 * каталога).
 *
 * Последние две цифры выбирает скрипт: с прошлого выпуска есть коммит `feat` —
 * растёт средняя, иначе последняя. Первая цифра растёт только по слову
 * владельца (`pnpm run cut major`).
 *
 * Команды:
 *   node scripts/lib/release-version.mjs cut [major]   — номер следующего выпуска;
 *                                                       раздел дописывается в CHANGELOG.md
 *   node scripts/lib/release-version.mjs dev <версия> <N> — номер сборки dev
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Первый номер платформы v3: 1.x и 2.x у `cooptypes` и `@coopenomics/sdk` в npm заняты. */
export const FIRST_VERSION = '3.0.0';

/** Номер по семантике платформы; календарный (`2026.12.6`) — не он. */
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)$/;
/** Год календарного номера больше любой мыслимой первой цифры платформы. */
const CALENDAR_MAJOR = 1000;
/**
 * Линия выпусков платформы начинается с 3.0.0 (C28-1). Теги `v2.2.x` от
 * января 2025 — прежняя нумерация; выпуском платформы они не считаются
 * (06.12.2026 скрипт принял `v2.2.10` за прошлый выпуск и выпустил v2.3.0).
 */
const PLATFORM_FIRST_MAJOR = 3;

/** `{ major, minor, patch }` для номера платформы; `null` — календарный номер, суффикс или мусор. */
export function parsePlatformVersion(value) {
  const m = SEMVER.exec(String(value ?? '').trim());
  if (!m) return null;
  const [major, minor, patch] = m.slice(1).map(Number);
  if (major >= CALENDAR_MAJOR || major < PLATFORM_FIRST_MAJOR) return null;
  return { major, minor, patch };
}

/** Последний номер платформы среди тегов; `null` — выпусков по semver ещё не было. */
export function lastPlatformVersion(tags) {
  let best = null;
  for (const tag of tags) {
    const v = parsePlatformVersion(tag);
    if (!v) continue;
    if (!best || v.major > best.major || (v.major === best.major && (v.minor > best.minor || (v.minor === best.minor && v.patch > best.patch)))) {
      best = v;
    }
  }
  return best;
}

/**
 * Вид коммита по заголовку `[id][@автор] тип: текст — зачем: …`.
 * `null` — служебный коммит: слияние, коммит выпуска, сборка dev.
 */
export function commitOf(subject) {
  const s = String(subject ?? '').trim();
  if (/^Merge (pull request|branch|remote-tracking)/i.test(s)) return null;
  if (/^chore\(release\)/i.test(s) || /^dev packages /.test(s)) return null;
  const m = /^((?:\[[^\]]*\]\s*)*)([a-z]+)(?:\([^)]*\))?!?:\s*(.+)$/i.exec(s);
  if (!m) return { type: 'other', text: s, id: null };
  const id = /\[([A-Za-z0-9]+-[0-9][A-Za-z0-9-]*)\]/.exec(m[1])?.[1] ?? null;
  const text = m[3].split(/\s+—\s+зачем:/)[0].trim();
  return { type: m[2].toLowerCase(), text, id };
}

/**
 * Номер следующего выпуска.
 * @param previous последний номер платформы (`lastPlatformVersion`); `null` — первый выпуск
 * @param subjects заголовки коммитов с прошлого выпуска
 * @param major рост первой цифры — только по слову владельца
 */
/**
 * Следующий номер выпуска (слово владельца 08.12.2026): каждый выпуск — новая
 * последняя цифра (3.2.0 → 3.2.1 → … → 3.2.15), сколько бы в нём ни было
 * feat. Средняя цифра растёт только по слову владельца (`pnpm run cut minor`),
 * первая — тоже (`pnpm run cut major`). Коммиты выпуска журналу нужны, номеру — нет.
 */
export function nextReleaseVersion(previous, _subjects, { major = false, minor = false } = {}) {
  if (!previous) return FIRST_VERSION;
  if (major) return `${previous.major + 1}.0.0`;
  if (minor) return `${previous.major}.${previous.minor + 1}.0`;
  return `${previous.major}.${previous.minor}.${previous.patch + 1}`;
}

/**
 * Номер сборки dev: следующий patch с суффиксом — всегда младше следующего
 * выпуска и старше текущего. Пока платформа на календарном номере, прежнее
 * правило (`<номер без суффикса>-dev.N`).
 */
export function nextDevVersion(current, run) {
  const v = parsePlatformVersion(current);
  if (!v) return `${String(current).split('-')[0]}-dev.${run}`;
  return `${v.major}.${v.minor}.${v.patch + 1}-dev.${run}`;
}

const SECTIONS = [
  ['feat', 'Новое'],
  ['fix', 'Исправления'],
  ['refactor', 'Переработка'],
  ['perf', 'Переработка'],
];

/** Раздел журнала изменений выпуска; `docs`, `config` и служебные коммиты в него не входят. */
export function changelogSection(version, date, subjects) {
  const groups = new Map();
  const seen = new Set();
  for (const subject of subjects) {
    const c = commitOf(subject);
    if (!c) continue;
    const title = SECTIONS.find(([type]) => type === c.type)?.[1];
    if (!title) continue;
    const text = c.text.charAt(0).toUpperCase() + c.text.slice(1);
    const line = c.id ? `${text} (${c.id})` : text;
    if (seen.has(line)) continue;
    seen.add(line);
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push(line);
  }
  const out = [`# v${version} — ${date}`, ''];
  if (groups.size === 0) out.push('Служебный выпуск: изменений кода для пайщиков нет.', '');
  for (const [, title] of SECTIONS.filter(([, t], i, all) => all.findIndex(([, x]) => x === t) === i)) {
    const lines = groups.get(title);
    if (!lines) continue;
    out.push(`**${title}**`, '', ...lines.map((l) => `- ${l}`), '');
  }
  return out.join('\n');
}

/** Дата выпуска в формате журнала: 06.12.2026. */
export function releaseDate(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${p(now.getDate())}.${p(now.getMonth() + 1)}.${now.getFullYear()}`;
}

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

/** Выпуск: номер на stdout, раздел дописан в начало CHANGELOG.md. */
function cut(root, bump) {
  const tags = git(['tag', '--list', 'v*'], root).split('\n').filter(Boolean);
  let since = '';
  try {
    since = git(['describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD'], root);
  } catch {
    since = '';
  }
  const range = since ? `${since}..HEAD` : 'HEAD';
  const subjects = git(['log', '--no-merges', '--format=%s', range], root).split('\n').filter(Boolean);
  const version = nextReleaseVersion(lastPlatformVersion(tags), subjects, { major: bump === 'major', minor: bump === 'minor' });
  const file = join(root, 'CHANGELOG.md');
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  writeFileSync(file, `${changelogSection(version, releaseDate(), subjects)}\n${before}`);
  return version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, ...args] = process.argv.slice(2);
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  if (command === 'cut') {
    if (args[0] !== undefined && args[0] !== 'major' && args[0] !== 'minor') {
      console.error(`Неизвестный вид выпуска «${args[0]}»: по умолчанию растёт последняя цифра, средняя — «minor», первая — «major» (только по слову владельца).`);
      process.exit(2);
    }
    console.log(cut(root, args[0]));
  } else if (command === 'dev') {
    if (!args[0] || !args[1]) {
      console.error('Использование: release-version.mjs dev <текущая версия> <номер сборки CI>');
      process.exit(2);
    }
    console.log(nextDevVersion(args[0], args[1]));
  } else {
    console.error('Команды: cut [minor|major] | dev <версия> <N>');
    process.exit(2);
  }
}
