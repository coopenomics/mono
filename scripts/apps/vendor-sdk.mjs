#!/usr/bin/env node
/**
 * Архивы SDK из ветки mono — в backend/vendor приложений каталога, без выпуска
 * mono (487-50).
 *
 *   node scripts/apps/vendor-sdk.mjs [--branch dev] [--run <id>] <каталог приложения>...
 *
 * Берёт артефакт app-sdk последнего успешного запуска workflow «App SDK pack»
 * ветки (`.github/workflows/app-sdk-pack.yaml`), кладёт архивы общего слоя в
 * backend/vendor каждого приложения под именем с коммитом mono, переписывает
 * ссылки в зависимостях и pnpm.overrides бэкенда и обновляет его lock-файл.
 *
 * Меняются только пакеты общего слоя: extension-sdk, innercoop, i18n — всегда
 * (SDK тянет их версией, которой может не быть в npm); extension-kit — если
 * бэкенд его использует. Фронт и прочие архивы не трогаются. Коммит — за
 * вызывающим.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REPO = 'coopenomics/mono';
const WORKFLOW = 'app-sdk-pack.yaml';
const ALWAYS = ['@coopenomics/extension-sdk', '@coopenomics/innercoop', '@coopenomics/i18n'];
const IF_USED = ['@coopenomics/extension-kit'];

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${(r.stderr || r.stdout || '').trim()}`);
  return r.stdout.trim();
}

const argv = process.argv.slice(2);
let branch = 'dev';
let runId = '';
const apps = [];
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--branch') branch = argv[++i];
  else if (argv[i] === '--run') runId = argv[++i];
  else apps.push(resolve(argv[i]));
}
if (apps.length === 0) {
  console.error('использование: vendor-sdk.mjs [--branch dev] [--run <id>] <каталог приложения>...');
  process.exit(2);
}

if (!runId) {
  runId = run('gh', ['run', 'list', '--repo', REPO, '--workflow', WORKFLOW, '--branch', branch, '--status', 'success', '--limit', '1', '--json', 'databaseId', '--jq', '.[0].databaseId']);
  if (!runId) throw new Error(`нет успешного запуска ${WORKFLOW} на ветке ${branch}: запустите gh workflow run ${WORKFLOW} --ref ${branch}`);
}
const dir = mkdtempSync(join(tmpdir(), 'app-sdk-'));
run('gh', ['run', 'download', runId, '--repo', REPO, '--name', 'app-sdk', '--dir', dir]);
const sha = readFileSync(join(dir, 'SHA'), 'utf8').trim().slice(0, 11);

/** Архивы артефакта: имя пакета → файл. */
const packed = new Map();
for (const file of readdirSync(dir).filter((f) => f.endsWith('.tgz'))) {
  const manifest = JSON.parse(run('tar', ['-xOzf', join(dir, file), 'package/package.json']));
  packed.set(manifest.name, { file, target: `${file.replace(/\.tgz$/, '')}-${sha}.tgz` });
}
console.log(`SDK из mono ${sha} (запуск ${runId}): ${[...packed.keys()].join(', ')}`);

for (const app of apps) {
  const backend = join(app, 'backend');
  const pkgPath = join(backend, 'package.json');
  if (!existsSync(pkgPath)) throw new Error(`${app}: нет backend/package.json`);
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const vendor = join(backend, 'vendor');
  pkg.pnpm ??= {};
  pkg.pnpm.overrides ??= {};
  const names = [...ALWAYS, ...IF_USED.filter((n) => pkg.dependencies?.[n] || pkg.pnpm.overrides[n])];
  for (const name of names) {
    const entry = packed.get(name);
    if (!entry) throw new Error(`в артефакте нет ${name}`);
    for (const ref of [pkg.dependencies?.[name], pkg.pnpm.overrides[name]]) {
      const old = typeof ref === 'string' && ref.startsWith('file:./vendor/') ? ref.slice('file:./vendor/'.length) : '';
      if (old && old !== entry.target && existsSync(join(vendor, old))) rmSync(join(vendor, old));
    }
    copyFileSync(join(dir, entry.file), join(vendor, entry.target));
    const ref = `file:./vendor/${entry.target}`;
    if (pkg.dependencies?.[name]) pkg.dependencies[name] = ref;
    pkg.pnpm.overrides[name] = ref;
  }
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  run('pnpm', ['install', '--lockfile-only', '--ignore-scripts'], { cwd: backend, stdio: ['ignore', 'pipe', 'pipe'] });
  console.log(`✓ ${app}: ${names.join(', ')}`);
}
rmSync(dir, { recursive: true, force: true });
