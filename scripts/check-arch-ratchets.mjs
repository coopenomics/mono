#!/usr/bin/env node
// Храповики архитектуры: обходы, которые однажды уже стоили нам ошибки, и
// возврат которых проверяет машина, а не память (решение владельца 04.12.2026).
//
// Правило — данные: где искать (файлы), что искать (выражение), почему это
// запрещено. Снимок нарушений — scripts/lib/arch-ratchets-baseline.json, число
// по каждому правилу может только уменьшаться. Новое нарушение роняет
// `pnpm check`; исправленное — повод обновить снимок:
//   node scripts/check-arch-ratchets.mjs --update
// Снимок не обновится, если где-то число выросло.
//
// Новый найденный обход — новое правило здесь же, с причиной в `why`.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = join(ROOT, 'scripts/lib/arch-ratchets-baseline.json');
const update = process.argv.includes('--update');

/** Отслеживаемые git файлы под корнями, имя которых подходит под выражение. */
const TRACKED = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  .split('\0')
  .filter(Boolean);
function files(roots, nameRe) {
  return TRACKED.filter(
    (f) => roots.some((r) => f === r || f.startsWith(r.endsWith('/') ? r : r + '/')) && nameRe.test(basename(f)),
  ).map((f) => join(ROOT, f));
}

const RULES = [
  {
    id: 'body-sanitizers',
    title: 'санитайзеры, переписывающие тело запроса',
    why:
      'express-mongo-sanitize вырезал из тела ключи с точкой: ядро подписывало урезанное свидетельство ' +
      '«Карты кооператора», подпись не сходилась с ключом заверения (03.12.2026). База ядра — PostgreSQL ' +
      'через Kysely с параметрами; текст экранируется при выводе.',
    roots: ['components'],
    name: /^(package\.json|.*\.(ts|mjs|js))$/,
    pattern: /["'](express-mongo-sanitize|mongo-sanitize|xss-clean|express-xss-sanitizer)["']/,
  },
];

const found = {};
for (const rule of RULES) {
  found[rule.id] = [];
  for (const file of files(rule.roots, rule.name)) {
    if (file === fileURLToPath(import.meta.url)) continue;
    if (!existsSync(file)) continue;
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (rule.pattern.test(line)) found[rule.id].push(`${relative(ROOT, file)}:${i + 1}`);
    });
  }
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};
let failed = false;
for (const rule of RULES) {
  const now = found[rule.id].length;
  const allowed = Number(baseline[rule.id] ?? 0);
  if (now > allowed) {
    failed = true;
    console.error(`✗ ${rule.id}: ${rule.title} — было ${allowed}, стало ${now}`);
    console.error(`  почему запрещено: ${rule.why}`);
    for (const at of found[rule.id]) console.error(`    ${at}`);
  } else if (now < allowed) {
    console.error(`• ${rule.id}: нарушений меньше (${allowed} → ${now}) — node scripts/check-arch-ratchets.mjs --update`);
  }
}

if (update) {
  if (failed) {
    console.error('✗ снимок не обновлён: нарушений стало больше');
    process.exit(1);
  }
  const next = Object.fromEntries(RULES.map((r) => [r.id, found[r.id].length]).filter(([, n]) => n > 0));
  writeFileSync(BASELINE, JSON.stringify(next, null, 2) + '\n');
  console.log(`снимок обновлён: ${JSON.stringify(next)}`);
  process.exit(0);
}
if (failed) process.exit(1);
console.log(`храповики архитектуры: ${RULES.length} правил, нарушений сверх снимка нет`);
