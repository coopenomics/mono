#!/usr/bin/env node
// Гейт «канон UI desktop» (храповик по снимку долга).
//
// Защищает components/desktop/{src,extensions} от появления новых нарушений
// канона MONO Platform v2:
//   - raw-quasar: сырые q-btn/q-input/q-select/q-card/q-table/q-markup-table/
//     q-chip/q-badge/q-dialog/q-banner/q-checkbox и голый <table> вместо обёрток @coopenomics/ui-kit;
//   - fontawesome: иконки fa-* вместо Material Icons (q-icon);
//   - hardcoded-hex: сырые #hex цвета в стилях вместо токенов var(--p-*);
//   - forbidden-token: удалённые словари токенов --mp-*, --tr-*, --ds-*;
//   - quasar-override: локальные переопределения .q-btn/.q-card/.q-notification;
//   - decorative-effect: стекломорфизм (backdrop-filter: blur), градиентный текст и градиенты в экранах;
//   - accent-strip: толстая цветная боковая/верхняя полоса (>=3px) на карточках и баннерах;
//   - raw-rgba: сырые rgb()/rgba() в стилях вместо токенов --p-line*/--p-*-soft;
//   - tiny-text: нечитаемый шрифт меньше 11px (минимум канона — 11px eyebrow / 12px meta).
//
// Долг зафиксирован пофайлово в scripts/lib/ui-canon-baseline.json.
// Вердикт роняет любой РОСТ долга (новый файл с нарушением или рост счётчика
// в существующем файле). После зачистки долга обновите снимок:
//   node scripts/check-ui-canon.mjs --update
// Снимок не обновится, если долг где-то вырос.
//
// Запуск: node scripts/check-ui-canon.mjs   (входит в `pnpm check`)

import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = join(REPO_ROOT, 'scripts/lib/ui-canon-baseline.json');
const ROOTS = ['components/desktop/src', 'components/desktop/extensions'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.quasar', 'coverage']);
const UI_EXTS = ['.vue', '.scss', '.css'];

const RAW_QUASAR_MAP = {
  'q-btn': 'BaseButton',
  'q-input': 'BaseInput',
  'q-select': 'BaseSelect',
  'q-card': 'BaseCard',
  'q-table': 'BaseTable',
  'q-markup-table': 'BaseMarkupTable',
  'q-chip': 'BaseChip',
  'q-badge': 'BaseBadge',
  'q-dialog': 'BaseDialog',
  'q-banner': 'PageHint / BaseBanner',
  'q-checkbox': 'BaseCheckbox',
};

const HINTS = {
  'raw-quasar': 'замените сырой Quasar/<table> на обёртку из @coopenomics/ui-kit (BaseButton, BaseInput, BaseCard, BaseTable, PageHint/BaseBanner и др.)',
  fontawesome: 'замените fa-* на Material Icons в q-icon(name="...")',
  'hardcoded-hex': 'замените сырой #hex в стилях на токен var(--p-*) из components/ui-kit/src/css/tokens.css',
  'forbidden-token': 'удалите запрещённый токен (--mp-*/--tr-*/--ds-*), используйте --p-*',
  'quasar-override': 'уберите локальное переопределение .q-btn/.q-card/.q-notification — стили Quasar централизованы в quasar-canon.css',
  'decorative-effect': 'уберите AI-слоп эффект (backdrop-filter: blur, background-clip: text, linear/radial-gradient) — поверхности MONO плоские на токенах --p-*',
  'accent-strip': 'уберите цветную акцентную полосу (>=3px border-left/border-top) — используйте мягкую заливку --p-*-soft или бейдж',
  'raw-rgba': 'замените сырой rgb()/rgba() на токен var(--p-line*), var(--p-*-soft) или var(--p-overlay)',
  'tiny-text': 'увеличьте шрифт минимум до 11px (eyebrow) или 12px (var(--p-fs-meta))',
};

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) walk(full, out);
    else if (UI_EXTS.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function extractTemplate(source) {
  const m = source.match(/<template(?:\s+[^>]*)?>([\s\S]*?)<\/template>/);
  return m ? m[1] : '';
}

function extractStyles(source, isVue) {
  if (!isVue) return source;
  const blocks = [];
  const re = /<style(?:\s+[^>]*)?>([\s\S]*?)<\/style>/g;
  let m;
  while ((m = re.exec(source)) !== null) blocks.push(m[1]);
  return blocks.join('\n');
}

function countRawQuasar(template) {
  if (!template) return 0;
  let total = 0;
  for (const tag of Object.keys(RAW_QUASAR_MAP)) {
    const html = new RegExp(`<${tag}(?=[\\s>])`, 'g');
    const pug = new RegExp(`(?:^|\\n)[ \\t]*${tag}(?=[\\s(.\\]]|$)`, 'g');
    total += (template.match(html)?.length || 0) + (template.match(pug)?.length || 0);
  }
  // Голый <table> в шаблоне (HTML или Pug)
  const rawHtmlTable = template.match(/<table(?=[\s>])/g)?.length || 0;
  const rawPugTable = template.match(/(?:^|\n)[ \t]*table(?=[\s(.[]|$)/g)?.length || 0;
  total += rawHtmlTable + rawPugTable;
  return total;
}

function countFontAwesome(source) {
  const m = source.match(/\bfa-(?:solid|regular|brands|light|thin|duotone|[a-z0-9-]+)\b/g);
  return m ? m.length : 0;
}

function countHexInStyles(styleText) {
  if (!styleText) return 0;
  const clean = stripCssComments(styleText).replace(/url\([^)]*\)/gi, '');
  const m = clean.match(/#[0-9a-fA-F]{3,8}\b/g);
  return m ? m.length : 0;
}

function countForbiddenTokens(source) {
  const m = source.match(/--(?:mp|tr|ds)-[a-z0-9-]+/g);
  return m ? m.length : 0;
}

function countQuasarOverrides(styleText) {
  if (!styleText) return 0;
  const clean = stripCssComments(styleText);
  const m = clean.match(/\.(?:q-btn|q-card|q-notification)(?=[\s.,:{>~+[])/g);
  return m ? m.length : 0;
}

function countDecorativeEffects(styleText) {
  if (!styleText) return 0;
  const clean = stripCssComments(styleText);
  const blur = clean.match(/backdrop-filter\s*:\s*[^;]*blur\(/gi)?.length || 0;
  const gradText = clean.match(/(?:-webkit-)?background-clip\s*:\s*text\b/gi)?.length || 0;
  const grad = clean.match(/\b(?:linear|radial|conic)-gradient\s*\(/gi)?.length || 0;
  return blur + gradText + grad;
}

function countAccentStrips(styleText) {
  if (!styleText) return 0;
  const clean = stripCssComments(styleText);
  const m = clean.match(/border-(?:left|top)\s*:\s*(?:[3-9]|\d{2,})px\s+solid\b/gi);
  return m ? m.length : 0;
}

function countRawRgba(styleText) {
  if (!styleText) return 0;
  const clean = stripCssComments(styleText);
  const m = clean.match(/\brgba?\s*\(/gi);
  return m ? m.length : 0;
}

function countTinyText(styleText) {
  if (!styleText) return 0;
  const clean = stripCssComments(styleText);
  const m = clean.match(/font-size\s*:\s*(?:[1-9]|10)(?:\.\d+)?px\b/gi);
  return m ? m.length : 0;
}

function measure() {
  const result = {};
  const files = ROOTS.flatMap((root) => walk(join(REPO_ROOT, root))).sort();

  for (const full of files) {
    const rel = relative(REPO_ROOT, full).split(sep).join('/');
    // Обёртки в shared/ui и живой эталон _dev/ui исключены из raw-quasar и quasar-override.
    const isSharedUi = rel.startsWith('components/desktop/src/shared/ui/');
    const isDevShowcase = rel.startsWith('components/desktop/src/pages/_dev/');
    if (isDevShowcase) continue;

    const source = readFileSync(full, 'utf8');
    const isVue = rel.endsWith('.vue');
    const template = isVue ? extractTemplate(source) : '';
    const styles = extractStyles(source, isVue);

    const counts = {};
    if (isVue && !isSharedUi) {
      const rq = countRawQuasar(template);
      if (rq > 0) counts['raw-quasar'] = rq;
    }
    const fa = countFontAwesome(source);
    if (fa > 0) counts.fontawesome = fa;

    const hex = countHexInStyles(styles);
    if (hex > 0) counts['hardcoded-hex'] = hex;

    const ft = countForbiddenTokens(source);
    if (ft > 0) counts['forbidden-token'] = ft;

    if (!isSharedUi) {
      const qo = countQuasarOverrides(styles);
      if (qo > 0) counts['quasar-override'] = qo;

      const de = countDecorativeEffects(styles);
      if (de > 0) counts['decorative-effect'] = de;

      const as = countAccentStrips(styles);
      if (as > 0) counts['accent-strip'] = as;

      const rgba = countRawRgba(styles);
      if (rgba > 0) counts['raw-rgba'] = rgba;

      const tiny = countTinyText(styles);
      if (tiny > 0) counts['tiny-text'] = tiny;
    }

    if (Object.keys(counts).length > 0) {
      result[rel] = counts;
    }
  }
  return result;
}

function sumAll(map) {
  let files = 0;
  let hits = 0;
  const byRule = {};
  for (const counts of Object.values(map)) {
    files += 1;
    for (const [rule, n] of Object.entries(counts)) {
      hits += n;
      byRule[rule] = (byRule[rule] || 0) + n;
    }
  }
  return { files, hits, byRule };
}

const current = measure();
const hasBaseline = existsSync(BASELINE);
let baseline = hasBaseline ? JSON.parse(readFileSync(BASELINE, 'utf8')) : {};

const regressions = [];
for (const [file, counts] of Object.entries(current)) {
  const prev = baseline[file] || {};
  for (const [rule, n] of Object.entries(counts)) {
    const prevN = prev[rule] || 0;
    if (n > prevN) {
      regressions.push({ file, rule, prev: prevN, next: n });
    }
  }
}

const curStats = sumAll(current);
const baseStats = sumAll(baseline);

if (process.argv.includes('--update')) {
  if (regressions.length > 0 && hasBaseline) {
    console.log('  снимок не обновлён: долг канона UI вырос');
    for (const r of regressions) {
      console.log(`    ✗ ${r.file} [${r.rule}]: ${r.prev} → ${r.next} (${HINTS[r.rule]})`);
    }
    process.exit(1);
  }
  writeFileSync(BASELINE, `${JSON.stringify(current, null, 2)}\n`);
  console.log(`  снимок записан: ${relative(REPO_ROOT, BASELINE)} (${curStats.files} файлов, ${curStats.hits} вхождений)`);
  process.exit(0);
}

const ruleSummary = Object.entries(curStats.byRule)
  .map(([k, v]) => `${k}=${v}`)
  .join(', ');
console.log(`  долг канона UI: ${curStats.hits} вхождений в ${curStats.files} файлах (в снимке ${baseStats.hits} / ${baseStats.files})${ruleSummary ? ` [${ruleSummary}]` : ''}`);

if (regressions.length > 0) {
  console.log('  обнаружены новые нарушения канона UI (MONO Platform v2):');
  for (const r of regressions) {
    console.log(`    ✗ ${r.file} [${r.rule}]: ${r.prev} → ${r.next}`);
    console.log(`      → ${HINTS[r.rule]}`);
  }
  process.exit(1);
}

if (curStats.hits < baseStats.hits || curStats.files < baseStats.files) {
  console.log('  долг снизился — обновите снимок: node scripts/check-ui-canon.mjs --update');
}
