import { Inject, Injectable } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { DomainError, KYSELY, rawQuery } from '@coopenomics/extension-kit';
import { SECRET_CIPHER_PORT, type ISecretCipherPort } from '@coopenomics/innercoop';
import { LEGACY_DATA_METHODS, LEGACY_EXTENSION_DATA, type LegacyExtensionData } from './legacy-data.catalog';

/** Строк в странице по умолчанию и наибольшее число строк в странице. */
const PAGE_DEFAULT = 200;
const PAGE_MAX = 500;
/** Ключ строки в закладке страницы: uuid, короткий текстовый ключ либо составной ключ в JSON. */
const KEY_MAX = 128;

/** Таблица снятого расширения: есть ли она в базе узла и сколько в ней строк. */
export interface LegacyTableInfo {
  name: string;
  exists: boolean;
  rows: number;
}

/** Состав данных снятого расширения. */
export interface LegacyDataDescription {
  extension: string;
  tables: LegacyTableInfo[];
  /** Настройки расширения из реестра расширений узла; `null` — расширение на узле не устанавливалось. */
  config: unknown;
}

/** Страница строк таблицы; `next` — закладка следующей страницы, `null` — таблица прочитана. */
export interface LegacyDataPage {
  rows: Record<string, unknown>[];
  next: string | null;
}

/**
 * Выдача данных снятого расширения приложению-наследнику (02.12.2026, 487-42).
 *
 * Строка отдаётся в виде `row_to_json` PostgreSQL: время без часового пояса
 * остаётся текстом базы, `bigint` и `jsonb` — значениями. Приложение пишет её
 * в свою таблицу через `jsonb_populate_recordset`, и значения восстанавливаются
 * без пересчёта поясов и округлений.
 *
 * Только чтение: таблицы ядра после переноса остаются как есть.
 */
@Injectable()
export class LegacyDataService {
  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @Inject(KYSELY) private readonly db: Kysely<any>,
    @Inject(SECRET_CIPHER_PORT) private readonly cipher: ISecretCipherPort,
  ) {}

  /**
   * Вызов порта `legacyData.<расширение>` от имени пакета.
   *
   * @throws DomainError `APPS_CATALOG_PROXY_LEGACY_DATA_UNKNOWN` — у ядра нет данных такого расширения;
   *   `APPS_CATALOG_PROXY_LEGACY_DATA_NOT_HEIR` — пакет не назван наследником;
   *   `APPS_CATALOG_PROXY_LEGACY_DATA_TABLE_UNKNOWN` — таблица не принадлежит расширению;
   *   `APPS_CATALOG_PROXY_LEGACY_DATA_KEY_INVALID` — закладка страницы составлена неверно;
   *   `APPS_CATALOG_PROXY_LEGACY_DATA_SECRET_UNREADABLE` — секрет в таблице не расшифрован ключом узла.
   */
  async call(packageId: string, extension: string, method: string, args: unknown[]): Promise<unknown> {
    const data = this.dataOf(packageId, extension);
    if (method === LEGACY_DATA_METHODS[0]) return this.describe(extension, data);
    const page = await this.page(extension, data, args[0], args[1], args[2]);
    return this.reseal(packageId, extension, data, args[0] as string, page);
  }

  /**
   * Секретные столбцы страницы — перешифрованными ключом наследника. Пустое
   * значение остаётся пустым. Нечитаемый секрет — отказ всей страницы:
   * наследник не должен записать строку с секретом, который не откроет.
   */
  private reseal(packageId: string, extension: string, data: LegacyExtensionData, table: string, page: LegacyDataPage): LegacyDataPage {
    const columns = data.sealed?.[table] ?? [];
    if (columns.length === 0) return page;
    const rows = page.rows.map((row) => {
      const out = { ...row };
      for (const column of columns) {
        const value = out[column];
        if (typeof value !== 'string' || value.length === 0) continue;
        try {
          out[column] = this.cipher.resealForApp(value, packageId);
        } catch {
          throw DomainError.internal('APPS_CATALOG_PROXY_LEGACY_DATA_SECRET_UNREADABLE', { extension, table, column });
        }
      }
      return out;
    });
    return { rows, next: page.next };
  }

  private dataOf(packageId: string, extension: string): LegacyExtensionData {
    const data = Object.prototype.hasOwnProperty.call(LEGACY_EXTENSION_DATA, extension) ? LEGACY_EXTENSION_DATA[extension] : undefined;
    if (data === undefined) throw DomainError.notFound('APPS_CATALOG_PROXY_LEGACY_DATA_UNKNOWN', { extension });
    if (!data.heirs.includes(packageId)) {
      throw DomainError.forbidden('APPS_CATALOG_PROXY_LEGACY_DATA_NOT_HEIR', { package_id: packageId, extension });
    }
    return data;
  }

  /**
   * Состав данных: таблицы с числом строк и настройки расширения. Число строк
   * считается точно — по нему приложение сверяет полноту переноса; вызов
   * разовый, при первом запуске приложения.
   */
  private async describe(extension: string, data: LegacyExtensionData): Promise<LegacyDataDescription> {
    const tables: LegacyTableInfo[] = [];
    for (const name of data.tables) {
      const [found] = await rawQuery<{ exists: boolean }>(this.db, 'SELECT to_regclass($1) IS NOT NULL AS exists', [`public.${name}`]);
      if (!found?.exists) {
        tables.push({ name, exists: false, rows: 0 });
        continue;
      }
      const [counted] = await rawQuery<{ rows: string }>(this.db, `SELECT count(*)::text AS rows FROM ${quoteIdent(name)}`);
      tables.push({ name, exists: true, rows: Number(counted?.rows ?? 0) });
    }
    const [row] = await rawQuery<{ config: unknown }>(this.db, 'SELECT config FROM extensions WHERE name = $1', [extension]);
    return { extension, tables, config: row?.config ?? null };
  }

  private async page(extension: string, data: LegacyExtensionData, table: unknown, after: unknown, limit: unknown): Promise<LegacyDataPage> {
    assertPageArgs(extension, data, table, after);
    const size = pageSize(limit);
    // Условие по ключу — только со второй страницы: тип параметра PostgreSQL
    // выводит из колонки ключа (uuid либо текст), без приведения ключа к
    // тексту и с чтением по первичному индексу. Имя ключа берётся из перечня
    // ядра, не из запроса приложения.
    const columns = keyColumns(data, table);
    if (columns.length > 1) return this.pageByComposite(extension, table, columns, after, size);
    const from = typeof after === 'string';
    const key = `t.${quoteIdent(columns[0])}`;
    const text =
      `SELECT row_to_json(t) AS row, ${key}::text AS key FROM ${quoteIdent(table)} t ` +
      (from ? `WHERE ${key} > $2 ` : '') +
      `ORDER BY ${key} LIMIT $1`;
    const rows = await rawQuery<{ row: Record<string, unknown>; key: string }>(this.db, text, from ? [size, after] : [size]);
    return {
      rows: rows.map((r) => r.row),
      next: rows.length === size ? rows[rows.length - 1].key : null,
    };
  }

  /**
   * Страница таблицы с составным первичным ключом (487-46: итоги месяца
   * участка «Стола заказов» — кооператив, участок, месяц). Закладка — массив
   * значений ключа в JSON; сравнение кортежем идёт по первичному индексу.
   */
  private async pageByComposite(extension: string, table: string, columns: readonly string[], after: unknown, size: number): Promise<LegacyDataPage> {
    const cols = columns.map((c) => `t.${quoteIdent(c)}`);
    const bookmark = typeof after === 'string' ? compositeBookmark(extension, table, after, columns.length) : null;
    const params: unknown[] = [size, ...(bookmark ?? [])];
    const text =
      `SELECT row_to_json(t) AS row, json_build_array(${cols.join(', ')})::text AS key FROM ${quoteIdent(table)} t ` +
      (bookmark ? `WHERE (${cols.join(', ')}) > (${columns.map((_, i) => `$${i + 2}`).join(', ')}) ` : '') +
      `ORDER BY ${cols.join(', ')} LIMIT $1`;
    const rows = await rawQuery<{ row: Record<string, unknown>; key: string }>(this.db, text, params);
    return {
      rows: rows.map((r) => r.row),
      next: rows.length === size ? rows[rows.length - 1].key : null,
    };
  }
}

/** Столбцы первичного ключа таблицы: `id`, если в перечне не указано иное. */
function keyColumns(data: LegacyExtensionData, table: string): readonly string[] {
  const key = data.keys?.[table] ?? 'id';
  return typeof key === 'string' ? [key] : key;
}

/** Закладка составного ключа: массив из строк и чисел нужной длины. */
function compositeBookmark(extension: string, table: string, after: string, length: number): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(after);
  } catch {
    parsed = null;
  }
  if (!Array.isArray(parsed) || parsed.length !== length || !parsed.every((v) => typeof v === 'string' || typeof v === 'number')) {
    throw DomainError.badRequest('APPS_CATALOG_PROXY_LEGACY_DATA_KEY_INVALID', { extension, table });
  }
  return parsed.map(String);
}

/** Таблица из перечня расширения и закладка страницы — строка разумной длины либо пусто. */
function assertPageArgs(extension: string, data: LegacyExtensionData, table: unknown, after: unknown): asserts table is string {
  if (typeof table !== 'string' || !data.tables.includes(table)) {
    throw DomainError.badRequest('APPS_CATALOG_PROXY_LEGACY_DATA_TABLE_UNKNOWN', { extension, table: String(table) });
  }
  if (after === null || after === undefined) return;
  if (typeof after !== 'string' || after.length === 0 || after.length > KEY_MAX) {
    throw DomainError.badRequest('APPS_CATALOG_PROXY_LEGACY_DATA_KEY_INVALID', { extension, table });
  }
}

function pageSize(limit: unknown): number {
  const n = typeof limit === 'number' && Number.isInteger(limit) ? limit : PAGE_DEFAULT;
  return Math.min(Math.max(n, 1), PAGE_MAX);
}

/** Имя таблицы из перечня ядра в кавычках. */
function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}
