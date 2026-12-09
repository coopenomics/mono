#!/usr/bin/env node
/**
 * Ворота выпуска по blackbox (C28-111, слово владельца 09.12.2026).
 *
 *   testnet — зелёные ядро и наборы, которые задевают изменения с прошлого
 *             выпуска (scripts/blackbox/select-suites.mjs);
 *   main    — зелёные все наборы и задание «каталог и биллинг» на том же коммите.
 *
 * Зачёт складывается из всех запусков workflow Blackbox на коммите: ночной
 * полный и ручной по наборам засчитываются вместе. Нет зелёного набора —
 * ворота запускают недостающее на теге выпуска (workflow_dispatch) и
 * закрываются: повторите выпуск после зелёного исхода. Запуск уже идёт —
 * второй не запускается.
 *
 * Использование:
 *   node scripts/blackbox/release-gate.mjs <testnet|main> <sha> [--dry]
 *   --dry — только проверить, недостающее не запускать.
 * Выход: 0 — ворота открыты; 1 — наборы красные; 3 — запуск идёт или начат.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { AREAS, registryAreaPaths, selectSuites } from './select-suites.mjs';

const REPO = 'coopenomics/mono';
const GITEA_MIRROR_SYNC = 'https://git.coopenomics.world/api/v1/repos/C9S/mono/push_mirrors-sync';
const ALL = ['core', ...AREAS];
const CATALOG_JOBS = ['catalog / two-coop', 'catalog / billing-e2e'];

const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();
const git = (...args) => sh('git', args);
const gh = (...args) => sh('gh', args);

/** Тег выпуска на коммите (v…), либо пусто. */
function releaseTag(sha) {
  return git('tag', '--points-at', sha, '--list', 'v*').split('\n').filter(Boolean)[0] ?? '';
}

/** Что требуется: наборы и признак каталога. */
function required(target, sha) {
  if (target === 'main') return { suites: ALL, catalog: true, base: '' };
  const base = git('describe', '--tags', '--abbrev=0', '--match', 'v*', `${sha}^`);
  const files = git('diff', '--name-only', `${base}...${sha}`).split('\n').filter(Boolean);
  const { suites } = selectSuites(files, registryAreaPaths(git('rev-parse', '--show-toplevel')));
  return { suites, catalog: false, base };
}

/** Зачёт по всем запускам Blackbox на коммите: зелёные наборы, идущие наборы. */
function coverage(sha) {
  const runs = JSON.parse(gh('api', `repos/${REPO}/actions/workflows/blackbox.yaml/runs?head_sha=${sha}&per_page=30`)).workflow_runs ?? [];
  const green = new Set();
  const running = new Set();
  const red = new Set();
  for (const run of runs) {
    const jobs = JSON.parse(gh('api', `repos/${REPO}/actions/runs/${run.id}/jobs?per_page=50`)).jobs ?? [];
    for (const job of jobs) {
      // «blackbox (core)» — набор матрицы; «blackbox» без набора — прежний запуск всех фаз на одном стенде.
      const m = /^blackbox(?: \((\w+)\))?$/.exec(job.name);
      const keys = m ? (m[1] ? [m[1]] : ALL) : CATALOG_JOBS.includes(job.name) ? [job.name] : [];
      for (const key of keys) {
        if (job.status !== 'completed') running.add(key);
        else if (job.conclusion === 'success') green.add(key);
        else red.add(key);
      }
    }
  }
  return { green, running, red };
}

function mirrorSync() {
  const cfg = join(homedir(), '.config/tea/config.yml');
  if (!existsSync(cfg)) return;
  const token = /token: ([A-Za-z0-9]+)/.exec(readFileSync(cfg, 'utf8'))?.[1];
  if (!token) return;
  try {
    sh('curl', ['-s', '-o', '/dev/null', '-X', 'POST', '-H', `Authorization: token ${token}`, GITEA_MIRROR_SYNC]);
  } catch {
    // Зеркало синхронизируется и само; запуск по тегу дождётся его.
  }
}

function main() {
  const [target, sha] = process.argv.slice(2);
  if (!['testnet', 'main'].includes(target) || !sha) {
    console.error('Использование: release-gate.mjs <testnet|main> <sha>');
    process.exit(2);
  }
  const need = required(target, sha);
  const keys = [...need.suites, ...(need.catalog ? CATALOG_JOBS : [])];
  const { green, running, red } = coverage(sha);
  const missing = keys.filter((k) => !green.has(k));
  console.log(`Blackbox для ${target}: требуются ${keys.join(', ')}${need.base ? ` (изменения с ${need.base})` : ''}.`);
  if (missing.length === 0) {
    console.log('Ворота открыты: все наборы зелёные на этом коммите.');
    return;
  }
  const inFlight = missing.filter((k) => running.has(k));
  if (inFlight.length > 0) {
    console.log(`Ворота закрыты: идёт запуск — ${inFlight.join(', ')}. Повторите выпуск после зелёного исхода.`);
    process.exit(3);
  }
  const failed = missing.filter((k) => red.has(k));
  if (failed.length > 0) console.log(`Красные на этом коммите: ${failed.join(', ')}.`);
  const tag = releaseTag(sha);
  if (!tag) {
    console.log(`Ворота закрыты: у коммита ${sha.slice(0, 9)} нет тега выпуска — нечем запустить blackbox. Сначала pnpm run cut.`);
    process.exit(1);
  }
  if (process.argv.includes('--dry')) {
    console.log('Ворота закрыты (--dry: запуск не начат).');
    process.exit(1);
  }
  mirrorSync();
  const suite = target === 'main' ? 'all' : 'auto';
  const args = ['workflow', 'run', 'blackbox.yaml', '-R', REPO, '--ref', tag, '-f', `suite=${suite}`];
  if (need.base) args.push('-f', `base=${need.base}`);
  gh(...args);
  console.log(`Ворота закрыты: запущен blackbox (${suite}) на ${tag}. Повторите выпуск после зелёного исхода:`);
  console.log(`  gh run list -R ${REPO} --workflow blackbox.yaml --limit 3`);
  process.exit(failed.length > 0 ? 1 : 3);
}

main();
