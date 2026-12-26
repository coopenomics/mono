/**
 * Программный гейт соответствия технической версии релиза (`X.Y.Z`)
 * юридической версии активного компонента Благороста (`X.Y`) — FD9-1.
 *
 * - Вызывается в `app-kit cut`, `app-kit testnet` и `app-kit production`.
 * - Код возврата 3 — расхождение `MAJOR.MINOR`, закрытый компонент или
 *   незаданная юридическая версия (жёсткая блокировка релиза).
 * - Код возврата 2 — нет доступа к API Благороста или сетевой сбой.
 * - `BLAGO_VERSION_GATE=off` — аварийный обход (только по явному слову владельца).
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const VERIFY_QUERY = `query VerifyRelease($data: VerifyCapitalRepositoryReleaseVersionInput!) {
  capitalVerifyRepositoryReleaseVersion(data: $data) {
    ok
    code
    message
    repository_url
    release_version
    component_id
    component_hash
    component_title
    component_status
    legal_version
  }
}`;

/** Преобразует SSH/HTTPS URL git remote в канонический HTTPS URL репозитория. */
export function normalizeRemoteToHttpUrl(remoteUrl) {
  const raw = String(remoteUrl ?? '').trim();
  if (!raw) return '';
  let match = raw.match(/^ssh:\/\/(?:[^@]+@)?([^:/]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (match) return `https://${match[1]}/${match[2]}/${match[3]}`;
  match = raw.match(/^(?:[^@]+@)([^:]+):([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (match) return `https://${match[1]}/${match[2]}/${match[3]}`;
  return raw.replace(/\.git$/i, '').replace(/\/+$/, '');
}

function toGraphqlEndpoint(apiUrl) {
  const clean = String(apiUrl ?? '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  return clean.endsWith('/graphql') ? clean : `${clean}/v1/graphql`;
}

/**
 * Читает активную локальную сессию `blago` из `~/.agents/config/blago/config.yaml`
 * или `~/.claude/config/blago/config.yaml` для локальных запусков `app-kit`.
 */
export function resolveLocalBlagoCredentials(homeDir = homedir()) {
  const candidates = [
    join(homeDir, '.agents', 'config', 'blago', 'config.yaml'),
    join(homeDir, '.claude', 'config', 'blago', 'config.yaml'),
  ];

  for (const cfgPath of candidates) {
    if (!existsSync(cfgPath)) continue;
    try {
      const yaml = readFileSync(cfgPath, 'utf8');
      const activeMatch = yaml.match(/^\s*active_workspace_env:\s*["']?([^"'\s#]+)["']?/m);
      const activeEnv = activeMatch?.[1]?.trim() || 'production';
      const wsRe = new RegExp(`^\\s*${activeEnv}:\\s*["']?([^"'\\n#]+)["']?`, 'm');
      const wsMatch = yaml.match(wsRe);
      if (!wsMatch) continue;

      const wsRoot = wsMatch[1].trim().replace(/^~(?=\/|$)/, homeDir);
      const blagoConfigPath = join(wsRoot, '.blago', 'config.json');
      if (!existsSync(blagoConfigPath)) continue;

      const blagoCfg = JSON.parse(readFileSync(blagoConfigPath, 'utf8'));
      const envName = blagoCfg.activeEnv || activeEnv;
      const profile = blagoCfg.environments?.[envName];
      const sessionFile = join(wsRoot, '.blago', `session.${envName}.json`);
      if (!profile?.api_url || !existsSync(sessionFile)) continue;

      const session = JSON.parse(readFileSync(sessionFile, 'utf8'));
      if (!session?.accessToken) continue;

      return {
        apiUrl: profile.api_url,
        token: session.accessToken,
        coopname: blagoCfg.coopname || undefined,
      };
    } catch {
      /* пробуем следующий путь */
    }
  }
  return null;
}

export function resolveBlagoGateConfig(env = process.env, homeDir = homedir()) {
  const envUrl = String(env.BLAGO_API_URL || '').trim();
  const envToken = String(env.BLAGO_GATE_TOKEN || env.BLAGO_ACCESS_TOKEN || '').trim();
  if (envUrl && envToken) {
    return {
      apiUrl: envUrl,
      token: envToken,
      coopname: String(env.BLAGO_COOPNAME || '').trim() || undefined,
    };
  }
  return resolveLocalBlagoCredentials(homeDir);
}

/**
 * Программная проверка соответствия SemVer-версии релиза юридической версии компонента.
 */
export async function checkLegalVersionGate({
  remoteUrl,
  releaseVersion,
  allowPrerelease = false,
  env = process.env,
  homeDir = homedir(),
  fetchImpl = globalThis.fetch,
}) {
  if (env.BLAGO_VERSION_GATE === 'off') {
    return {
      ok: true,
      bypassed: true,
      warning: '⚠ BLAGO_VERSION_GATE=off: проверка юридической версии Благороста отключена',
    };
  }

  const repositoryUrl = normalizeRemoteToHttpUrl(remoteUrl);
  if (!repositoryUrl) {
    return {
      ok: false,
      exitCode: 2,
      message: `Ворота версии закрыты: не удалось разобрать адрес origin (${remoteUrl}).`,
    };
  }

  const config = resolveBlagoGateConfig(env, homeDir);
  if (!config) {
    return {
      ok: false,
      exitCode: 2,
      message:
        'Ворота версии закрыты: нет доступа к API Благороста. Выполните «blago login» или задайте BLAGO_API_URL и BLAGO_GATE_TOKEN (обход только при BLAGO_VERSION_GATE=off).',
    };
  }

  const endpoint = toGraphqlEndpoint(config.apiUrl);
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.token}`,
      },
      body: JSON.stringify({
        query: VERIFY_QUERY,
        variables: {
          data: {
            repository_url: repositoryUrl,
            release_version: String(releaseVersion || '').trim(),
            coopname: config.coopname,
            allow_prerelease: Boolean(allowPrerelease),
          },
        },
      }),
    });

    if (!res.ok) {
      return {
        ok: false,
        exitCode: 2,
        message: `Ворота версии закрыты: API Благороста вернул HTTP ${res.status} (${endpoint}).`,
      };
    }

    const payload = await res.json();
    if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
      return {
        ok: false,
        exitCode: 2,
        message: `Ворота версии закрыты: ошибка GraphQL (${payload.errors.map((e) => e.message).join('; ')}).`,
      };
    }

    const verdict = payload?.data?.capitalVerifyRepositoryReleaseVersion;
    if (!verdict) {
      return {
        ok: false,
        exitCode: 2,
        message: 'Ворота версии закрыты: пустой ответ capitalVerifyRepositoryReleaseVersion от API Благороста.',
      };
    }

    if (!verdict.ok) {
      return {
        ok: false,
        exitCode: 3,
        verdict,
        message: `Ворота юридической версии закрыты [${verdict.code}]: ${verdict.message}`,
      };
    }

    return {
      ok: true,
      verdict,
      message: verdict.message,
    };
  } catch (err) {
    return {
      ok: false,
      exitCode: 2,
      message: `Ворота версии закрыты: не удалось связаться с API Благороста (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
}
