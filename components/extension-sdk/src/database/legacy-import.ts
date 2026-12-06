/**
 * Перенос данных встроенного расширения, снятого из ядра (02.12.2026, 487-42).
 *
 * Расширение ядра становится приложением каталога, а строки пайщиков остаются
 * в базе кооператива. Приложение-наследник при первом запуске забирает их
 * портом ядра `legacyData.<расширение>` и пишет в свою базу:
 *
 * ```ts
 * await runAppMigrations({ databaseUrl });
 * await runLegacyImport({
 *   databaseUrl, coreUrl: cfg.corePortsUrl, token: cfg.corePortsToken,
 *   extension: 'chatcoop',
 *   tables: [{ source: 'matrix_users' }, { source: 'chatcoop_state' }],
 * });
 * const app = await NestFactory.create(AppModule);
 * ```
 *
 * Правила:
 * - перенос идёт после миграций и до подъёма приложения: таблицы уже есть, а
 *   приложение ещё ничего в них не записало;
 * - все таблицы переносятся одной транзакцией вместе с отметкой в журнале
 *   `app_legacy_imports`. Сбой посередине откатывает перенос целиком, и
 *   следующий запуск контейнера повторяет его с начала;
 * - число перенесённых строк сверяется с числом строк в ядре. Расхождение
 *   отменяет перенос: приложение не работает на неполных данных;
 * - отметка в журнале завершает перенос навсегда: повторный запуск, новая
 *   версия и переустановка данные ядра заново не читают;
 * - ядро без порта переноса (ответ «порт неизвестен», код
 *   `APPS_CATALOG_PROXY_APP_PORT_UNKNOWN`) — перенос снят из ядра, переносить
 *   нечего: приложение запускается, журнал не пишется (задача 12, 06.12.2026);
 * - ядро отдаёт строки текстом `row_to_json`, перенос вставляет их в таблицу
 *   приложения через `jsonb_populate_recordset` — типы колонок восстанавливает
 *   PostgreSQL. Переносятся колонки, которые есть и в ядре, и в таблице
 *   приложения; новые колонки приложения получают значения по умолчанию.
 */
import { Client } from 'pg';
import { CorePortsClient } from '../ports/core-ports.client';
import type { MigrationConnection } from './app-migrations';

/** Ключ блокировки переноса — у всех контейнеров приложения один. */
const IMPORT_LOCK_KEY = 487_043;
const PAGE_SIZE = 500;

/** Таблица ядра и таблица приложения, куда перенос вставляет её строки. */
export interface LegacyTableMapping {
  /** Таблица снятого расширения в базе ядра. */
  source: string;
  /** Таблица приложения; по умолчанию — то же имя. */
  target?: string;
}

/** Таблица ядра в ответе `describe`. */
export interface LegacyTableInfo {
  name: string;
  exists: boolean;
  rows: number;
}

/** Состав данных снятого расширения. */
export interface LegacyDataDescription {
  extension: string;
  tables: LegacyTableInfo[];
  /** Настройки расширения из реестра расширений ядра; `null` — их не было. */
  config: unknown;
}

/** Итог переноса по таблице. */
export interface LegacyImportedTable {
  source: string;
  target: string;
  rows: number;
}

/** Вызов порта ядра; в приложении — `CorePortsClient.call`, в тестах — подмена. */
export type LegacyPortCall = (port: string, method: string, args: unknown[]) => Promise<unknown>;

export interface LegacyImportOptions {
  /** Адрес базы приложения (`DATABASE_URL`). */
  databaseUrl: string;
  /** Адрес ядра и токен приложения (`CORE_PORTS_URL`, `CORE_PORTS_TOKEN`). */
  coreUrl: string;
  token: string;
  /** Имя расширения в ядре: порт `legacyData.<extension>` в манифесте. */
  extension: string;
  /** Таблицы в порядке переноса: сначала те, на которые ссылаются другие. */
  tables: LegacyTableMapping[];
  /**
   * Преобразование после переноса строк, в той же транзакции: перенос
   * настроек расширения, сброс значений, зашифрованных ключом ядра.
   */
  afterImport?: (db: MigrationConnection, description: LegacyDataDescription) => Promise<void>;
  log?: (message: string) => void;
}

/** Перенос не выполнен: приложение не запускается, следующий старт повторит перенос. */
export class LegacyImportError extends Error {
  constructor(message: string) {
    super(`[extension-sdk] ${message}`);
    this.name = 'LegacyImportError';
  }
}

/** Код отказа ядра на порт, которого в его каталоге портов нет. */
export const CORE_PORT_UNKNOWN = 'APPS_CATALOG_PROXY_APP_PORT_UNKNOWN';

/** Ядро ответило «порт неизвестен»: порт переноса из ядра снят. */
function legacyPortRemoved(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === CORE_PORT_UNKNOWN;
}

/** Имя таблицы приложения: только строчные латинские буквы, цифры и подчёркивание. */
const TABLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * Перенести данные через открытое соединение. Возвращает перенесённые
 * таблицы; `null` — перенос уже выполнен раньше.
 */
export async function applyLegacyImport(
  db: MigrationConnection,
  call: LegacyPortCall,
  options: Pick<LegacyImportOptions, 'extension' | 'tables' | 'afterImport' | 'log'>,
): Promise<LegacyImportedTable[] | null> {
  const log = options.log ?? console.log;
  const port = `legacyData.${options.extension}`;
  for (const t of options.tables) {
    if (!TABLE_NAME.test(t.source) || !TABLE_NAME.test(t.target ?? t.source)) {
      throw new LegacyImportError(`имя таблицы переноса составлено неверно: ${t.source} → ${t.target ?? t.source}`);
    }
  }

  await db.query('SELECT pg_advisory_lock($1)', [IMPORT_LOCK_KEY]);
  try {
    await db.query(`CREATE TABLE IF NOT EXISTS "app_legacy_imports" (
      "extension" character varying(64) NOT NULL PRIMARY KEY,
      "tables" jsonb NOT NULL,
      "imported_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
    )`);
    const done = await db.query('SELECT 1 FROM "app_legacy_imports" WHERE "extension" = $1', [options.extension]);
    if (done.rows.length > 0) return null;

    let description: LegacyDataDescription;
    try {
      description = (await call(port, 'describe', [])) as LegacyDataDescription;
    } catch (e) {
      // Ядро без порта переноса (задача 12 заключения аудита, 06.12.2026):
      // перенос снят из ядра после сверки — данные всех узлов уже в базах
      // приложений. Переносить нечего, приложение запускается; журнал не
      // пишется — отметки «перенесено» без переноса не бывает.
      if (legacyPortRemoved(e)) {
        log(`[extension-sdk] ядро не знает порта ${port}: перенос данных ${options.extension} снят из ядра, переносить нечего`);
        return null;
      }
      throw e;
    }
    const counts = new Map(description.tables.map((t) => [t.name, t]));

    await db.query('BEGIN');
    try {
      const imported: LegacyImportedTable[] = [];
      for (const mapping of options.tables) {
        const target = mapping.target ?? mapping.source;
        const info = counts.get(mapping.source);
        const expected = info?.exists ? info.rows : 0;
        const rows = expected > 0 ? await copyTable(db, call, port, mapping.source, target) : 0;
        if (rows !== expected) {
          throw new LegacyImportError(`таблица ${mapping.source}: в ядре ${expected} строк, перенесено ${rows}`);
        }
        imported.push({ source: mapping.source, target, rows });
      }
      if (options.afterImport) await options.afterImport(db, description);
      await db.query('INSERT INTO "app_legacy_imports" ("extension", "tables") VALUES ($1, $2::jsonb)', [
        options.extension,
        JSON.stringify(imported),
      ]);
      await db.query('COMMIT');
      log(`[extension-sdk] данные ${options.extension} перенесены из ядра: ${imported.map((t) => `${t.target} ${t.rows}`).join(', ')}`);
      return imported;
    } catch (e) {
      await db.query('ROLLBACK');
      if (e instanceof LegacyImportError) throw e;
      throw new LegacyImportError(`данные ${options.extension} не перенесены: ${e instanceof Error ? e.message : String(e)}`);
    }
  } finally {
    await db.query('SELECT pg_advisory_unlock($1)', [IMPORT_LOCK_KEY]);
  }
}

/**
 * Перенести таблицу страницами. Колонки — пересечение колонок строки ядра и
 * таблицы приложения. Строка с тем же ключом, что уже есть в таблице
 * приложения, не вставляется — тогда число строк разойдётся и перенос отменится.
 */
async function copyTable(db: MigrationConnection, call: LegacyPortCall, port: string, source: string, target: string): Promise<number> {
  const columnsResult = await db.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`,
    [target],
  );
  const targetColumns = new Set(columnsResult.rows.map((r) => String(r.column_name)));
  if (targetColumns.size === 0) throw new LegacyImportError(`таблицы ${target} в базе приложения нет: перенос идёт после миграций`);

  // Триггеры приложения при переносе молчат: производные строки (журналы, счётчики) уже лежат в
  // копируемых таблицах ядра. Иначе триггер дописывает свои строки, они занимают номера счётчика,
  // и строки ядра с теми же номерами отбрасываются как дубли (тестнет 05.12.2026: движение товара
  // складом «Стола заказов», 53 строки ядра и 26 лишних). ALTER TABLE откатывается вместе с переносом.
  await db.query(`ALTER TABLE ${quoteIdent(target)} DISABLE TRIGGER USER`);
  let after: string | null = null;
  let total = 0;
  do {
    const page = (await call(port, 'page', [source, after, PAGE_SIZE])) as { rows: Record<string, unknown>[]; next: string | null };
    if (page.rows.length > 0) {
      const columns = Object.keys(page.rows[0]).filter((c) => targetColumns.has(c));
      const list = columns.map(quoteIdent).join(', ');
      const result = await db.query(
        `INSERT INTO ${quoteIdent(target)} (${list}) SELECT ${list} FROM jsonb_populate_recordset(NULL::${quoteIdent(target)}, $1::jsonb) ON CONFLICT DO NOTHING RETURNING 1`,
        [JSON.stringify(page.rows)],
      );
      total += result.rows.length;
    }
    after = page.next;
  } while (after !== null);
  await db.query(`ALTER TABLE ${quoteIdent(target)} ENABLE TRIGGER USER`);
  await advanceSequences(db, target);
  return total;
}

/**
 * Счётчики столбцов-номеров (`serial`, `bigserial`, identity) после переноса стоят на начале, а номера
 * строк ядра перенесены как есть. Счётчик поднимается до наибольшего перенесённого номера, иначе первая
 * же новая строка приложения столкнётся с перенесённой. Ниже текущего значения счётчик не опускается.
 */
async function advanceSequences(db: MigrationConnection, target: string): Promise<void> {
  const serial = await db.query(
    `SELECT c.column_name AS name, pg_get_serial_sequence($2, c.column_name) AS seq FROM information_schema.columns c WHERE c.table_schema = current_schema() AND c.table_name = $1`,
    [target, quoteIdent(target)],
  );
  for (const row of serial.rows) {
    if (!row.seq) continue;
    await db.query(
      `SELECT setval($1::regclass, GREATEST(s.m, COALESCE(pg_sequence_last_value($1::regclass), 0))) FROM (SELECT MAX(${quoteIdent(String(row.name))}) AS m FROM ${quoteIdent(target)}) s WHERE s.m IS NOT NULL`,
      [String(row.seq)],
    );
  }
}

/**
 * Перенести данные при старте контейнера — после `runAppMigrations`, до
 * подъёма Nest. Отказ бросает исключение: контейнер падает, оркестратор не
 * видит здорового приложения, следующий запуск повторяет перенос.
 */
export async function runLegacyImport(options: LegacyImportOptions): Promise<LegacyImportedTable[] | null> {
  const ports = new CorePortsClient({ baseUrl: options.coreUrl, token: options.token, timeoutMs: 120_000 });
  const client = new Client({ connectionString: options.databaseUrl });
  await client.connect();
  try {
    return await applyLegacyImport(client, (port, method, args) => ports.call(port, method, args), options);
  } finally {
    await client.end();
  }
}
