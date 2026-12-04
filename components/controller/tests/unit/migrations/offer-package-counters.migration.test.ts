/**
 * Миграция данных 2.5.7 «offer package counters» после выноса Стола заказов
 * (487-46, 03.12.2026): таблицы marketplace_* создаёт приложение каталога
 * уже после старта ядра. На новом узле их нет, и миграция ядра обязана
 * пропустить перевод, а не остановить запуск контроллера.
 */

function fakeDataSource(tables: { ord: string | null; offer: string | null }) {
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('to_regclass')) return [tables];
    if (sql.includes('UPDATE marketplace_order')) return [[], 0];
    return [];
  });
  const release = jest.fn(async () => undefined);
  const dataSource = { createQueryRunner: () => ({ connect: async () => undefined, query, release }) };
  return { dataSource: dataSource as never, query, release };
}

const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() };

// Каталог migrations/ вне файлов проекта tsconfig контроллера (мигратор грузит
// его сам), поэтому модуль загружается так же — без статического импорта.
type Migration = { up(args: { dataSource: never; logger: typeof logger }): Promise<boolean> };
const migration = (jest.requireActual('../../../migrations/V2.5.7__offer_package_counters') as { default: Migration }).default;

describe('миграция 2.5.7: счётчики упаковок Стола заказов', () => {
  it('side: таблиц Стола заказов в базе ядра нет — миграция завершается успехом и ничего не меняет', async () => {
    const { dataSource, query, release } = fakeDataSource({ ord: null, offer: null });

    await expect(migration.up({ dataSource, logger })).resolves.toBe(true);

    expect(query.mock.calls.map(([sql]) => sql).join('\n')).not.toMatch(/ALTER TABLE|UPDATE|FROM marketplace_offer/);
    expect(release).toHaveBeenCalled();
  });

  it('happy: таблицы на месте — миграция добавляет колонку упаковки заказа и читает предложения', async () => {
    const { dataSource, query } = fakeDataSource({ ord: 'marketplace_order', offer: 'marketplace_offer' });

    await migration.up({ dataSource, logger });

    const sqls = query.mock.calls.map(([sql]) => sql);
    expect(sqls.some((sql) => sql.includes('ALTER TABLE marketplace_order ADD COLUMN IF NOT EXISTS package_id'))).toBe(true);
    expect(sqls.some((sql) => sql.includes('FROM marketplace_offer'))).toBe(true);
  });
});
