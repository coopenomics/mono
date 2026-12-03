/**
 * Приложения каталога на узле стенда: своя база приложения.
 *
 * Оркестратор заводит приложению отдельную базу `ext_<кооператив>_<пакет>`
 * (components/orchestrator/src/orchestrator/app-database.impl.ts). Сквозной
 * тест приложения пишет в эту базу то, что на стенде заводит внешний сервис
 * (комнаты Matrix, записи звонков LiveKit); проверка — через API.
 *
 * Контейнер базы узла — APP_DB_CONTAINER (у узла partner1 в сценарии
 * two-coop — slave-postgres-1).
 */
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { COOP } from './env'

/** Имя базы приложения — та же формула, что у оркестратора. */
export function appDatabaseName(packageId: string, coopname = COOP): string {
  const pkg = packageId.replace(/^@/, '').replace('/', '_')
  return ['ext', coopname, pkg].join('_').toLowerCase().replace(/[^a-z0-9_]/g, '_')
}

/** SQL в базу приложения; ответ — строки psql без оформления. */
export function appSql(packageId: string, query: string): string {
  const container = process.env.APP_DB_CONTAINER || 'slave-postgres-1'
  const r = spawnSync('docker', [
    'exec', '-i', container,
    'psql', '-U', 'postgres', '-d', appDatabaseName(packageId),
    '-v', 'ON_ERROR_STOP=1', '-tAq', '-c', query,
  ], { encoding: 'utf8' })
  if (r.status !== 0)
    throw new Error(`psql базы ${packageId} упал (${r.status}): ${(r.stderr || r.stdout || String(r.error ?? '')).slice(-1500)}`)
  return (r.stdout || '').trim()
}

/** Строка SQL: текст в кавычках либо NULL. */
export function sqlLiteral(v: string | null): string {
  return v === null ? 'NULL' : `'${v.replace(/'/g, '\'\'')}'`
}
