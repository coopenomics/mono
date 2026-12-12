/**
 * Ворота выпуска приложений каталога по Gitea Actions (аналог release-gate.mjs в mono).
 *
 * - `production` и `hotfix-production` перед перемоткой `main` проверяют, что
 *   конвейер `release.yml` на исходной ветке (`testnet` или `hotfix/v*`) для
 *   этого же коммита завершился со статусом `success`. Иначе выпуск в боевой
 *   каталог закрыт (код 3).
 * - `--wait` на `testnet`, `production` и `hotfix-production` ждёт завершения
 *   `release.yml` на целевой ветке и возвращает код 1 при провале.
 * - `APP_RELEASE_GATE=off` отключает ворота — только по явному слову владельца.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Разбирает SSH/HTTPS URL origin в `{ baseUrl, owner, repo }`. */
export function parseGiteaRemote(remoteUrl) {
  const raw = String(remoteUrl ?? '').trim();
  if (!raw) return null;
  let match = raw.match(/^ssh:\/\/(?:[^@]+@)?([^:/]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (match) return { baseUrl: `https://${match[1]}`, owner: match[2], repo: match[3] };
  match = raw.match(/^(?:[^@]+@)([^:]+):([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (match) return { baseUrl: `https://${match[1]}`, owner: match[2], repo: match[3] };
  match = raw.match(/^(https?:\/\/[^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (match) return { baseUrl: match[1].replace(/\/+$/, ''), owner: match[2], repo: match[3] };
  return null;
}

/**
 * Достаёт токен Gitea из переменных среды (`GITEA_TOKEN` / `FORGEJO_TOKEN`)
 * либо из `~/.config/tea/config.yml` для указанного хоста.
 */
export function resolveGiteaToken(baseUrl, env = process.env, teaConfigPath = join(homedir(), '.config', 'tea', 'config.yml')) {
  const fromEnv = (env.GITEA_TOKEN || env.FORGEJO_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  if (!teaConfigPath || !existsSync(teaConfigPath)) return null;
  const text = readFileSync(teaConfigPath, 'utf8');
  const host = String(baseUrl ?? '').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const blocks = text.split(/\n(?=\s*-\s+name:)/);
  let fallback = null;
  for (const block of blocks) {
    const tokenMatch = block.match(/^\s*token:\s*["']?([^"'\s#]+)["']?/m);
    if (!tokenMatch) continue;
    if (!fallback) fallback = tokenMatch[1];
    const urlMatch = block.match(/^\s*url:\s*["']?([^"'\s#]+)["']?/m);
    if (host && urlMatch && urlMatch[1].includes(host)) return tokenMatch[1];
  }
  return fallback;
}

/** Читает последние запуски Gitea Actions по IPv4 с повторами на сетевых сбросах. */
export function fetchWorkflowRuns(remote, token, limit = 25) {
  const url = `${remote.baseUrl}/api/v1/repos/${remote.owner}/${remote.repo}/actions/runs?limit=${limit}`;
  const res = spawnSync(
    'curl',
    [
      '-4',
      '--retry', '3',
      '--retry-delay', '1',
      '--connect-timeout', '10',
      '-m', '25',
      '-sS',
      '-H', `Authorization: token ${token}`,
      url,
    ],
    { encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`Gitea API недоступен (${res.stderr.trim() || `curl exit ${res.status}`})`);
  }
  const data = JSON.parse(res.stdout || '{}');
  if (!Array.isArray(data.workflow_runs)) {
    throw new Error(`Неожиданный ответ Gitea API: ${String(res.stdout || '').slice(0, 200)}`);
  }
  return data.workflow_runs;
}

/**
 * Находит запуск `release.yml` для указанной ветки и коммита.
 * Если среди запусков уже есть зелёный (`completed` + `success`), возвращает его;
 * иначе — самый свежий запуск для диагностики.
 */
export function findReleaseRun(runs, branch, sha) {
  const matching = runs.filter(
    (r) =>
      typeof r?.path === 'string' &&
      r.path.startsWith('release.yml@') &&
      r.head_branch === branch &&
      r.head_sha === sha,
  );
  if (matching.length === 0) return null;
  const green = matching.find((r) => r.status === 'completed' && r.conclusion === 'success');
  return green ?? matching[0];
}

/** Проверяет ворота выпуска: `release.yml` на `branch` для `sha` обязан быть зелёным. */
export function checkReleaseGate({
  remoteUrl,
  branch,
  sha,
  env = process.env,
  fetchRuns = fetchWorkflowRuns,
  teaConfigPath,
}) {
  if (env.APP_RELEASE_GATE === 'off') {
    return {
      ok: true,
      bypassed: true,
      warning: '⚠ APP_RELEASE_GATE=off: выпуск без проверки Gitea Actions',
    };
  }
  const remote = parseGiteaRemote(remoteUrl);
  if (!remote) {
    return {
      ok: false,
      message: `Ворота закрыты: не удалось разобрать адрес origin (${remoteUrl}) для проверки Gitea Actions.`,
    };
  }
  const token = resolveGiteaToken(remote.baseUrl, env, teaConfigPath);
  if (!token) {
    return {
      ok: false,
      message:
        `Ворота закрыты: не найден токен Gitea (задайте GITEA_TOKEN или настройте ~/.config/tea/config.yml).\n` +
        `Проверить вручную: ${remote.baseUrl}/${remote.owner}/${remote.repo}/actions\n` +
        `Обойти по слову владельца: APP_RELEASE_GATE=off npx @coopenomics/app-kit production`,
    };
  }
  let runs;
  try {
    runs = fetchRuns(remote, token);
  } catch (err) {
    return {
      ok: false,
      message: `Ворота закрыты: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const run = findReleaseRun(runs, branch, sha);
  const actionsUrl = `${remote.baseUrl}/${remote.owner}/${remote.repo}/actions`;
  if (!run) {
    return {
      ok: false,
      message:
        `Ворота закрыты: на ветке ${branch} нет запуска release.yml для коммита ${sha.slice(0, 9)}.\n` +
        `Проверьте Gitea Actions: ${actionsUrl}`,
    };
  }
  if (run.status === 'completed' && run.conclusion === 'success') {
    return { ok: true, run, remote };
  }
  const state = run.status === 'completed' ? run.conclusion : run.status;
  return {
    ok: false,
    run,
    message:
      `Ворота закрыты: release.yml на ветке ${branch} для ${sha.slice(0, 9)} не зелёный (статус: ${state}).\n` +
      `Запуск: ${run.html_url || actionsUrl}\n` +
      `Повторите команду после зелёного исхода (или APP_RELEASE_GATE=off по слову владельца).`,
  };
}

/** Ждёт завершения `release.yml` на целевой ветке `branch` для коммита `sha`. */
export async function waitForRelease({
  remoteUrl,
  branch,
  sha,
  env = process.env,
  fetchRuns = fetchWorkflowRuns,
  teaConfigPath,
  timeoutMs = 15 * 60 * 1000,
  intervalMs = 15 * 1000,
  onTick = () => {},
}) {
  const remote = parseGiteaRemote(remoteUrl);
  if (!remote) return { ok: false, message: `Не удалось разобрать адрес origin (${remoteUrl}).` };
  const token = resolveGiteaToken(remote.baseUrl, env, teaConfigPath);
  if (!token) return { ok: false, message: 'Не найден токен Gitea (GITEA_TOKEN или ~/.config/tea/config.yml).' };

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let runs;
    try {
      runs = fetchRuns(remote, token);
    } catch (err) {
      onTick(`ошибка опроса Gitea: ${err instanceof Error ? err.message : String(err)}`);
      await new Promise((r) => setTimeout(r, intervalMs));
      continue;
    }
    const run = findReleaseRun(runs, branch, sha);
    if (run && run.status === 'completed') {
      if (run.conclusion === 'success') return { ok: true, run, remote };
      return {
        ok: false,
        run,
        message: `Выпуск ${branch} (${sha.slice(0, 9)}) завершился с ошибкой (${run.conclusion}): ${run.html_url}`,
      };
    }
    onTick(run ? `release.yml #${run.id}: ${run.status}` : `ожидание старта release.yml на ${branch}...`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return {
    ok: false,
    message: `Таймаут ожидания release.yml на ${branch} (${sha.slice(0, 9)}): ${remote.baseUrl}/${remote.owner}/${remote.repo}/actions`,
  };
}
