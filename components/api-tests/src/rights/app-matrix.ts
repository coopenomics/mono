/**
 * Матрица прав приложения каталога — та же проверка, что matrix.test.ts для
 * ядра, по операциям одного приложения на узле стенда.
 *
 * Операции приложения узнаются по приставке: правило схемы платформы требует,
 * чтобы каждое поле Query/Mutation приложения начиналось с ключа пакета
 * (chatcoop…, cardcoop…). Схему отдаёт шлюз узла (API_URL), вызов идёт с
 * заведомо чужими аргументами (schema.ts), исход — по коду ответа
 * (classify.ts). Роли: гость, свежий пайщик, член совета узла, председатель.
 *
 * Утверждённый снимок прав лежит в репозитории приложения рядом с тестом
 * (`e2e/rights.snapshot.json`): операция → роль → pass | deny. Тест падает,
 * когда исход разошёлся со снимком или операции в снимке нет; кандидат
 * снимка пишется в $RIGHTS_OUT/<приставка>.snapshot.candidate.json.
 *
 * Использование в репозитории приложения (e2e/rights.test.ts):
 *
 *   import { appRightsMatrix } from '@coopenomics/stand/rights/app-matrix'
 *   appRightsMatrix('cardcoop', new URL('./rights.snapshot.json', import.meta.url))
 *
 * Мутации с чужими аргументами, прошедшие проверку прав, могут поменять
 * стенд, поэтому файлы `rights.test.ts` идут после остальных наборов
 * приложений (vitest.apps.config.ts, порядок файлов).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Who } from '../core/auth'
import { login } from '../core/auth'
import { gqlRaw } from '../core/client'
import { standCouncil } from '../core/council'
import { freshMember } from '../core/participants'
import { CHAIRMAN } from '../core/roles'
import { classify, isDenied, type Outcome } from './classify'
import { type Operation, SchemaModel } from './schema'

type Coarse = 'deny' | 'pass'
type Snapshot = Record<string, Record<string, Coarse | null>>

interface Role { name: string, who: () => Promise<Who | null> }

interface Cell { outcome: Outcome, code: string | null, message: string | null }

function coarse(o: Outcome): Coarse | null {
  if (isDenied(o))
    return 'deny'
  return o === 'pass' ? 'pass' : null
}

async function call(op: Operation, token: string | null, relogin: () => Promise<string | null>): Promise<Cell> {
  let current = token
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await gqlRaw(current, op.document, op.variables)
    const err = r.errors[0] ?? null
    const outcome = classify(err)
    if (outcome === 'throttled' && attempt < 3) {
      // timing: backoff — окно ограничения частоты гварда
      await new Promise(res => setTimeout(res, 20_000))
      continue
    }
    if (outcome === 'deny-auth' && current && attempt === 0) {
      // Токен мог истечь или сессию закрыла предыдущая операция — один повторный вход.
      current = await relogin()
      continue
    }
    return { outcome, code: err?.code === null || err?.code === undefined ? null : String(err.code), message: err ? err.message.slice(0, 160) : null }
  }
  return { outcome: 'throttled', code: null, message: 'повторы исчерпаны' }
}

/** Матрица прав операций с приставкой `prefix` против снимка `snapshotFile`. */
export function appRightsMatrix(prefix: string, snapshotFile: URL | string): void {
  const snapshotPath = typeof snapshotFile === 'string' ? snapshotFile : fileURLToPath(snapshotFile)
  const roles: Role[] = [
    { name: 'guest', who: async () => null },
    { name: 'member', who: async () => freshMember({ prefix: 'rgtm' }) },
    { name: 'council', who: async () => (await standCouncil(1))[0] },
    { name: 'chairman', who: async () => CHAIRMAN },
  ]
  const matrix: Record<string, Record<string, Cell>> = {}
  let ops: Operation[] = []

  const candidate = (): Snapshot => Object.fromEntries(Object.entries(matrix).map(([op, row]) =>
    [op, Object.fromEntries(Object.entries(row).map(([role, cell]) => [role, coarse(cell.outcome)]))]))

  describe(`матрица прав приложения: ${prefix}*`, () => {
    beforeAll(async () => {
      const people = new Map<string, Who | null>()
      const tokens = new Map<string, string | null>()
      for (const r of roles) {
        const who = await r.who()
        people.set(r.name, who)
        tokens.set(r.name, who ? await login(who) : null)
      }
      const schema = await SchemaModel.load(tokens.get('chairman')!)
      ops = schema.operations()
        .filter(o => !o.hasUpload && new RegExp(`^${prefix}[A-Z]`).test(o.name))
        // Запросы раньше мутаций: мутация с чужими аргументами может поменять стенд.
        .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'query' ? -1 : 1))
      for (const op of ops) {
        matrix[op.name] = {}
        for (const r of roles) {
          const who = people.get(r.name) ?? null
          matrix[op.name][r.name] = await call(op, tokens.get(r.name) ?? null, async () => {
            const fresh = who ? await login(who) : null
            tokens.set(r.name, fresh)
            return fresh
          })
        }
      }
      const out = process.env.RIGHTS_OUT || path.resolve('.rights')
      fs.mkdirSync(out, { recursive: true })
      fs.writeFileSync(path.join(out, `${prefix}.matrix.json`), JSON.stringify(matrix, null, 2))
      fs.writeFileSync(path.join(out, `${prefix}.snapshot.candidate.json`), `${JSON.stringify(candidate(), null, 2)}\n`)
    }, 20 * 60_000)

    it('операции приложения есть в схеме узла, вызовы валидны по схеме', () => {
      expect(ops.length, `операций с приставкой ${prefix} в схеме узла нет — приложение не установлено?`).toBeGreaterThan(0)
      const invalid = Object.entries(matrix)
        .filter(([, row]) => Object.values(row).some(c => c.outcome === 'invalid'))
        .map(([op, row]) => `${op}: ${Object.values(row).find(c => c.outcome === 'invalid')?.message ?? ''}`)
      expect(invalid).toEqual([])
    })

    it('права совпадают с утверждённым снимком', () => {
      const snap: Snapshot = fs.existsSync(snapshotPath) ? JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) : {}
      const drift: string[] = []
      for (const [op, row] of Object.entries(candidate())) {
        if (!snap[op]) {
          drift.push(`${op}: операции нет в снимке — утвердить её права (кандидат: ${JSON.stringify(row)})`)
          continue
        }
        for (const [role, now] of Object.entries(row)) {
          const was = snap[op][role]
          if (now && was && now !== was)
            drift.push(`${op} — ${role}: было ${was}, стало ${now} (${matrix[op][role].code ?? ''} ${matrix[op][role].message ?? ''})`.trim())
        }
      }
      for (const op of Object.keys(snap)) {
        if (!matrix[op])
          drift.push(`${op}: операция есть в снимке, но её нет в схеме узла`)
      }
      expect(drift).toEqual([])
    })
  })
}
