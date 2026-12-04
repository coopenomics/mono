#!/usr/bin/env node
/**
 * Храповик общих типов схемы платформы (03.12.2026, после «Кооперативного
 * участка» 0.1.0).
 *
 * Оркестратор узла сводит подграф ядра и подграфы приложений в одну схему.
 * Одноимённый тип в двух подграфах сводится, только если оба объявили его
 * одинаково и пометили `@shareable`; иначе приложение исключается из схемы,
 * и каждый запрос его рамки получает ошибку. Поэтому общие типы — документ,
 * подпись, сертификаты, транзакция, пагинация, их перечисления — объявлены
 * один раз, в `components/extension-sdk/src/graphql`, и ядро и приложения
 * берут их из этого подпути SDK.
 *
 * Гейт падает, если:
 *  - тип с именем общего типа объявлен где-то ещё в монорепе (ядро, каркас,
 *    другие пакеты, каркас приложения `app-kit/template`) — это вторая копия,
 *    которая разойдётся с первой;
 *  - выходной тип в `extension-sdk/src/graphql` объявлен без `@shareable` —
 *    ядро и приложение не смогут отдавать его оба;
 *  - список общих типов правила схемы (`SHARED_SCHEMA_TYPES` в
 *    `extension-sdk/src/subgraph-rules`) расходится с объявлениями — правило
 *    оркестратора и выпуска отклоняло бы общий тип или пропускало копию;
 *  - версия `@apollo/composition` у набора издателя (`app-kit`) и у
 *    оркестратора объявлена по-разному — проверка выпуска сводила бы схемы
 *    иначе, чем узел.
 *
 *   node scripts/check-shared-graphql-types.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const SHARED_DIR = join(ROOT, 'components/extension-sdk/src/graphql');

/** Объявления типов схемы: имя и вид (выходной тип отдельно — ему нужен `@shareable`). */
const DECLARATIONS = [
  { kind: 'object', re: /@ObjectType\(\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g },
  { kind: 'input', re: /@InputType\(\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g },
  { kind: 'interface', re: /@InterfaceType\(\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g },
  { kind: 'enum', re: /registerEnumType\([^)]*?name:\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/gs },
  { kind: 'union', re: /createUnionType\(\s*\{[^}]*?name:\s*['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/gs },
];

function declarationsIn(text) {
  const out = [];
  for (const { kind, re } of DECLARATIONS) {
    for (const m of text.matchAll(re)) out.push({ kind, name: m[1], index: m.index });
  }
  return out;
}

/** Файлы TypeScript из репозитория (без тестов и объявлений): `git ls-files` не видит сборки и зависимости. */
function tsFiles(dir) {
  const out = execFileSync('git', ['ls-files', '-z', '--', `${relative(ROOT, dir)}/*.ts`], { cwd: ROOT, encoding: 'utf8' });
  return out
    .split('\0')
    .filter((f) => f && !/\.(spec|test)\.ts$/.test(f) && !f.endsWith('.d.ts') && !f.includes('/zeus/'))
    .map((f) => join(ROOT, f))
    // Файл удалён в рабочем дереве, но удаление ещё не в индексе.
    .filter((f) => existsSync(f));
}

const problems = [];
const rel = (p) => relative(ROOT, p);

// 1. Общие типы и пометка @shareable у выходных.
const shared = new Map();
for (const file of tsFiles(SHARED_DIR)) {
  const text = readFileSync(file, 'utf8');
  for (const d of declarationsIn(text)) {
    shared.set(d.name, rel(file));
    if (d.kind === 'object') {
      // Декораторы класса стоят рядом: @ObjectType(...) и @Directive('@shareable').
      const around = text.slice(d.index, d.index + 200);
      if (!/@Directive\(\s*['"`]@shareable['"`]\s*\)/.test(around)) {
        problems.push(`${rel(file)}: выходной тип ${d.name} без @Directive('@shareable') — ядро и приложение не смогут отдавать его оба`);
      }
    }
  }
}
if (shared.size === 0) problems.push(`в ${rel(SHARED_DIR)} не найдено ни одного общего типа`);

// 2. Вторые копии общих типов в монорепе.
for (const root of ['components']) {
  for (const file of tsFiles(join(ROOT, root))) {
    if (file.startsWith(SHARED_DIR)) continue;
    const text = readFileSync(file, 'utf8');
    if (!/@ObjectType|@InputType|@InterfaceType|registerEnumType|createUnionType/.test(text)) continue;
    for (const d of declarationsIn(text)) {
      if (shared.has(d.name)) {
        problems.push(
          `${rel(file)}: тип ${d.name} уже объявлен в ${shared.get(d.name)} — берите его из @coopenomics/extension-sdk/graphql (ядро — из @coopenomics/extension-kit)`,
        );
      }
    }
  }
}

// 3. Список общих типов в правиле схемы равен объявлениям.
const RULES_FILE = join(ROOT, 'components/extension-sdk/src/subgraph-rules/index.ts');
const listMatch = readFileSync(RULES_FILE, 'utf8').match(/SHARED_SCHEMA_TYPES[^=]*=\s*\[([^\]]*)\]/);
if (!listMatch) {
  problems.push(`${rel(RULES_FILE)}: не найден список SHARED_SCHEMA_TYPES`);
} else {
  const listed = new Set([...listMatch[1].matchAll(/['"`]([A-Za-z_][A-Za-z0-9_]*)['"`]/g)].map((m) => m[1]));
  for (const name of shared.keys()) {
    if (!listed.has(name)) problems.push(`${rel(RULES_FILE)}: общий тип ${name} не внесён в SHARED_SCHEMA_TYPES`);
  }
  for (const name of listed) {
    if (!shared.has(name)) problems.push(`${rel(RULES_FILE)}: ${name} в SHARED_SCHEMA_TYPES, но в ${rel(SHARED_DIR)} не объявлен`);
  }
}

// 4. Одна версия библиотеки сведения у набора издателя и оркестратора.
const specOf = (pkg) => {
  const j = JSON.parse(readFileSync(join(ROOT, 'components', pkg, 'package.json'), 'utf8'));
  return { ...j.dependencies, ...j.devDependencies }['@apollo/composition'];
};
const kitSpec = specOf('app-kit');
const orchestratorSpec = specOf('orchestrator');
if (kitSpec !== orchestratorSpec) {
  problems.push(
    `@apollo/composition: у app-kit ${kitSpec}, у оркестратора ${orchestratorSpec} — проверка выпуска сводила бы схемы иначе, чем узел`,
  );
}

if (problems.length > 0) {
  console.error('Общие типы схемы платформы: нарушения');
  for (const p of problems) console.error(`  ✗ ${p}`);
  process.exit(1);
}
console.log(`Общие типы схемы платформы: ${shared.size} типов объявлены один раз, выходные помечены @shareable`);
