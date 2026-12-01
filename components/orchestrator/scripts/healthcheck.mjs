#!/usr/bin/env node
/**
 * Проверка здоровья контейнера оркестратора и сторож перезапуска (487-42,
 * слово владельца 01.12.2026: «оркестратор всегда должен подниматься сам»).
 *
 * Docker вызывает скрипт по `healthcheck` compose. Скрипт спрашивает
 * `GET /health` оркестратора:
 *  - ответ 200 — код 0, счётчик отказов обнуляется;
 *  - отказ или молчание 5 с — код 1 (Docker помечает контейнер unhealthy).
 *
 * Сторож. Упавший процесс Docker поднимает сам (`restart: unless-stopped`),
 * а зависший — нет: контейнер жив, запросы не обслуживаются. Поэтому после
 * HEALTH_RESTART_AFTER отказов подряд (по умолчанию 4, при опросе раз в 30 с —
 * около двух минут) скрипт завершает процесс оркестратора (node …/main.js),
 * его обёртка (pnpm, PID 1) выходит следом, и Docker поднимает контейнер
 * заново. Сигнал самому PID 1 бесполезен: init в контейнере игнорирует
 * сигналы без своего обработчика (проверено 01.12.2026) — он остаётся
 * запасным путём, если процесс оркестратора не найден.
 *
 * Сторож срабатывает, только если с ЭТОГО запуска оркестратор хоть раз
 * ответил 200: медленный старт (ожидание ядра узла) он не прерывает, а
 * упавший на старте процесс и так завершается сам. Запуск различается по
 * времени старта PID 1 (/proc/1/stat): файл состояния в /tmp переживает
 * перезапуск контейнера.
 */
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const PORT = process.env.GATEWAY_PORT || '4000';
const LIMIT = Number(process.env.HEALTH_RESTART_AFTER || 4);
const STATE_FILE = '/tmp/orchestrator-health.json';
/** Процесс оркестратора: боевой образ — dist/main.js, стенд — src/main.ts. */
const MAIN_RE = /(^|\/)(dist\/main\.js|src\/main\.ts)$/;

/** PID процессов оркестратора по командной строке (/proc/<pid>/cmdline). */
function orchestratorPids() {
  const pids = [];
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry) || Number(entry) === process.pid) continue;
    try {
      const args = readFileSync(`/proc/${entry}/cmdline`, 'utf8').split('\0').filter(Boolean);
      if (args.some((arg) => MAIN_RE.test(arg))) pids.push(Number(entry));
    } catch {
      // Процесс завершился между чтениями каталога и файла.
    }
  }
  return pids;
}

/** Время старта PID 1 в тиках — метка текущего запуска контейнера. */
function bootMark() {
  try {
    // Поле 22 /proc/<pid>/stat; имя процесса в скобках может содержать пробелы.
    const stat = readFileSync('/proc/1/stat', 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? '';
  } catch {
    return '';
  }
}

function readState(boot) {
  try {
    const state = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    if (state.boot === boot) return state;
  } catch {
    // Файла нет или он с прошлого запуска — начинаем заново.
  }
  return { boot, seenHealthy: false, failures: 0 };
}

async function healthy() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

const boot = bootMark();
const state = readState(boot);

if (await healthy()) {
  writeFileSync(STATE_FILE, JSON.stringify({ boot, seenHealthy: true, failures: 0 }));
  process.exit(0);
}

state.failures += 1;
writeFileSync(STATE_FILE, JSON.stringify(state));
if (state.seenHealthy && state.failures >= LIMIT) {
  rmSync(STATE_FILE, { force: true });
  process.stderr.write(`оркестратор не отвечает ${state.failures} проверок подряд — перезапуск контейнера\n`);
  const targets = orchestratorPids();
  for (const pid of targets.length ? targets : [1]) {
    try {
      process.kill(pid, targets.length ? 'SIGKILL' : 'SIGTERM');
    } catch (err) {
      process.stderr.write(`перезапуск не выполнен (pid ${pid}): ${err instanceof Error ? err.message : String(err)}\n`);
    }
  }
}
process.exit(1);
