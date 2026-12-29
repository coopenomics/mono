#!/usr/bin/env node
// Builds a deterministic inventory of UI polish units for components/desktop.
// No external dependencies. Reads source files only; writes one JSON report.
//
// Usage:
//   node scripts/ui-polish/inventory.mjs
//   node scripts/ui-polish/inventory.mjs --out .impeccable/polish/queue.json
//   node scripts/ui-polish/inventory.mjs --detector /tmp/imp-desktop.json
//
// The queue is a starting point for autonomous batches. It does not edit code.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SCAN_ROOTS = ['src', 'extensions'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.quasar', '.git', 'coverage']);
const UI_EXTENSIONS = ['.vue', '.scss', '.css'];
const RAW_QUASAR = ['q-btn', 'q-input', 'q-select', 'q-card', 'q-table', 'q-chip', 'q-badge', 'q-dialog', 'q-banner', 'q-checkbox'];

function parseArgs(argv) {
  const args = { out: '.impeccable/polish/queue.json', detector: null, limit: 25 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out') args.out = argv[++i];
    else if (a === '--detector') args.detector = argv[++i];
    else if (a === '--limit') args.limit = Number(argv[++i]) || args.limit;
  }
  return args;
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const info = statSync(full);
    if (info.isDirectory()) walk(full, out);
    else if (UI_EXTENSIONS.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

function countMatches(source, regex) {
  const m = source.match(regex);
  return m ? m.length : 0;
}

function countRawQuasar(source) {
  const template = source.match(/<template(?:\s+lang=["']pug["'])?[^>]*>([\s\S]*?)<\/template>/);
  if (!template) return { total: 0, byTag: {} };
  const body = template[1];
  const byTag = {};
  let total = 0;
  for (const tag of RAW_QUASAR) {
    const html = new RegExp(`<${tag}(?=[\\s>])`, 'g');
    const pug = new RegExp(`(?:^|\\n)[ \\t]*${tag}(?=[\\s(.\\]]|$)`, 'g');
    const count = countMatches(body, html) + countMatches(body, pug);
    if (count) {
      byTag[tag] = count;
      total += count;
    }
  }
  return { total, byTag };
}

function makeUnit(file) {
  const rel = relative(DESKTOP_ROOT, file).split(sep).join('/');
  const dir = dirname(rel).replace(/\/ui$/, '');
  if (rel.startsWith('src/pages/_dev/')) return 'src/pages/_dev';
  if (rel.startsWith('src/') || rel.startsWith('extensions/')) return dir;
  return rel;
}

function classify(rel) {
  if (rel.startsWith('extensions/')) return 'extension';
  if (rel.startsWith('src/pages/')) return 'page';
  if (rel.startsWith('src/widgets/')) return 'widget';
  if (rel.startsWith('src/features/')) return 'feature';
  if (rel.startsWith('src/shared/ui/')) return 'shared-ui';
  if (rel.startsWith('src/entities/')) return 'entity';
  if (rel.startsWith('src/app/')) return 'app';
  if (rel.startsWith('src/')) return 'src-ui';
  return 'other';
}

function loadDetector(path) {
  if (!path) return null;
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.findings || raw.results || [];
  const map = new Map();
  for (const item of list) {
    const file = item.file ? relative(DESKTOP_ROOT, resolve(item.file)).split(sep).join('/') : '';
    if (!file) continue;
    const entry = map.get(file) || { warnings: 0, advisories: 0, rules: [] };
    if (item.advisory) entry.advisories += 1;
    else entry.warnings += 1;
    entry.rules.push(item.antipattern || item.rule || item.id || 'unknown');
    map.set(file, entry);
  }
  return map;
}

const args = parseArgs(process.argv.slice(2));
const detector = loadDetector(args.detector);
const files = SCAN_ROOTS.flatMap((root) => walk(join(DESKTOP_ROOT, root))).sort();
const units = new Map();
const summary = {
  generatedAt: new Date().toISOString(),
  root: 'components/desktop',
  scannedFiles: files.length,
  vueFiles: 0,
  units: 0,
  rawQuasarFiles: 0,
  rawQuasarHits: 0,
  fontAwesomeFiles: 0,
  fontAwesomeHits: 0,
  hardcodedHexFiles: 0,
  hardcodedHexHits: 0,
  forbiddenTokenFiles: 0,
  detector: detector ? { files: detector.size } : null,
};

for (const full of files) {
  const rel = relative(DESKTOP_ROOT, full).split(sep).join('/');
  if (rel.startsWith('src/pages/_dev/')) continue;
  const source = readFileSync(full, 'utf8');
  const unitId = makeUnit(full);
  const isVue = rel.endsWith('.vue');
  const isExcludedFromRaw = rel.startsWith('src/shared/ui/') || rel.startsWith('src/pages/_dev/');
  const raw = isVue && !isExcludedFromRaw ? countRawQuasar(source) : { total: 0, byTag: {} };
  const fa = countMatches(source, /\bfa-[a-z0-9-]+/g);
  const hex = isVue || rel.endsWith('.scss') || rel.endsWith('.css')
    ? countMatches(source, /#[0-9a-fA-F]{3,8}\b/g)
    : 0;
  const forbidden = /--(?:mp|tr|ds)-/.test(source) ? 1 : 0;
  const det = detector?.get(rel) || null;

  const entry = units.get(unitId) || {
    id: unitId,
    kind: classify(rel),
    status: 'pending',
    score: 0,
    files: [],
    findings: {
      rawQuasarFiles: 0,
      rawQuasarHits: 0,
      rawQuasarByTag: {},
      fontAwesomeHits: 0,
      hardcodedHexHits: 0,
      forbiddenTokenFiles: 0,
      detectorWarnings: 0,
      detectorAdvisories: 0,
    },
  };

  entry.files.push({ path: rel, rawQuasar: raw.total, fontAwesome: fa, hardcodedHex: hex, detectorWarnings: det?.warnings || 0, detectorAdvisories: det?.advisories || 0 });
  if (isVue) summary.vueFiles += 1;
  if (raw.total) {
    entry.findings.rawQuasarFiles += 1;
    entry.findings.rawQuasarHits += raw.total;
    for (const [tag, count] of Object.entries(raw.byTag)) {
      entry.findings.rawQuasarByTag[tag] = (entry.findings.rawQuasarByTag[tag] || 0) + count;
    }
    summary.rawQuasarFiles += 1;
    summary.rawQuasarHits += raw.total;
  }
  if (fa) {
    entry.findings.fontAwesomeHits += fa;
    summary.fontAwesomeFiles += 1;
    summary.fontAwesomeHits += fa;
  }
  if (hex) {
    entry.findings.hardcodedHexHits += hex;
    summary.hardcodedHexFiles += 1;
    summary.hardcodedHexHits += hex;
  }
  if (forbidden) {
    entry.findings.forbiddenTokenFiles += 1;
    summary.forbiddenTokenFiles += 1;
  }
  if (det) {
    entry.findings.detectorWarnings += det.warnings;
    entry.findings.detectorAdvisories += det.advisories;
  }
  units.set(unitId, entry);
}

for (const unit of units.values()) {
  const f = unit.findings;
  unit.score =
    f.rawQuasarHits * 2 +
    f.fontAwesomeHits * 1 +
    f.hardcodedHexHits * 2 +
    f.forbiddenTokenFiles * 5 +
    f.detectorWarnings * 5 +
    f.detectorAdvisories * 0.5;
  unit.score = Number(unit.score.toFixed(2));
  unit.files.sort((a, b) => b.rawQuasar + b.fontAwesome + b.hardcodedHex + b.detectorWarnings * 5 - (a.rawQuasar + a.fontAwesome + a.hardcodedHex + a.detectorWarnings * 5) || a.path.localeCompare(b.path));
}

const sorted = [...units.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
summary.units = sorted.length;
const output = { summary, units: sorted };
const outPath = resolve(DESKTOP_ROOT, args.out);
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`);

console.log(`Scanned ${summary.scannedFiles} files (${summary.vueFiles} .vue), ${summary.units} units`);
console.log(`Raw Quasar: ${summary.rawQuasarHits} hits in ${summary.rawQuasarFiles} files`);
console.log(`FontAwesome: ${summary.fontAwesomeHits} hits in ${summary.fontAwesomeFiles} files`);
console.log(`Hardcoded hex: ${summary.hardcodedHexHits} hits in ${summary.hardcodedHexFiles} files`);
console.log(`Queue written: ${outPath}`);
console.log(`\nTop ${args.limit} units:`);
for (const unit of sorted.slice(0, args.limit)) {
  const f = unit.findings;
  console.log(`${String(unit.score).padStart(6)}  ${unit.kind.padEnd(10)} ${unit.id}  files=${unit.files.length} q=${f.rawQuasarHits} fa=${f.fontAwesomeHits} hex=${f.hardcodedHexHits} warn=${f.detectorWarnings}`);
}
