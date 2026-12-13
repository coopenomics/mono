// Создание проекта и компонента на сервере (CreateProject / CreateLocalProject);
// локальный project.md / component.md с id/hash с сервера, в индексе, staging и INDEX.md.

import type { AuthenticatedContext } from '../session/index.js'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'

import { Mutations, Queries } from '@coopenomics/sdk'
import { resolveCoopname } from '../config/index.js'
import { projectToFrontmatterAndBody, serializeBlagoMarkdown } from '../format/index.js'
import { generateEntityHashHex64 } from '../lib/generate-entity-hash.js'
import { sha256Hex } from '../lib/hash.js'
import { effectiveParentHash } from '../lib/parent-hash.js'
import {
  appendPathsToStaging,
  loadIndex,
  normalizeRelativePath,
  saveIndex,
  upsertEntry,
} from '../sync/index-store.js'
import { projectFileRelativePath, type ProjectPathModel } from '../sync/layout.js'
import { loadProjectMapsFromIndex } from '../sync/project-index-map.js'
import { writeWorkspaceIndexMarkdown } from '../sync/workspace-index.js'
import { resolveProjectMarker } from './resolve-base.js'

export interface CreateProjectOptions {
  readonly description?: string
  readonly invite?: string
  readonly local?: boolean
}

interface RemoteProjectRow {
  id?: number | null
  title?: string | null
  description?: string | null
  project_hash: string
  coopname: string
  parent_hash?: string | null
  parent_title?: string | null
  status?: string | null
  origin?: string | null
  content_rev?: number | null
  created_at?: Date | string | null
  _updated_at?: Date | string | null
}

function toRemoteIso(v: unknown): string {
  if (v === undefined || v === null) {
    return new Date().toISOString()
  }
  if (v instanceof Date) {
    return v.toISOString()
  }
  const d = new Date(String(v))
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString()
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function fetchRemoteProject(
  ctx: AuthenticatedContext,
  hash: string,
  attempts = 6,
  delayMs = 500,
): Promise<RemoteProjectRow | null> {
  for (let i = 0; i < attempts; i++) {
    const res = await ctx.client.Query(Queries.Capital.GetProject.query, {
      variables: { data: { hash } },
    })
    const row = res[Queries.Capital.GetProject.name] as RemoteProjectRow | null | undefined
    if (row && row.project_hash) {
      return row
    }
    if (i + 1 < attempts) {
      await sleep(delayMs)
    }
  }
  return null
}

async function createProjectOrComponent(
  ctx: AuthenticatedContext,
  params: {
    parentHash: string
    parentTitle?: string
    parentOrigin?: string | null
    coopnameOverride?: string
    title: string
    options: CreateProjectOptions
    isComponent: boolean
  },
): Promise<{ relativePath: string, id?: number, hash: string }> {
  const title = params.title.trim()
  if (!title) {
    throw new Error(params.isComponent ? 'Заголовок компонента не может быть пустым.' : 'Заголовок проекта не может быть пустым.')
  }

  const parentIsLocal = params.parentOrigin?.toLowerCase() === 'local'
  if (params.isComponent && params.options.local && !parentIsLocal) {
    throw new Error('Локальный компонент можно создать только внутри локального проекта.')
  }
  const useLocal = Boolean(params.options.local) || parentIsLocal

  const coopname = params.coopnameOverride?.trim() || resolveCoopname(ctx.config)
  if (!coopname) {
    throw new Error('Не задан coopname: укажите его в конфиге blago или выполните blago init.')
  }

  const projectHash = generateEntityHashHex64()
  // В CreateProjectInputDTO на сервере description помечен @IsNotEmpty()
  const description = params.options.description?.trim() || title
  const invite = params.options.invite?.trim() ?? ''
  const meta = params.isComponent ? JSON.stringify({}) : ''

  const inputData = {
    coopname,
    project_hash: projectHash,
    parent_hash: params.parentHash,
    title,
    description,
    invite,
    meta,
    data: '',
  }

  let createdRow: RemoteProjectRow | null = null
  if (useLocal) {
    const mutationResult = await ctx.client.Mutation(Mutations.Capital.CreateLocalProject.mutation, {
      variables: { data: inputData },
    })
    const raw = mutationResult[Mutations.Capital.CreateLocalProject.name] as RemoteProjectRow | null | undefined
    if (!raw || !raw.project_hash) {
      throw new Error('Создание локального проекта/компонента: пустой ответ API.')
    }
    createdRow = (await fetchRemoteProject(ctx, raw.project_hash, 2, 300)) ?? raw
  }
  else {
    await ctx.client.Mutation(Mutations.Capital.CreateProject.mutation, {
      variables: { data: inputData },
    })
    createdRow = await fetchRemoteProject(ctx, projectHash, 8, 500)
    if (!createdRow) {
      throw new Error(
        `Проект отправлен в блокчейн (hash=${projectHash}), но сервер ещё не проиндексировал его. Выполните: blago pull`,
      )
    }
  }

  const index = await loadIndex(ctx.root)
  const { projectByHash } = await loadProjectMapsFromIndex(ctx.root, index)

  const capitalId = createdRow.id !== undefined && createdRow.id !== null && Number.isFinite(Number(createdRow.id))
    ? Number(createdRow.id)
    : 0
  const effectiveParent = effectiveParentHash(createdRow.parent_hash) || params.parentHash || undefined

  const pathModel: ProjectPathModel = {
    project_hash: createdRow.project_hash,
    title: createdRow.title ?? title,
    parent_hash: effectiveParent,
    capital_id: capitalId,
  }
  projectByHash.set(createdRow.project_hash, pathModel)

  const rel = normalizeRelativePath(projectFileRelativePath(pathModel, projectByHash))
  const abs = path.join(ctx.root, rel)

  const { data, body } = projectToFrontmatterAndBody({
    id: createdRow.id,
    title: createdRow.title ?? title,
    description: createdRow.description ?? description,
    project_hash: createdRow.project_hash,
    coopname: createdRow.coopname || coopname,
    parent_hash: effectiveParent,
    parent_title: createdRow.parent_title ?? params.parentTitle,
    status: createdRow.status ?? (useLocal ? 'ACTIVE' : 'PENDING'),
    created_at: createdRow.created_at ?? new Date().toISOString(),
    _updated_at: createdRow._updated_at ?? new Date().toISOString(),
  })

  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, serializeBlagoMarkdown(data, body), 'utf8')

  const etag = sha256Hex(await fs.readFile(abs, 'utf8'))
  upsertEntry(index, {
    entity_type: 'project',
    entity_hash: createdRow.project_hash,
    relative_path: rel,
    remote_updated_at: toRemoteIso(createdRow._updated_at),
    content_etag_local: etag,
    remote_rev: createdRow.content_rev ?? undefined,
  })
  await saveIndex(ctx.root, index)
  await appendPathsToStaging(ctx.root, [rel])
  await writeWorkspaceIndexMarkdown(ctx.root)

  return {
    relativePath: rel,
    id: capitalId > 0 ? capitalId : undefined,
    hash: createdRow.project_hash,
  }
}

export async function runCreateProject(
  ctx: AuthenticatedContext,
  title: string,
  options: CreateProjectOptions = {},
): Promise<{ relativePath: string, id?: number, hash: string }> {
  return createProjectOrComponent(ctx, {
    parentHash: '',
    title,
    options,
    isComponent: false,
  })
}

export async function runCreateComponent(
  ctx: AuthenticatedContext,
  basePathOrId: string,
  title: string,
  options: CreateProjectOptions = {},
): Promise<{ relativePath: string, id?: number, hash: string }> {
  const { project_hash: parentHash, coopnameFromFile } = await resolveProjectMarker(ctx.root, basePathOrId)

  const parentRemote = await fetchRemoteProject(ctx, parentHash, 2, 300)
  if (!parentRemote) {
    throw new Error(`Родительский проект «${basePathOrId}» (${parentHash}) не найден на сервере.`)
  }
  if (effectiveParentHash(parentRemote.parent_hash)) {
    throw new Error(
      'Компонент можно создать только внутри корневого проекта, а не внутри другого компонента.',
    )
  }

  return createProjectOrComponent(ctx, {
    parentHash: parentRemote.project_hash,
    parentTitle: parentRemote.title ?? undefined,
    parentOrigin: parentRemote.origin,
    coopnameOverride: parentRemote.coopname || coopnameFromFile,
    title,
    options,
    isComponent: true,
  })
}
