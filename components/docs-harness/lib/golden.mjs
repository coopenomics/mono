// Голден-ассеты документации: снимки-эталоны и их SHA-256.
//
// Золотые файлы — сами PNG в components/docs/docs/assets (то, что видят на
// сайте). Рядом в components/docs-harness/golden-assets.json хранится карта
// «путь кадра → sha256», чтобы быстро замечать изменение эталона и не
// перезаписывать его молча. Установка одобренных кадров (lib/install.mjs)
// обновляет запись автоматически; ручная проверка — bin/golden.mjs --check.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const HARNESS_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_DOCS_ROOT = path.resolve(HARNESS_ROOT, '..', 'docs', 'docs');
export const DEFAULT_GOLDEN_PATH = path.join(HARNESS_ROOT, 'golden-assets.json');

export function sha256FileSync(file) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

export async function sha256File(file) {
  const buf = await fsp.readFile(file);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function posix(rel) {
  return rel.split(path.sep).join('/');
}

export function listPngAssets(docsRoot = DEFAULT_DOCS_ROOT) {
  const base = path.join(docsRoot, 'assets');
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.png')) {
        out.push(posix(path.relative(docsRoot, full)));
      }
    }
  };
  walk(base);
  return out.sort();
}

export function computeGoldenAssets(docsRoot = DEFAULT_DOCS_ROOT) {
  const assets = {};
  for (const rel of listPngAssets(docsRoot)) {
    assets[rel] = sha256FileSync(path.join(docsRoot, rel));
  }
  return assets;
}

export function readGolden(manifestPath = DEFAULT_GOLDEN_PATH) {
  if (!fs.existsSync(manifestPath)) return { version: 1, assets: {} };
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  return { version: raw.version ?? 1, assets: raw.assets ?? {} };
}

export function writeGolden(assets, manifestPath = DEFAULT_GOLDEN_PATH) {
  const sorted = Object.fromEntries(Object.entries(assets).sort(([a], [b]) => a.localeCompare(b)));
  const doc = { version: 1, assets: sorted };
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  return doc;
}

export function updateGoldenForAssets(docsRoot, assetsDir, files, manifestPath = DEFAULT_GOLDEN_PATH) {
  const { version, assets } = readGolden(manifestPath);
  for (const file of files ?? []) {
    const rel = posix(path.join(assetsDir, file));
    const full = path.join(docsRoot, rel);
    if (!fs.existsSync(full)) continue;
    assets[rel] = sha256FileSync(full);
  }
  return writeGolden(assets, manifestPath);
}

export function checkGolden(docsRoot = DEFAULT_DOCS_ROOT, manifestPath = DEFAULT_GOLDEN_PATH) {
  const golden = readGolden(manifestPath);
  const actual = computeGoldenAssets(docsRoot);
  const missing = [];
  const extra = [];
  const changed = [];
  for (const [rel, hash] of Object.entries(actual)) {
    if (!(rel in golden.assets)) missing.push(rel);
    else if (golden.assets[rel] !== hash) changed.push(rel);
  }
  for (const rel of Object.keys(golden.assets)) {
    if (!(rel in actual)) extra.push(rel);
  }
  return { golden, actual, missing: missing.sort(), extra: extra.sort(), changed: changed.sort() };
}
