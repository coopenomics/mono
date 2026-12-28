#!/usr/bin/env node
// Управление журналом состояния автономной UI-полировки.
// Хранит прогресс в .impeccable/polish/state.json поверх queue.json.
//
// Команды:
//   node scripts/ui-polish/state.mjs sync
//   node scripts/ui-polish/state.mjs status
//   node scripts/ui-polish/state.mjs next [--kind page|extension|shared-ui] [--limit 5]
//   node scripts/ui-polish/state.mjs start <unitId>
//   node scripts/ui-polish/state.mjs finish <unitId> --change-type mechanical|visual --summary "..." [--commit <sha>] [--shots <json>]
//   node scripts/ui-polish/state.mjs skip <unitId> --reason "..."
//   node scripts/ui-polish/state.mjs needs-human <unitId> --reason "..."

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const QUEUE_PATH = resolve(DESKTOP_ROOT, '.impeccable/polish/queue.json');
const GLOBAL_STATE_DIR = join(homedir(), '.agents', 'state');
const STATE_PATH = process.env.UI_POLISH_STATE_PATH
  ? resolve(process.env.UI_POLISH_STATE_PATH)
  : existsSync(GLOBAL_STATE_DIR)
    ? join(GLOBAL_STATE_DIR, 'ui-polish-state.json')
    : resolve(DESKTOP_ROOT, '.impeccable/polish/state.json');

function loadJson(path, fallback) {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function saveState(state) {
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  state.updatedAt = new Date().toISOString();
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`);
}

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i += 1;
      }
    } else {
      positional.push(a);
    }
  }
  return { positional, flags };
}

function syncState() {
  const queue = loadJson(QUEUE_PATH, null);
  if (!queue) {
    console.error(`Очередь не найдена: ${QUEUE_PATH}. Сначала запустите node scripts/ui-polish/inventory.mjs`);
    process.exit(1);
  }
  const prev = loadJson(STATE_PATH, { version: 1, units: {} });
  const units = { ...(prev.units || {}) };
  let added = 0;
  for (const u of queue.units) {
    if (!units[u.id]) {
      units[u.id] = {
        id: u.id,
        kind: u.kind,
        score: u.score,
        status: 'pending',
        changeType: null,
        summary: null,
        reason: null,
        commit: null,
        shots: null,
        updatedAt: null,
      };
      added += 1;
    } else {
      units[u.id].kind = u.kind;
      units[u.id].score = u.score;
    }
  }
  const state = {
    version: 1,
    queueGeneratedAt: queue.summary.generatedAt,
    updatedAt: new Date().toISOString(),
    units,
  };
  saveState(state);
  console.log(`Синхронизировано: всего ${Object.keys(units).length} единиц (+${added} новых)`);
}

function showStatus() {
  const state = loadJson(STATE_PATH, null);
  if (!state) {
    console.error('Журнал ещё не создан. Запустите: node scripts/ui-polish/state.mjs sync');
    process.exit(1);
  }
  const counts = {};
  for (const u of Object.values(state.units)) {
    counts[u.status] = (counts[u.status] || 0) + 1;
  }
  console.log(`Всего единиц: ${Object.keys(state.units).length}`);
  for (const status of ['pending', 'in_progress', 'pr_open', 'done', 'skipped', 'needs_human']) {
    console.log(`  ${status.padEnd(12)} ${counts[status] || 0}`);
  }
}

function showNext(flags) {
  const state = loadJson(STATE_PATH, null);
  if (!state) {
    console.error('Журнал ещё не создан. Запустите: node scripts/ui-polish/state.mjs sync');
    process.exit(1);
  }
  const limit = Number(flags.limit || 5);
  const kind = flags.kind || null;
  const list = Object.values(state.units)
    .filter((u) => u.status === 'pending' && (!kind || u.kind === kind))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);

  for (const u of list) {
    console.log(`${String(u.score).padStart(6)}  ${u.kind.padEnd(10)} ${u.id}`);
  }
}

function updateUnit(unitId, patch) {
  const state = loadJson(STATE_PATH, null);
  if (!state) {
    console.error('Журнал ещё не создан. Запустите: node scripts/ui-polish/state.mjs sync');
    process.exit(1);
  }
  const cur = state.units[unitId] || {
    id: unitId,
    kind: 'other',
    score: 0,
    status: 'pending',
  };
  state.units[unitId] = {
    ...cur,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  saveState(state);
  console.log(`${unitId} → ${state.units[unitId].status}`);
}

const { positional, flags } = parseFlags(process.argv.slice(2));
const cmd = positional[0];
const unitId = positional[1];

switch (cmd) {
  case 'sync':
    syncState();
    break;
  case 'status':
    showStatus();
    break;
  case 'next':
    showNext(flags);
    break;
  case 'start':
    if (!unitId) {
      console.error('Укажите unitId');
      process.exit(1);
    }
    updateUnit(unitId, { status: 'in_progress' });
    break;
  case 'finish': {
    if (!unitId) {
      console.error('Укажите unitId');
      process.exit(1);
    }
    const changeType = flags['change-type'] || 'visual';
    const status = changeType === 'mechanical' ? 'done' : 'pr_open';
    const shots = flags.shots ? JSON.parse(flags.shots) : null;
    updateUnit(unitId, {
      status,
      changeType,
      summary: flags.summary || '',
      commit: flags.commit || null,
      shots,
    });
    break;
  }
  case 'skip':
    if (!unitId) {
      console.error('Укажите unitId');
      process.exit(1);
    }
    updateUnit(unitId, { status: 'skipped', reason: flags.reason || '' });
    break;
  case 'needs-human':
    if (!unitId) {
      console.error('Укажите unitId');
      process.exit(1);
    }
    updateUnit(unitId, { status: 'needs_human', reason: flags.reason || '' });
    break;
  default:
    console.error('Использование: state.mjs <sync|status|next|start|finish|skip|needs-human> ...');
    process.exit(1);
}
