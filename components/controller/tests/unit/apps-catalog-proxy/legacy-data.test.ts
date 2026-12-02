/**
 * Данные снятого расширения для приложения-наследника (02.12.2026, 487-42).
 *
 * «Стол связи» снимается из ядра, а его таблицы с привязками Matrix,
 * звонками и расшифровками остаются в базе кооператива. Приложение каталога
 * забирает их портом `legacyData.chatcoop` — только если ядро назвало его
 * наследником, только таблицы расширения и только чтением.
 */
import { DomainError } from '@coopenomics/extension-kit';
import { LegacyDataService } from '~/extensions/apps-catalog-proxy/application/services/legacy-data.service';

const HEIR = '@voskhod/chatcoop';

/** База в памяти: отвечает на запросы сервиса по тексту SQL и запоминает их. */
function fakeDb(tables: Record<string, Array<{ id: string }>>, config: unknown = { schema_version: 5 }) {
  const queries: Array<{ sql: string; parameters: readonly unknown[] }> = [];
  const db = {
    executeQuery: jest.fn(async (compiled: { sql: string; parameters: readonly unknown[] }) => {
      queries.push(compiled);
      const { sql, parameters } = compiled;
      if (sql.startsWith('SELECT to_regclass')) {
        const name = String(parameters[0]).replace('public.', '');
        return { rows: [{ exists: name in tables }] };
      }
      if (sql.startsWith('SELECT count(*)')) {
        const name = /FROM "([a-z_]+)"/.exec(sql)![1];
        return { rows: [{ rows: String(tables[name].length) }] };
      }
      if (sql.startsWith('SELECT config FROM extensions')) return { rows: config === null ? [] : [{ config }] };
      if (sql.startsWith('SELECT row_to_json')) {
        const name = /FROM "([a-z_]+)"/.exec(sql)![1];
        const [limit, after] = parameters as [number, string | undefined];
        const sorted = [...tables[name]].sort((a, b) => (a.id < b.id ? -1 : 1));
        const rows = sorted.filter((r) => after === undefined || r.id > after).slice(0, limit);
        return { rows: rows.map((r) => ({ row: r, key: r.id })) };
      }
      throw new Error(`неожиданный запрос: ${sql}`);
    }),
  };
  return { db, queries };
}

async function code(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (e) {
    return e instanceof DomainError ? (e as DomainError & { code: string }).code : String(e);
  }
}

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id-${String(i).padStart(3, '0')}` }));

describe('данные снятого расширения для наследника', () => {
  it('happy: наследник получает состав данных — таблицы с числом строк и настройки расширения', async () => {
    const { db } = fakeDb({ matrix_users: rows(24), chatcoop_transcription_segments: rows(3) });
    const service = new LegacyDataService(db as any);
    const description = (await service.call(HEIR, 'chatcoop', 'describe', [])) as any;
    expect(description.extension).toBe('chatcoop');
    expect(description.config).toEqual({ schema_version: 5 });
    expect(description.tables.find((t: any) => t.name === 'matrix_users')).toEqual({ name: 'matrix_users', exists: true, rows: 24 });
    // Таблицы, которой на узле нет (расширение её не создавало), — признак, не ошибка.
    expect(description.tables.find((t: any) => t.name === 'union_chats')).toEqual({ name: 'union_chats', exists: false, rows: 0 });
  });

  it('happy: таблица читается страницами по ключу до конца, без пропусков и повторов', async () => {
    const { db, queries } = fakeDb({ chatcoop_room_message_history: rows(5) });
    const service = new LegacyDataService(db as any);
    const seen: string[] = [];
    let after: string | null = null;
    do {
      const page = (await service.call(HEIR, 'chatcoop', 'page', ['chatcoop_room_message_history', after, 2])) as any;
      seen.push(...page.rows.map((r: { id: string }) => r.id));
      after = page.next;
    } while (after !== null);
    expect(seen).toEqual(rows(5).map((r) => r.id));
    // Первая страница — без условия по ключу, следующие — `id > $2` по первичному индексу.
    const pages = queries.filter((q) => q.sql.startsWith('SELECT row_to_json'));
    expect(pages[0].sql).not.toContain('WHERE');
    expect(pages[1].sql).toContain('WHERE t.id > $2');
  });

  it('side: настройки расширения на узле не заводились — config null', async () => {
    const { db } = fakeDb({}, null);
    const service = new LegacyDataService(db as any);
    expect(((await service.call(HEIR, 'chatcoop', 'describe', [])) as any).config).toBeNull();
  });

  it('side: страница больше предела сжимается до 500 строк', async () => {
    const { db, queries } = fakeDb({ matrix_users: rows(3) });
    await new LegacyDataService(db as any).call(HEIR, 'chatcoop', 'page', ['matrix_users', null, 100000]);
    expect(queries[0].parameters[0]).toBe(500);
  });

  it('break: чужой пакет с заявленным портом — отказ NOT_HEIR, база не читается', async () => {
    const { db } = fakeDb({ matrix_users: rows(3) });
    const service = new LegacyDataService(db as any);
    expect(await code(() => service.call('@other/chat', 'chatcoop', 'describe', []))).toBe('APPS_CATALOG_PROXY_LEGACY_DATA_NOT_HEIR');
    expect(db.executeQuery).not.toHaveBeenCalled();
  });

  it('break: таблица вне перечня расширения (ядро, чужое расширение, подстановка SQL) — отказ TABLE_UNKNOWN', async () => {
    const { db } = fakeDb({ matrix_users: rows(3) });
    const service = new LegacyDataService(db as any);
    for (const table of ['vaults', 'capital_projects', 'matrix_users"; DROP TABLE vaults; --', 42]) {
      expect(await code(() => service.call(HEIR, 'chatcoop', 'page', [table, null, 10]))).toBe('APPS_CATALOG_PROXY_LEGACY_DATA_TABLE_UNKNOWN');
    }
    expect(db.executeQuery).not.toHaveBeenCalled();
  });

  it('break: неизвестное расширение и свойство объекта вместо имени — отказ UNKNOWN', async () => {
    const { db } = fakeDb({});
    const service = new LegacyDataService(db as any);
    expect(await code(() => service.call(HEIR, 'capital', 'describe', []))).toBe('APPS_CATALOG_PROXY_LEGACY_DATA_UNKNOWN');
    expect(await code(() => service.call(HEIR, 'constructor', 'describe', []))).toBe('APPS_CATALOG_PROXY_LEGACY_DATA_UNKNOWN');
  });

  it('break: закладка страницы не строка либо длиннее 128 знаков — отказ KEY_INVALID', async () => {
    const { db } = fakeDb({ matrix_users: rows(3) });
    const service = new LegacyDataService(db as any);
    expect(await code(() => service.call(HEIR, 'chatcoop', 'page', ['matrix_users', { $gt: '' }, 10]))).toBe('APPS_CATALOG_PROXY_LEGACY_DATA_KEY_INVALID');
    expect(await code(() => service.call(HEIR, 'chatcoop', 'page', ['matrix_users', 'x'.repeat(129), 10]))).toBe('APPS_CATALOG_PROXY_LEGACY_DATA_KEY_INVALID');
  });
});
