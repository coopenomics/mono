#!/usr/bin/env node
// Собирает тело единого утреннего PR из .impeccable/polish/state.json.
// Включает сводку, пары скриншотов «Было | Стало» для всех pr_open единиц
// и список пунктов needs_human.
//
// Использование:
//   node scripts/ui-polish/build-pr-body.mjs
//   node scripts/ui-polish/build-pr-body.mjs --units src/pages/User/WalletPage --out /tmp/pr-body.md

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const GLOBAL_STATE_DIR = join(homedir(), '.agents', 'state');
const STATE_PATH = process.env.UI_POLISH_STATE_PATH
  ? resolve(process.env.UI_POLISH_STATE_PATH)
  : existsSync(GLOBAL_STATE_DIR)
    ? join(GLOBAL_STATE_DIR, 'ui-polish-state.json')
    : resolve(DESKTOP_ROOT, '.impeccable/polish/state.json');

function parseArgs(argv) {
  const args = { units: null, out: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--units') args.units = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (argv[i] === '--out') args.out = argv[++i];
  }
  return args;
}

if (!existsSync(STATE_PATH)) {
  console.error(`Журнал состояния не найден: ${STATE_PATH}`);
  process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
const state = JSON.parse(readFileSync(STATE_PATH, 'utf8'));
const allUnits = Object.values(state.units || {});

const prUnits = args.units
  ? allUnits.filter((u) => args.units.includes(u.id))
  : allUnits.filter((u) => u.status === 'pr_open');

const needsHuman = allUnits.filter((u) => u.status === 'needs_human');
const mechDone = allUnits.filter((u) => u.status === 'done' && u.changeType === 'mechanical');

const lines = [];
lines.push('## Ночная UI-полировка (общий PR на приёмку)');
lines.push('');
lines.push(`- Визуальных единиц в этом PR: **${prUnits.length}**`);
lines.push(`- Чисто механических единиц закрыто отдельно в \`dev\`: **${mechDone.length}**`);
lines.push(`- Пунктов \`needs_human\`: **${needsHuman.length}**`);
lines.push('');

for (const u of prUnits) {
  lines.push(`### \`${u.id}\``);
  lines.push('');
  if (u.summary) {
    lines.push(u.summary);
    lines.push('');
  }
  if (u.shots && Array.isArray(u.shots) && u.shots.length > 0) {
    lines.push('| Вид | Было | Стало |');
    lines.push('|---|---|---|');
    for (const s of u.shots) {
      const before = s.before ? `![Было: ${s.label}](${s.before})` : '—';
      const after = s.after ? `![Стало: ${s.label}](${s.after})` : '—';
      lines.push(`| ${s.label} | ${before} | ${after} |`);
    }
    lines.push('');
  }
}

if (needsHuman.length > 0) {
  lines.push('## Требует решения владельца (`needs_human`)');
  lines.push('');
  for (const u of needsHuman) {
    lines.push(`- \`${u.id}\`: ${u.reason || 'без описания'}`);
  }
  lines.push('');
}

const body = `${lines.join('\n').trim()}\n`;
if (args.out) {
  writeFileSync(args.out, body);
  console.log(`Тело PR записано в ${args.out}`);
} else {
  process.stdout.write(body);
}
