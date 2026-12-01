/**
 * Адрес здоровья оркестратора (487-42): 200, если база отвечает; 503 с
 * причиной, если база отказала или молчит дольше предела. По нему работает
 * проверка контейнера и сторож перезапуска (scripts/healthcheck.mjs).
 */
import { HttpException } from '@nestjs/common';
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type DatabaseConnection,
  type Driver,
} from 'kysely';
import { HEALTH_DB_TIMEOUT_MS, HealthController } from './health.controller';

/** Kysely поверх драйвера-заглушки: соединение задаёт тест. */
function dbWith(connection: () => Promise<DatabaseConnection>): Kysely<unknown> {
  class TestDriver extends DummyDriver implements Driver {
    override acquireConnection(): Promise<DatabaseConnection> {
      return connection();
    }
  }
  return new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new TestDriver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
}

const answering = (): Promise<DatabaseConnection> =>
  Promise.resolve({
    executeQuery: async <R>() => ({ rows: [] as R[] }),
    streamQuery: async function* () {},
  });

async function statusOf(promise: Promise<unknown>): Promise<{ status: number; body: unknown }> {
  try {
    return { status: 200, body: await promise };
  } catch (err) {
    if (err instanceof HttpException) return { status: err.getStatus(), body: err.getResponse() };
    throw err;
  }
}

describe('адрес здоровья оркестратора', () => {
  afterEach(() => jest.useRealTimers());

  it('happy: база отвечает — 200 и status ok', async () => {
    const res = await statusOf(new HealthController(dbWith(answering)).check());
    expect(res).toEqual({ status: 200, body: { status: 'ok' } });
  });

  it('break: база отказала — 503 с причиной', async () => {
    const res = await statusOf(new HealthController(dbWith(() => Promise.reject(new Error('connection refused')))).check());
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'unhealthy', reason: 'connection refused' });
  });

  it('break: база молчит дольше предела — 503 по истечении предела ожидания', async () => {
    jest.useFakeTimers();
    const pending = statusOf(new HealthController(dbWith(() => new Promise(() => undefined))).check());
    await jest.advanceTimersByTimeAsync(HEALTH_DB_TIMEOUT_MS + 1);
    const res = await pending;
    expect(res.status).toBe(503);
    expect((res.body as { reason: string }).reason).toMatch(/не ответила/);
  });
});
