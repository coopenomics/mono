import {
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type KyselyPlugin,
  type QueryResult,
} from 'kysely';
import { LiveChangesPlugin, liveChangeSink, type LiveTables } from './live-changes.plugin';
import { inTransaction } from './transaction';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Kysely без базы: компилятор Postgres настоящий, ответ базы — строки из теста. */
function recordingKysely(rows: Record<string, unknown>[], plugins: KyselyPlugin[]): { db: Kysely<any>; sql: string[] } {
  const sql: string[] = [];
  const connection: DatabaseConnection = {
    async executeQuery<R>(query: CompiledQuery): Promise<QueryResult<R>> {
      sql.push(query.sql);
      return { rows: rows as R[] };
    },
    // eslint-disable-next-line require-yield
    async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {
      throw new Error('поток в тесте не нужен');
    },
  };
  const driver: Driver = {
    init: async () => undefined,
    acquireConnection: async () => connection,
    beginTransaction: async () => undefined,
    commitTransaction: async () => undefined,
    rollbackTransaction: async () => undefined,
    releaseConnection: async () => undefined,
    destroy: async () => undefined,
  };
  const db = new Kysely<any>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (instance) => new PostgresIntrospector(instance),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    plugins,
  });
  return { db, sql };
}

function setup(tables: LiveTables, rows: Record<string, unknown>[], keys: Record<string, string[]> = {}) {
  const live = { publish: jest.fn().mockResolvedValue(undefined) };
  const plugin = new LiveChangesPlugin(tables, liveChangeSink(tables, () => live), (table) => keys[table] ?? ['id']);
  return { live, ...recordingKysely(rows, [plugin]) };
}

const ORDERS: LiveTables = [{ table: 'orders', ownerField: 'username' }];

describe('Лента изменений по записи в базу приложения', () => {
  it('[apps.platform.live.happy.02] запись вне транзакции — сигнал сразу, запрос получает RETURNING', async () => {
    const { db, sql, live } = setup(ORDERS, [{ id: 7, username: 'ant' }]);
    await db.updateTable('orders').set({ status: 'paid' }).where('id', '=', 7).execute();
    expect(sql[0]).toContain('returning *');
    expect(live.publish).toHaveBeenCalledWith([{ table: 'orders', key: '7', owners: ['ant'] }]);
  });

  it('[apps.platform.live.happy.03] запись в транзакции — сигнал только после фиксации', async () => {
    const { db, live } = setup(ORDERS, [{ id: 7, username: 'ant' }]);
    await inTransaction(db, async (trx) => {
      await trx.updateTable('orders').set({ status: 'paid' }).where('id', '=', 7).execute();
      expect(live.publish).not.toHaveBeenCalled();
    });
    expect(live.publish).toHaveBeenCalledTimes(1);
  });

  it('[apps.platform.live.break.01] откат транзакции — сигнала нет', async () => {
    const { db, live } = setup(ORDERS, [{ id: 7, username: 'ant' }]);
    await expect(
      inTransaction(db, async (trx) => {
        await trx.updateTable('orders').set({ status: 'paid' }).where('id', '=', 7).execute();
        throw new Error('отказ после записи');
      }),
    ).rejects.toThrow('отказ после записи');
    expect(live.publish).not.toHaveBeenCalled();
  });

  it('[apps.platform.live.side.02] составной первичный ключ — значения через двоеточие', async () => {
    const { db, live } = setup([{ table: 'slots', staffOnly: true }], [{ day: '2026-12-04', box: 3 }], { slots: ['day', 'box'] });
    await db.insertInto('slots').values({ day: '2026-12-04', box: 3 }).execute();
    expect(live.publish).toHaveBeenCalledWith([{ table: 'slots', key: '2026-12-04:3', staffOnly: true }]);
  });

  it('[apps.platform.live.side.03] таблицы поиском по имени, владельцы списком — сигнал каждому', async () => {
    const declared = new Map([['rooms', { table: 'rooms', ownerField: 'members' }]]);
    const { db, live, sql } = setup((table) => declared.get(table), [{ id: 'r1', members: ['ant', 'olga', ''] }]);
    await db.deleteFrom('rooms').where('id', '=', 'r1').execute();
    await db.deleteFrom('other').where('id', '=', 'x').execute();
    expect(live.publish).toHaveBeenCalledTimes(1);
    expect(live.publish).toHaveBeenCalledWith([{ table: 'rooms', key: 'r1', owners: ['ant', 'olga'] }]);
    expect(sql[1]).not.toContain('returning');
  });

  it('[apps.platform.live.side.04] сбой ленты запись не роняет', async () => {
    const live = { publish: jest.fn().mockRejectedValue(new Error('ядро недоступно')) };
    const plugin = new LiveChangesPlugin(ORDERS, liveChangeSink(ORDERS, () => live));
    const { db } = recordingKysely([{ id: 7, username: 'ant' }], [plugin]);
    await expect(db.updateTable('orders').set({ status: 'paid' }).where('id', '=', 7).execute()).resolves.toBeDefined();
    expect(live.publish).toHaveBeenCalledTimes(1);
  });
});
