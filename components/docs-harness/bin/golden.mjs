#!/usr/bin/env node
/**
 * Проверка и обновление голден-манифеста кадров документации.
 *
 *   node bin/golden.mjs --check [--docs-root=...] [--manifest=...]
 *   node bin/golden.mjs --update [--docs-root=...] [--manifest=...]
 *
 * `--check` — для CI/храповика: каждый PNG в docs/assets должен быть в
 * golden-assets.json с тем же SHA-256. Изменил кадр — обнови голден (это
 * делает lib/install.mjs после одобрения/вычитки) либо верни прежний файл.
 * `--update` — переснять весь манифест после утверждённого обновления кадров.
 */
import path from 'node:path';
import { checkGolden, DEFAULT_DOCS_ROOT, DEFAULT_GOLDEN_PATH, writeGolden } from '../lib/golden.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
const docsRoot = path.resolve(opt('docs-root', DEFAULT_DOCS_ROOT));
const manifestPath = path.resolve(opt('manifest', DEFAULT_GOLDEN_PATH));

if (!args.includes('--check') && !args.includes('--update')) {
  console.error('Usage: node bin/golden.mjs --check|--update [--docs-root=…] [--manifest=…]');
  process.exit(2);
}

if (args.includes('--update')) {
  const result = checkGolden(docsRoot, manifestPath);
  writeGolden(result.actual, manifestPath);
  console.log(`✓ голден-манифест обновлён: ${Object.keys(result.actual).length} кадров → ${manifestPath}`);
  process.exit(0);
}

const result = checkGolden(docsRoot, manifestPath);
const problems = result.missing.length + result.extra.length + result.changed.length;
console.log(
  `Голден-кадры документации: в манифесте ${Object.keys(result.golden.assets).length}, ` +
    `в docs ${Object.keys(result.actual).length}, изменено ${result.changed.length}, ` +
    `новых ${result.missing.length}, лишних ${result.extra.length}`,
);
for (const rel of result.changed) console.log(`  ✗ изменён эталон: ${rel}`);
for (const rel of result.missing) console.log(`  ✗ новый кадр без голдена: ${rel}`);
for (const rel of result.extra) console.log(`  ✗ лишний кадр в голдене: ${rel}`);
if (problems > 0) {
  console.log('Обнови кадры через lib/install.mjs (или node bin/golden.mjs --update) после вычитки/одобрения.');
  process.exit(1);
}
