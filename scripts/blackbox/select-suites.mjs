#!/usr/bin/env node
/**
 * Какие наборы blackbox гнать по изменённым файлам (C28-111, 09.12.2026).
 *
 * Слово владельца: ядро гоняется всегда, набор приложения — только если
 * изменение его касается; все наборы — ночью и перед production.
 *
 * Наборы: core (всегда), marketplace (Стол заказов), edubridge (Образование),
 * capital (Благорост). Файл относится к набору приложения:
 *  - по маскам этого файла (AREA_PATHS ниже) — контракт, типы цепи, тесты,
 *    письма приложения;
 *  - по маскам `sources` реестра тестов: фича `marketplace.*` — к marketplace,
 *    `edubridge.*` — к edubridge, `capital.*` — к capital.
 * Каркас приложений и сам стенд (FRAMEWORK_PATHS) задевают все наборы: правка
 * extension-kit или stack.sh может сломать любое приложение.
 *
 * Использование:
 *   node scripts/blackbox/select-suites.mjs [--base <ref>] [--json]
 *   --base  с чем сравнивать; по умолчанию — последний тег выпуска v* (что
 *           войдёт в следующий выпуск);
 *   --json  печатать только JSON-массив наборов (для CI), объяснение — в stderr.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, matchesGlob } from 'node:path';
import { parse } from 'yaml';

export const AREAS = ['marketplace', 'edubridge', 'capital'];

/** Каркас приложений и стенд blackbox: правка задевает все наборы. */
export const FRAMEWORK_PATHS = [
  'components/extension-kit/**',
  'components/extension-sdk/**',
  'components/innercoop/**',
  'components/contracts/cpp/lib/core/ledger2/**',
  'components/controller/src/extensions/apps-catalog-proxy/**',
  'scripts/blackbox/**',
  '.github/workflows/blackbox.yaml',
  '.github/actions/core-apps/**',
  'docker-compose*.yaml',
];

/** Пути областей приложений сверх реестра тестов. */
export const AREA_PATHS = {
  marketplace: [
    'components/contracts/cpp/marketplace/**',
    'components/contracts/cpp/lib/core/marketplace/**',
    'components/contracts/cpp/branch/**',
    'components/contracts/cpp/lib/core/branch/**',
    'components/cooptypes/src/contracts/marketplace/**',
    'components/cooptypes/src/contracts/branch/**',
    'components/notifications/src/workflows/marketplace-*/**',
    'components/api-tests/src/marketplace/**',
    'components/boot/src/tests/marketplace*',
    'components/boot/src/tests/marketplace/**',
    'components/boot/src/tests/branch-reserve*',
  ],
  edubridge: [
    'components/controller/src/extensions/edubridge/**',
    'components/contracts/cpp/edubridge/**',
    'components/contracts/cpp/lib/core/edubridge/**',
    'components/cooptypes/src/contracts/edubridge/**',
    'components/notifications/src/workflows/edubridge-*/**',
    'components/api-tests/src/edubridge/**',
  ],
  capital: [
    'components/controller/src/extensions/capital/**',
    'components/contracts/cpp/capital/**',
    'components/cooptypes/src/contracts/capital/**',
    'components/notifications/src/workflows/capital-*/**',
    'components/api-tests/src/capital/**',
    'components/boot/src/tests/capital*',
    'components/boot/src/tests/capital/**',
  ],
};

/** Маски `sources` реестра тестов по областям: marketplace.* → marketplace. */
export function registryAreaPaths(root) {
  const dir = join(root, 'test-registry');
  const out = Object.fromEntries(AREAS.map((a) => [a, []]));
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.yaml')) continue;
    const area = name.split('.')[0];
    if (!AREAS.includes(area)) continue;
    const doc = parse(readFileSync(join(dir, name), 'utf8')) ?? {};
    const sources = doc.sources ?? {};
    const masks = Array.isArray(sources) ? sources : Object.values(sources).flat();
    out[area].push(...masks.filter((m) => typeof m === 'string'));
  }
  return out;
}

const matches = (file, masks) => masks.some((m) => matchesGlob(file, m));

/**
 * Наборы по списку изменённых файлов. Возвращает наборы и причину каждого:
 * первый файл, из-за которого набор попал в проверку.
 */
export function selectSuites(files, registry = Object.fromEntries(AREAS.map((a) => [a, []]))) {
  const why = { core: 'ядро гоняется всегда' };
  for (const file of files) {
    if (matches(file, FRAMEWORK_PATHS)) {
      for (const area of AREAS) why[area] ??= `каркас приложений или стенд: ${file}`;
      continue;
    }
    for (const area of AREAS) {
      if (why[area]) continue;
      if (matches(file, AREA_PATHS[area]) || matches(file, registry[area] ?? [])) why[area] = file;
    }
  }
  const suites = ['core', ...AREAS.filter((a) => why[a])];
  return { suites, why };
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const at = args.indexOf('--base');
  const base = at >= 0 ? args[at + 1] : git(['describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD']);
  const files = git(['diff', '--name-only', `${base}...HEAD`]).split('\n').filter(Boolean);
  const root = git(['rev-parse', '--show-toplevel']);
  const { suites, why } = selectSuites(files, registryAreaPaths(root));
  const lines = [`Изменения с ${base}: файлов ${files.length}`, ...suites.map((s) => `  ${s} — ${why[s]}`)];
  if (json) {
    process.stderr.write(`${lines.join('\n')}\n`);
    process.stdout.write(`${JSON.stringify(suites)}\n`);
  } else {
    process.stdout.write(`${lines.join('\n')}\n`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
