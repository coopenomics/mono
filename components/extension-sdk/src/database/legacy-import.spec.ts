/**
 * Перенос данных снятого расширения в базу приложения (02.12.2026, 487-42):
 * один раз, целиком или никак, со сверкой числа строк.
 */
import { applyLegacyImport, LegacyImportError, type LegacyPortCall } from './legacy-import';

interface Row {
  id: string;
  [column: string]: unknown;
}

/**
 * База приложения в памяти: журнал переноса, колонки таблиц, вставка через
 * jsonb_populate_recordset с пропуском повторного ключа и транзакция.
 */
interface FakeDbOptions {
  /** Триггер таблицы: вызывается после вставки строки, пока триггеры таблицы не отключены. */
  triggers?: Record<string, (row: Row, tables: Record<string, Row[]>) => void>;
  /** Счётчик номера строки таблицы: имя последовательности столбца id. */
  serial?: Record<string, string>;
}

function fakeDb(columns: Record<string, string[]>, existing: Record<string, Row[]> = {}, options: FakeDbOptions = {}) {
  const tables: Record<string, Row[]> = Object.fromEntries(Object.keys(columns).map((t) => [t, [...(existing[t] ?? [])]]));
  const silenced = new Set<string>();
  let journal: Array<{ extension: string; tables: string }> = [];
  let snapshot: { tables: typeof tables; journal: typeof journal } | null = null;
  const sql: string[] = [];
  const db = {
    query: jest.fn(async (text: string, params: unknown[] = []) => {
      sql.push(text);
      if (text === 'BEGIN') {
        snapshot = { tables: JSON.parse(JSON.stringify(tables)), journal: [...journal] };
        return { rows: [] };
      }
      if (text === 'ROLLBACK') {
        for (const k of Object.keys(tables)) tables[k] = snapshot!.tables[k];
        journal = snapshot!.journal;
        return { rows: [] };
      }
      if (text.startsWith('SELECT 1 FROM "app_legacy_imports"')) return { rows: journal.filter((j) => j.extension === params[0]) };
      if (text.startsWith('INSERT INTO "app_legacy_imports"')) {
        journal.push({ extension: String(params[0]), tables: String(params[1]) });
        return { rows: [] };
      }
      if (text.startsWith('SELECT column_name')) return { rows: (columns[String(params[0])] ?? []).map((column_name) => ({ column_name })) };
      const alter = /^ALTER TABLE "([a-z_]+)" (DISABLE|ENABLE) TRIGGER USER$/.exec(text);
      if (alter) {
        if (alter[2] === 'DISABLE') silenced.add(alter[1]);
        else silenced.delete(alter[1]);
        return { rows: [] };
      }
      if (text.startsWith('SELECT c.column_name')) {
        const seq = options.serial?.[String(params[0])];
        return { rows: seq ? [{ name: 'id', seq }] : [] };
      }
      if (text.startsWith('INSERT INTO "')) {
        const target = /^INSERT INTO "([a-z_]+)" \(([^)]*)\)/.exec(text)!;
        const cols = target[2].split(', ').map((c) => c.replace(/"/g, ''));
        const inserted: number[] = [];
        for (const row of JSON.parse(String(params[0])) as Row[]) {
          if (tables[target[1]].some((r) => r.id === row.id)) continue;
          const stored = Object.fromEntries(cols.map((c) => [c, row[c]])) as Row;
          tables[target[1]].push(stored);
          inserted.push(1);
          const trigger = options.triggers?.[target[1]];
          if (trigger && !silenced.has(target[1])) trigger(stored, tables);
        }
        return { rows: inserted };
      }
      return { rows: [] };
    }),
  };
  return { db, tables, journal: () => journal, sql };
}

/** Порт ядра в памяти: состав и страницы по ключу. */
function fakeCore(source: Record<string, Row[]>, config: unknown = { schema_version: 5 }) {
  const call: LegacyPortCall = jest.fn(async (_port: string, method: string, args: unknown[]) => {
    if (method === 'describe') {
      return {
        extension: 'chatcoop',
        config,
        tables: Object.entries(source).map(([name, rows]) => ({ name, exists: true, rows: rows.length })),
      };
    }
    const [table, after, limit] = args as [string, string | null, number];
    const sorted = [...source[table]].sort((a, b) => (a.id < b.id ? -1 : 1));
    const page = sorted.filter((r) => after === null || r.id > after).slice(0, limit);
    return { rows: page, next: page.length === limit ? page[page.length - 1].id : null };
  });
  return call;
}

const users = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `u${String(i).padStart(4, '0')}`, coop_username: `ant${i}`, legacy_only: 'x' }));
const silent = () => undefined;

describe('перенос данных снятого расширения', () => {
  it('happy: строки всех таблиц переносятся, журнал отмечает перенос, колонки только общие', async () => {
    const { db, tables, journal } = fakeDb({ matrix_users: ['id', 'coop_username', 'created_at'], chatcoop_state: ['id', 'space_id'] });
    const core = fakeCore({ matrix_users: users(1203), chatcoop_state: [{ id: 'default', space_id: '!s' }] });
    const result = await applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users' }, { source: 'chatcoop_state' }], log: silent });
    expect(result).toEqual([
      { source: 'matrix_users', target: 'matrix_users', rows: 1203 },
      { source: 'chatcoop_state', target: 'chatcoop_state', rows: 1 },
    ]);
    expect(tables.matrix_users).toHaveLength(1203);
    // Колонки, которой нет у приложения, в вставке нет.
    expect(tables.matrix_users[0]).toEqual({ id: 'u0000', coop_username: 'ant0' });
    expect(journal()).toHaveLength(1);
  });

  it('happy: таблица ядра переименована у приложения — перенос вставляет строки в таблицу target', async () => {
    const { db, tables } = fakeDb({ chat_matrix_users: ['id', 'coop_username'] });
    const core = fakeCore({ matrix_users: users(3) });
    await applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users', target: 'chat_matrix_users' }], log: silent });
    expect(tables.chat_matrix_users).toHaveLength(3);
  });

  it('side: перенос уже отмечен в журнале — ядро не спрашивается, повторный запуск ничего не делает', async () => {
    const { db } = fakeDb({ matrix_users: ['id', 'coop_username'] });
    const core = fakeCore({ matrix_users: users(3) });
    await applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users' }], log: silent });
    (core as jest.Mock).mockClear();
    expect(await applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users' }], log: silent })).toBeNull();
    expect(core).not.toHaveBeenCalled();
  });

  it('side: у ядра нет таблиц расширения (новый кооператив) — перенос пустой и отмечен', async () => {
    const { db, journal } = fakeDb({ matrix_users: ['id'] });
    const core = jest.fn(async () => ({ extension: 'chatcoop', config: null, tables: [{ name: 'matrix_users', exists: false, rows: 0 }] }));
    const result = await applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users' }], log: silent });
    expect(result).toEqual([{ source: 'matrix_users', target: 'matrix_users', rows: 0 }]);
    expect(journal()).toHaveLength(1);
    expect(core).toHaveBeenCalledTimes(1);
  });

  it('happy: afterImport получает состав данных с настройками и работает в той же транзакции', async () => {
    const { db } = fakeDb({ matrix_users: ['id', 'coop_username'] });
    const core = fakeCore({ matrix_users: users(2) }, { secretary: true });
    const afterImport = jest.fn(async () => undefined);
    await applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users' }], afterImport, log: silent });
    expect(afterImport).toHaveBeenCalledWith(db, expect.objectContaining({ config: { secretary: true } }));
  });

  it('break: в таблице приложения уже есть строка с тем же ключом — число не сходится, перенос откатан целиком, журнал пуст', async () => {
    const { db, tables, journal } = fakeDb(
      { chatcoop_state: ['id', 'space_id'], matrix_users: ['id', 'coop_username'] },
      { matrix_users: [{ id: 'u0001', coop_username: 'local' }] },
    );
    const core = fakeCore({ chatcoop_state: [{ id: 'default', space_id: '!s' }], matrix_users: users(3) });
    await expect(
      applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'chatcoop_state' }, { source: 'matrix_users' }], log: silent }),
    ).rejects.toThrow(/matrix_users: в ядре 3 строк, перенесено 2/);
    expect(tables.chatcoop_state).toHaveLength(0);
    expect(tables.matrix_users).toEqual([{ id: 'u0001', coop_username: 'local' }]);
    expect(journal()).toHaveLength(0);
  });

  it('[apps.access.legacy-import.side.02] side: ядро без порта переноса («порт неизвестен») — переносить нечего, приложение запускается, журнал не пишется', async () => {
    const { db, tables, journal } = fakeDb({ matrix_users: ['id', 'coop_username'] });
    const core = jest.fn(async () => {
      throw Object.assign(new Error('порт неизвестен'), { status: 404, code: 'APPS_CATALOG_PROXY_APP_PORT_UNKNOWN' });
    });
    await expect(applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users' }], log: silent })).resolves.toBeNull();
    expect(core).toHaveBeenCalledTimes(1);
    expect(tables.matrix_users).toHaveLength(0);
    expect(journal()).toHaveLength(0);
    // Блокировка переноса снята и при раннем выходе.
    expect((db.query as jest.Mock).mock.calls.map(([t]) => String(t))).toContain('SELECT pg_advisory_unlock($1)');
  });

  it('[apps.access.legacy-import.break.04] break: ядро отказало на describe другим кодом — запуск останавливается, журнал пуст', async () => {
    const { db, journal } = fakeDb({ matrix_users: ['id', 'coop_username'] });
    const core = jest.fn(async () => {
      throw Object.assign(new Error('порт не заявлен'), { status: 403, code: 'APPS_CATALOG_PROXY_APP_PORT_NOT_GRANTED' });
    });
    await expect(applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users' }], log: silent })).rejects.toThrow('порт не заявлен');
    expect(journal()).toHaveLength(0);
  });

  it('break: ядро отказало посреди переноса — откат, ошибка LegacyImportError, следующий запуск повторит', async () => {
    const { db, tables, journal } = fakeDb({ matrix_users: ['id', 'coop_username'] });
    let calls = 0;
    const core: LegacyPortCall = async (port, method, args) => {
      calls += 1;
      if (calls === 3) throw new Error('CORE_UNREACHABLE');
      return fakeCore({ matrix_users: users(1200) })(port, method, args);
    };
    await expect(applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users' }], log: silent })).rejects.toBeInstanceOf(LegacyImportError);
    expect(tables.matrix_users).toHaveLength(0);
    expect(journal()).toHaveLength(0);
  });

  it('break: таблицы приложения нет (перенос до миграций) — отказ, а не тихий пропуск', async () => {
    const { db } = fakeDb({});
    const core = fakeCore({ matrix_users: users(1) });
    await expect(applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users' }], log: silent })).rejects.toThrow(/таблицы matrix_users в базе приложения нет/);
  });

  it('break: триггер таблицы при переносе молчит — производных строк нет, число строк сходится с первого запуска', async () => {
    // Тестнет 05.12.2026: триггер склада «Стола заказов» писал журнал движения со следующим номером счётчика,
    // строки журнала из ядра с теми же номерами отбрасывались как дубли, перенос отказывал.
    let next = 1;
    const { db, tables, sql } = fakeDb(
      { inventory: ['id'], movement: ['id', 'inventory_id'] },
      {},
      { triggers: { inventory: (row, all) => all.movement.push({ id: String(next++), inventory_id: row.id }) } },
    );
    const core = fakeCore({
      inventory: [{ id: 'a' }, { id: 'b' }],
      movement: [{ id: '1', inventory_id: 'a' }, { id: '2', inventory_id: 'b' }, { id: '3', inventory_id: 'a' }],
    });
    const result = await applyLegacyImport(db, core, { extension: 'market', tables: [{ source: 'inventory' }, { source: 'movement' }], log: silent });
    expect(result).toEqual([
      { source: 'inventory', target: 'inventory', rows: 2 },
      { source: 'movement', target: 'movement', rows: 3 },
    ]);
    expect(tables.movement).toEqual([{ id: '1', inventory_id: 'a' }, { id: '2', inventory_id: 'b' }, { id: '3', inventory_id: 'a' }]);
    const disable = sql.indexOf('ALTER TABLE "inventory" DISABLE TRIGGER USER');
    const insert = sql.findIndex((t) => t.startsWith('INSERT INTO "inventory"'));
    const enable = sql.indexOf('ALTER TABLE "inventory" ENABLE TRIGGER USER');
    expect(disable).toBeGreaterThanOrEqual(0);
    expect(disable).toBeLessThan(insert);
    expect(enable).toBeGreaterThan(insert);
  });

  it('happy: счётчик номера строки поднимается до наибольшего перенесённого номера, таблица без счётчика не трогается', async () => {
    const { db } = fakeDb({ movement: ['id'], state: ['id'] }, {}, { serial: { movement: 'public.movement_id_seq' } });
    const core = fakeCore({ movement: [{ id: '1' }, { id: '2' }], state: [{ id: 'default' }] });
    await applyLegacyImport(db, core, { extension: 'market', tables: [{ source: 'movement' }, { source: 'state' }], log: silent });
    const setval = (db.query as jest.Mock).mock.calls.filter(([text]) => String(text).startsWith('SELECT setval'));
    expect(setval).toHaveLength(1);
    expect(setval[0][0]).toContain('MAX("id")');
    expect(setval[0][0]).toContain('FROM "movement"');
    expect(setval[0][1]).toEqual(['public.movement_id_seq']);
  });

  it('break: имя таблицы с кавычками и пробелами — отказ до обращения к базе и ядру', async () => {
    const { db } = fakeDb({});
    const core = fakeCore({});
    await expect(
      applyLegacyImport(db, core, { extension: 'chatcoop', tables: [{ source: 'matrix_users"; DROP TABLE x; --' }], log: silent }),
    ).rejects.toThrow(/имя таблицы переноса составлено неверно/);
    expect(db.query).not.toHaveBeenCalled();
  });
});
