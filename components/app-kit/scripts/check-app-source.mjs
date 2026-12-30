#!/usr/bin/env node
/**
 * Храповик исходников приложения каталога — до выпуска.
 *
 *   node check-app-source.mjs [папка приложения] [--update]
 *
 * Правила платформы, которые приложение держит не по памяти, а проверкой:
 * каждое правило считает нарушения в `backend/src` (без тестов). Снимок
 * нарушений — файл `app-kit.baseline.json` в корне приложения: число по
 * каждому правилу может только уменьшаться. Новое нарушение роняет выпуск;
 * исправленное — повод обновить снимок (`--update`), и снимок не обновится,
 * если число записанного правила выросло. Без снимка допустимо ноль
 * нарушений; `--update` фиксирует текущее состояние правила, которого в
 * снимке нет (первый снимок, новое правило набора).
 *
 * Правила:
 *  - `nest-exception` — отказ приложения только `AppError` (или его
 *    наследник `DomainError`) с кодом из словаря. Голое исключение Nest
 *    (`throw new NotFoundException(…)`, `extends HttpException`) в ответе
 *    подграфа GraphQL теряет код: клиент получает `INTERNAL_SERVER_ERROR`
 *    или `FORBIDDEN` вместо кода приложения (03.12.2026, «Карта кооператора»:
 *    коды отказов входа по карте не доходили до стола).
 *  - `local-platform` — общий слой приложения берётся из SDK
 *    (`@coopenomics/extension-sdk`): `AppError`, `AppPlatformModule`,
 *    `RightsGuard`/`hasRight`/`memberRolesOf`, `AppDatabaseModule`,
 *    `LiveChangesPlugin`, журнал
 *    `APP_LOGGER`. Своя копия слоя в приложении запрещена: до 04.12.2026
 *    (487-50) каждое приложение держало копию `backend/src/platform/`, копии
 *    расходились, и одно из приложений отказывало без кода.
 *  - `package-source` — публичные пакеты mono (SDK, ui-kit, cooptypes…) в
 *    `backend/package.json` и `frontend/package.json` — только версией из npm.
 *    Ссылка `file:` (архивы в `vendor/`) кладёт в git сборку неизвестного
 *    происхождения, ссылку `link:` (чекаут mono, `app-kit link`) сборка
 *    образа и CI не находят. Промежуточные версии из dev mono публикует
 *    CI mono с меткой `dev` (`app-kit sdk dev`). Граница, а не долг: снимок
 *    это правило не ослабляет, допустим ноль (487-50, 04.12.2026).
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const args = process.argv.slice(2);
const update = args.includes('--update');
const appDir = args.find((a) => !a.startsWith('--')) ?? process.cwd();
const srcDir = join(appDir, 'backend', 'src');
const baselinePath = join(appDir, 'app-kit.baseline.json');

const RULES = [
  {
    id: 'nest-exception',
    title: 'отказ — только AppError с кодом, без исключений Nest',
    patterns: [/throw\s+new\s+[A-Za-z]*Exception\s*\(/, /new\s+HttpException\s*\(/, /extends\s+HttpException\b/],
  },
  {
    id: 'local-platform',
    title: 'общий слой приложения — из @coopenomics/extension-sdk, без своей копии',
    patterns: [
      /class\s+\w+\s+extends\s+GraphQLError\b/,
      /class\s+(RightsGuard|LiveChangesPlugin)\b/,
      /function\s+(hasRight|memberRolesOf|changeOf)\s*\(/,
      /implements\s+(ILoggerPort|KyselyPlugin)\b/,
      /new\s+PostgresDialect\s*\(/,
    ],
  },
  {
    id: 'package-source',
    title: 'пакеты mono — версией из npm, без file: и link: (app-kit sdk dev; app-kit unlink)',
    manifests: true,
    strict: true,
    patterns: [/"(@coopenomics\/(app-kit|auth|extension-kit|extension-sdk|i18n|innercoop|intercoop|jurisdictions|notifications|sdk|ui-kit)|cooptypes)"\s*:\s*"(file|link):/],
  },
];

/** Манифесты частей приложения: по ним правило `package-source`. */
const MANIFESTS = ['backend/package.json', 'frontend/package.json'].map((m) => join(appDir, m)).filter((m) => existsSync(m));

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.ts$/.test(name) && !/\.(spec|test)\.ts$/.test(name)) out.push(path);
  }
  return out;
}

const files = walk(srcDir);
const found = Object.fromEntries(RULES.map((r) => [r.id, []]));
for (const file of [...files, ...MANIFESTS]) {
  const manifest = file.endsWith('package.json');
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      if (Boolean(rule.manifests) !== manifest) continue;
      if (rule.patterns.some((re) => re.test(line))) found[rule.id].push(`${relative(appDir, file)}:${i + 1}`);
    }
  });
}

const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : {};
let failed = false;
let lowered = false;
for (const rule of RULES) {
  const now = found[rule.id].length;
  const allowed = rule.strict ? 0 : Number(baseline[rule.id] ?? 0);
  if (now > allowed) {
    failed = true;
    console.error(`✗ ${rule.id}: ${rule.title} — было ${allowed}, стало ${now}`);
    for (const at of found[rule.id]) console.error(`    ${at}`);
  } else if (now < allowed) {
    lowered = true;
    console.error(`• ${rule.id}: нарушений стало меньше (${allowed} → ${now}) — обновите снимок: app-kit check --update`);
  }
}

if (update) {
  // Снимок фиксирует текущее состояние правила, которого в нём ещё нет (первый
  // снимок, новое правило набора); записанное правило число только уменьшает.
  // Ноль тоже записывается: отсутствие правила в снимке значит «правило новое».
  const grown = RULES.filter((r) => r.id in baseline && found[r.id].length > Number(baseline[r.id]));
  if (grown.length) {
    console.error(`✗ снимок не обновлён: нарушений стало больше (${grown.map((r) => r.id).join(', ')})`);
    process.exit(1);
  }
  const next = Object.fromEntries(RULES.filter((r) => !r.strict).map((r) => [r.id, found[r.id].length]));
  if (RULES.some((r) => r.strict && found[r.id].length > 0)) {
    console.error('✗ снимок не обновлён: граница без снимка нарушена');
    process.exit(1);
  }
  writeFileSync(baselinePath, JSON.stringify(next, null, 2) + '\n');
  console.error(`снимок ${relative(process.cwd(), baselinePath) || baselinePath}: ${JSON.stringify(next)}`);
  process.exit(0);
}
if (failed) process.exit(1);
if (!lowered) console.error(`исходники приложения: правила платформы соблюдены (${files.length} файлов)`);
