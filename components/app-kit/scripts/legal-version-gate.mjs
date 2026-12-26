/**
 * Программный гейт соответствия технической версии релиза (`X.Y.Z`)
 * юридической версии активного компонента Благороста (`X.Y`) — FD9-1.
 *
 * - Открытый read-only запрос без токенов (`capitalVerifyRepositoryReleaseVersion`),
 *   активный только если в настройках приложения Благорост включён режим `release_sync`.
 * - Код возврата 3 — расхождение `MAJOR.MINOR`, закрытый компонент или незаданная версия.
 * - Код возврата 2 — нет адреса Благороста или сетевой сбой.
 * - `BLAGO_VERSION_GATE=off` — аварийный обход (только по явному слову владельца).
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const VERIFY_QUERY = `query VerifyRelease($data: CapitalVerifyRepositoryReleaseVersionInput!) {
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

function isRemoteGitUrl(raw) {
  return /^(?:https?:\/\/|ssh:\/\/|[^/\s@]+@[^:\s]+:)/i.test(String(raw ?? '').trim());
}

/** Преобразует SSH/HTTPS URL git remote в канонический HTTPS URL репозитория. */
export function normalizeRemoteToHttpUrl(remoteUrl) {
  const raw = String(remoteUrl ?? '').trim();
  if (!raw || !isRemoteGitUrl(raw)) return '';
  let match = raw.match(/^ssh:\/\/(?:[^@]+@)?([^:/]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (match) return `https://${match[1]}/${match[2]}/${match[3]}`;
  match = raw.match(/^(?:[^@]+@)([^:]+):([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (match) return `https://${match[1]}/${match[2]}/${match[3]}`;
  return raw.replace(/\.git$/i, '').replace(/\/+$/, '');
}

function toGraphqlEndpoint(apiUrl) {
  const clean = String(apiUrl ?? '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  if (clean.endsWith('/graphql')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/graphql`;
  if (clean.endsWith('/backend')) return `${clean}/v1/graphql`;
  return `${clean}/backend/v1/graphql`;
}

/**
 * Читает URL API и coopname из локального конфига `blago` (токен не требуется).
 */
export function resolveLocalBlagoEndpoint(homeDir = homedir()) {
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
      if (!profile?.api_url) continue;

      return {
        apiUrl: profile.api_url,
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
  if (envUrl) {
    return {
      apiUrl: envUrl,
      coopname: String(env.BLAGO_COOPNAME || '').trim() || undefined,
    };
  }
  return resolveLocalBlagoEndpoint(homeDir);
}

/**
 * Программная проверка соответствия SemVer-версии релиза юридической версии компонента (без токенов).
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
      ok: true,
      bypassed: true,
      message: 'Пропуск гейта юридической версии: локальный или несетевой origin.',
    };
  }

  const config = resolveBlagoGateConfig(env, homeDir);
  if (!config) {
    return {
      ok: true,
      bypassed: true,
      message: 'Пропуск гейта юридической версии: адрес Благороста не настроен.',
    };
  }

  const endpoint = toGraphqlEndpoint(config.apiUrl);
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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

    const payload = await res.json().catch(() => null);
    if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
      const errText = payload.errors.map((e) => e.message).join('; ');
      if (errText.includes('capitalVerifyRepositoryReleaseVersion')) {
        return {
          ok: true,
          bypassed: true,
          message: 'Пропуск гейта: на целевом узле Благороста ещё не включена схема версионирования.',
        };
      }
      return {
        ok: false,
        exitCode: 2,
        message: `Ворота версии закрыты: ошибка GraphQL (${errText}).`,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        exitCode: 2,
        message: `Ворота версии закрыты: API Благороста вернул HTTP ${res.status} (${endpoint}).`,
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

    if (verdict.code === 'VERSIONING_DISABLED') {
      return {
        ok: true,
        bypassed: true,
        verdict,
        message: verdict.message,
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
