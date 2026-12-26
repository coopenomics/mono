import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

import { toGraphqlApiUrl } from '../config/api-url.js'
import { getActiveProfile, resolveCoopname } from '../config/index.js'
import type { AuthenticatedContext } from '../session/index.js'
import { loadIndex } from '../sync/index-store.js'
import { runPull } from '../sync/pull.js'

const HEX64_RE = /^[0-9a-f]{64}$/i
const MAJOR_MINOR_RE = /^v?(\d+)\.(\d+)$/i

export interface VersionNextOptions {
  readonly minor?: boolean
  readonly major?: boolean
  readonly set?: string
  readonly baseTitle?: string
  readonly invite?: boolean
  readonly moveIssues?: boolean
  readonly metrics?: boolean
  readonly repo?: boolean
  readonly bumpRepo?: string
  readonly pull?: boolean
}

export interface VersionCheckOptions {
  readonly repo?: string
  readonly version?: string
  readonly dir?: string
  readonly allowPrerelease?: boolean
}

export interface VerifyReleaseVersionResult {
  readonly ok: boolean
  readonly code: string
  readonly message: string
  readonly repository_url?: string | null
  readonly release_version?: string | null
  readonly component_id?: number | null
  readonly component_hash?: string | null
  readonly component_title?: string | null
  readonly component_status?: string | null
  readonly legal_version?: string | null
}

async function graphqlRequest<T>(
  ctx: AuthenticatedContext,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const profile = getActiveProfile(ctx.config)
  const endpoint = toGraphqlApiUrl(profile.api_url)
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${ctx.session.accessToken}`,
    },
    body: JSON.stringify({ query, variables }),
  })
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 400)
    throw new Error(`HTTP ${res.status} от API Благороста (${endpoint}): ${body || res.statusText}`)
  }
  const payload = (await res.json()) as { data?: T, errors?: Array<{ message?: string }> }
  if (payload.errors?.length) {
    throw new Error(payload.errors.map(e => e.message || 'GraphQL error').join('; '))
  }
  if (!payload.data) {
    throw new Error('Пустой ответ GraphQL от API Благороста')
  }
  return payload.data
}

export function parseMajorMinor(raw: string): { major: number, minor: number } {
  const match = MAJOR_MINOR_RE.exec(raw.trim())
  if (!match) {
    throw new Error(`Неверный формат юридической версии «${raw}»: укажите X.Y (например 1.0 или 1.2).`)
  }
  return { major: Number(match[1]), minor: Number(match[2]) }
}

function parseTitleVersion(title: string): { major: number | null, minor: number | null } {
  const clean = title.trim()
  const m1 = /^(?:Версия|Version)\s+(\d+)(?:\.(\d+))?$/i.exec(clean)
  if (m1) return { major: Number(m1[1]), minor: m1[2] !== undefined ? Number(m1[2]) : 0 }
  const m2 = /^(.*?)\s+v(\d+)(?:\.(\d+))?$/i.exec(clean)
  if (m2) return { major: Number(m2[2]), minor: m2[3] !== undefined ? Number(m2[3]) : 0 }
  return { major: null, minor: null }
}

async function resolveComponentHash(ctx: AuthenticatedContext, marker: string): Promise<string> {
  const trimmed = marker.trim()
  if (HEX64_RE.test(trimmed)) return trimmed.toLowerCase()

  const idx = await loadIndex(ctx.root)
  const numId = /^\d+$/.test(trimmed) ? Number(trimmed) : null

  for (const entry of Object.values(idx.entries)) {
    if (entry.entity_type !== 'project') continue
    if (numId !== null && entry.numeric_id === numId) {
      return entry.entity_hash.toLowerCase()
    }
    if (entry.slug === trimmed || entry.relative_path.includes(trimmed)) {
      return entry.entity_hash.toLowerCase()
    }
  }

  throw new Error(
    `Компонент «${marker}» не найден в локальном индексе. Укажите числовой ID после «blago pull» или 64-символьный хэш.`,
  )
}

async function fetchComponentRemote(
  ctx: AuthenticatedContext,
  hash: string,
): Promise<{
  id?: number | null
  project_hash: string
  title: string
  version_major?: number | null
  version_minor?: number | null
  base_title?: string | null
}> {
  const data = await graphqlRequest<{
    capitalProject: {
      id?: number | null
      project_hash: string
      title: string
      version_major?: number | null
      version_minor?: number | null
      base_title?: string | null
    } | null
  }>(
    ctx,
    `query GetComp($data: GetCapitalProjectInput!) {
      capitalProject(data: $data) {
        id
        project_hash
        title
        version_major
        version_minor
        base_title
      }
    }`,
    { data: { hash } },
  )
  if (!data.capitalProject) {
    throw new Error(`Компонент с хэшем ${hash} не найден на сервере Благороста.`)
  }
  return data.capitalProject
}

export async function bumpRepoManifestVersion(
  dirPath: string,
  major: number,
  minor: number,
): Promise<{ file: string, version: string }> {
  const targetVersion = `${major}.${minor}.0`
  const pkgPath = path.join(dirPath, 'package.json')
  try {
    const raw = await fs.readFile(pkgPath, 'utf8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    parsed.version = targetVersion
    await fs.writeFile(pkgPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
    return { file: pkgPath, version: targetVersion }
  }
  catch {
    /* пробуем manifest.yaml */
  }

  const manifestPath = path.join(dirPath, 'manifest.yaml')
  try {
    const raw = await fs.readFile(manifestPath, 'utf8')
    const updated = raw.replace(/^(version:\s*["']?)([^"'\s#]+)(["']?)/m, `$1${targetVersion}$3`)
    if (updated === raw && !raw.includes(targetVersion)) {
      throw new Error(`В ${manifestPath} не найдена строка version:`)
    }
    await fs.writeFile(manifestPath, updated, 'utf8')
    return { file: manifestPath, version: targetVersion }
  }
  catch (err) {
    throw new Error(
      `Не удалось обновить версию в ${dirPath} (нет package.json или manifest.yaml): ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

function normalizeGitRemoteToHttpUrl(remoteUrl: string): string {
  const raw = remoteUrl.trim()
  let m = /^ssh:\/\/(?:[^@]+@)?([^:/]+)(?::\d+)?\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(raw)
  if (m) return `https://${m[1]}/${m[2]}/${m[3]}`
  m = /^(?:[^@]+@)([^:]+):([^/]+)\/([^/]+?)(?:\.git)?$/.exec(raw)
  if (m) return `https://${m[1]}/${m[2]}/${m[3]}`
  return raw.replace(/\.git$/i, '').replace(/\/+$/, '')
}

async function detectRepoAndVersionFromDir(dirPath: string): Promise<{ repoUrl: string | null, version: string | null }> {
  let repoUrl: string | null = null
  try {
    const remote = execFileSync('git', ['-C', dirPath, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (remote) repoUrl = normalizeGitRemoteToHttpUrl(remote)
  }
  catch {
    /* не git-репозиторий */
  }

  let version: string | null = null
  try {
    const raw = await fs.readFile(path.join(dirPath, 'package.json'), 'utf8')
    const parsed = JSON.parse(raw) as { version?: unknown }
    if (typeof parsed.version === 'string' && parsed.version.trim()) version = parsed.version.trim()
  }
  catch {
    try {
      const raw = await fs.readFile(path.join(dirPath, 'manifest.yaml'), 'utf8')
      const m = /^version:\s*["']?([^"'\s#]+)["']?/m.exec(raw)
      if (m?.[1]) version = m[1].trim()
    }
    catch {
      /* нет манифеста */
    }
  }

  return { repoUrl, version }
}

export async function runVersionNext(
  ctx: AuthenticatedContext,
  componentMarker: string,
  opts: VersionNextOptions,
): Promise<{
  component: { id?: number | null, project_hash: string, title: string, version_major?: number | null, version_minor?: number | null }
  invitations_created: number
  moved_issues_count: number
  skipped_issues_count: number
  copied_metrics_count: number
  bumped?: { file: string, version: string }
}> {
  const sourceHash = await resolveComponentHash(ctx, componentMarker)
  const source = await fetchComponentRemote(ctx, sourceHash)

  let nextMajor: number
  let nextMinor: number

  if (opts.set) {
    const parsed = parseMajorMinor(opts.set)
    nextMajor = parsed.major
    nextMinor = parsed.minor
  }
  else {
    const fromTitle = parseTitleVersion(source.title)
    const curMajor = source.version_major ?? fromTitle.major
    const curMinor = source.version_minor ?? fromTitle.minor
    if (opts.major) {
      nextMajor = curMajor !== null ? curMajor + 1 : 1
      nextMinor = 0
    }
    else {
      nextMajor = curMajor !== null ? curMajor : 1
      nextMinor = curMajor !== null && curMinor !== null ? curMinor + 1 : 0
    }
  }

  const data = await graphqlRequest<{
    capitalCreateComponentVersion: {
      component: {
        id?: number | null
        project_hash: string
        title: string
        version_major?: number | null
        version_minor?: number | null
      }
      invitations_created: number
      moved_issues_count: number
      skipped_issues_count: number
      copied_metrics_count: number
    }
  }>(
    ctx,
    `mutation CreateVersion($data: CapitalCreateComponentVersionInput!) {
      capitalCreateComponentVersion(data: $data) {
        component { id project_hash title version_major version_minor }
        invitations_created
        moved_issues_count
        skipped_issues_count
        copied_metrics_count
      }
    }`,
    {
      data: {
        source_project_hash: sourceHash,
        version_major: nextMajor,
        version_minor: nextMinor,
        base_title: opts.baseTitle,
        copy_team_invitations: opts.invite !== false,
        move_unfinished_issues: opts.moveIssues !== false,
        copy_metrics: opts.metrics !== false,
        copy_development_repository_url: opts.repo !== false,
      },
    },
  )

  const res = data.capitalCreateComponentVersion
  let bumped: { file: string, version: string } | undefined
  if (opts.bumpRepo) {
    bumped = await bumpRepoManifestVersion(path.resolve(opts.bumpRepo), nextMajor, nextMinor)
  }

  if (opts.pull !== false) {
    try {
      await runPull(ctx, { targetProjectHash: res.component.project_hash })
    }
    catch {
      /* не срываем успешное создание версии при локальном конфликте pull */
    }
  }

  return { ...res, bumped }
}

export async function runVersionRepo(
  ctx: AuthenticatedContext,
  componentMarker: string,
  opts: {
    urls?: string[]
    dir?: string
    clear?: boolean
  },
): Promise<{
  id?: number | null
  project_hash: string
  title: string
  development_repository_url?: string | null
}> {
  const hash = await resolveComponentHash(ctx, componentMarker)

  let nextUrl: string | null = null
  if (opts.clear) {
    nextUrl = ''
  }
  else {
    const cleaned = (opts.urls ?? []).map(u => u.trim()).filter(Boolean)
    if (cleaned.length > 0) {
      nextUrl = cleaned.map(normalizeGitRemoteToHttpUrl).join('\n')
    }
    else {
      const dir = path.resolve(opts.dir || process.cwd())
      const detected = await detectRepoAndVersionFromDir(dir)
      if (!detected.repoUrl) {
        throw new Error(
          `Не удалось определить URL репозитория в ${dir}. Укажите URL аргументом, --dir <path> или --clear.`,
        )
      }
      nextUrl = detected.repoUrl
    }
  }

  const data = await graphqlRequest<{
    capitalSetProjectDevelopmentRepositoryUrl: {
      id?: number | null
      project_hash: string
      title: string
      development_repository_url?: string | null
    }
  }>(
    ctx,
    `mutation SetDevRepo($data: CapitalSetCapitalProjectDevelopmentRepositoryUrlInput!) {
      capitalSetProjectDevelopmentRepositoryUrl(data: $data) {
        id
        project_hash
        title
        development_repository_url
      }
    }`,
    {
      data: {
        project_hash: hash,
        development_repository_url: nextUrl,
      },
    },
  )

  return data.capitalSetProjectDevelopmentRepositoryUrl
}

export async function runVersionSet(
  ctx: AuthenticatedContext,
  componentMarker: string,
  rawVersion: string,
  baseTitle?: string,
  repoUrl?: string,
): Promise<{
  id?: number | null
  project_hash: string
  title: string
  version_major?: number | null
  version_minor?: number | null
  development_repository_url?: string | null
}> {
  const hash = await resolveComponentHash(ctx, componentMarker)
  const { major, minor } = parseMajorMinor(rawVersion)
  const data = await graphqlRequest<{
    capitalSetComponentVersion: {
      id?: number | null
      project_hash: string
      title: string
      version_major?: number | null
      version_minor?: number | null
      development_repository_url?: string | null
    }
  }>(
    ctx,
    `mutation SetVersion($data: CapitalSetComponentVersionInput!) {
      capitalSetComponentVersion(data: $data) {
        id project_hash title version_major version_minor development_repository_url
      }
    }`,
    {
      data: {
        project_hash: hash,
        version_major: major,
        version_minor: minor,
        base_title: baseTitle,
      },
    },
  )

  const updated = data.capitalSetComponentVersion
  if (repoUrl !== undefined) {
    const repoRes = await runVersionRepo(ctx, hash, {
      urls: repoUrl.trim() ? [repoUrl.trim()] : [],
      clear: !repoUrl.trim(),
    })
    return {
      ...updated,
      development_repository_url: repoRes.development_repository_url,
    }
  }
  return updated
}

export interface VersionCheckContext {
  readonly apiUrl: string
  readonly coopname?: string
}

async function publicGraphqlRequest<T>(
  apiUrl: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const endpoint = toGraphqlApiUrl(apiUrl)
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  })
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 400)
    throw new Error(`HTTP ${res.status} от API Благороста (${endpoint}): ${body || res.statusText}`)
  }
  const payload = (await res.json()) as { data?: T, errors?: Array<{ message?: string }> }
  if (payload.errors?.length) {
    throw new Error(payload.errors.map(e => e.message || 'GraphQL error').join('; '))
  }
  if (!payload.data) {
    throw new Error('Пустой ответ GraphQL от API Благороста')
  }
  return payload.data
}

export async function runVersionCheck(
  ctx: AuthenticatedContext | VersionCheckContext,
  opts: VersionCheckOptions,
): Promise<VerifyReleaseVersionResult> {
  const dir = path.resolve(opts.dir || process.cwd())
  const detected = await detectRepoAndVersionFromDir(dir)
  const repositoryUrl = opts.repo?.trim() || detected.repoUrl
  const releaseVersion = opts.version?.trim() || detected.version

  if (!repositoryUrl) {
    throw new Error(`Не удалось определить URL репозитория в ${dir}. Передайте --repo <url>.`)
  }
  if (!releaseVersion) {
    throw new Error(`Не удалось определить версию релиза в ${dir} (нет package.json / manifest.yaml). Передайте --release <X.Y.Z>.`)
  }

  let apiUrl: string
  let coopname: string | undefined
  if ('apiUrl' in ctx) {
    apiUrl = ctx.apiUrl
    coopname = ctx.coopname || undefined
  }
  else {
    apiUrl = getActiveProfile(ctx.config).api_url
    coopname = resolveCoopname(ctx.config) || undefined
  }

  const data = await publicGraphqlRequest<{
    capitalVerifyRepositoryReleaseVersion: VerifyReleaseVersionResult
  }>(
    apiUrl,
    `query VerifyRelease($data: CapitalVerifyRepositoryReleaseVersionInput!) {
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
    }`,
    {
      data: {
        repository_url: repositoryUrl,
        release_version: releaseVersion,
        coopname,
        allow_prerelease: Boolean(opts.allowPrerelease),
      },
    },
  )

  return data.capitalVerifyRepositoryReleaseVersion
}
