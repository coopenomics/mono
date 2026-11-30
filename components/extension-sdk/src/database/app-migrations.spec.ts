/**
 * Исполнитель миграций собственной базы приложения (487-42). Соединение
 * подменено записью команд; поведение на настоящем PostgreSQL проверено на
 * стенде 4 (см. реестр тестов, apps.access.happy.47).
 */
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AppMigrationError,
  applyAppMigrations,
  migrationChecksum,
  readAppMigrations,
  type AppMigrationFile,
  type MigrationConnection,
} from './app-migrations';

const file = (name: string, sql: string): AppMigrationFile => ({ name, sql, checksum: migrationChecksum(sql) });

/** Поддельная база: журнал миграций и записанные команды; `failOn` — текст, на котором SQL падает. */
function fakeDb(journal: Array<{ name: string; checksum: string }> = [], failOn?: string) {
  const log: string[] = [];
  const committed = [...journal];
  let pending: Array<{ name: string; checksum: string }> = [];
  const db: MigrationConnection = {
    async query(text, params) {
      log.push(text.trim().split('\n')[0]);
      if (failOn !== undefined && text.includes(failOn)) throw new Error('syntax error');
      if (text.startsWith('SELECT "name", "checksum"')) return { rows: committed.map((row) => ({ ...row })) };
      if (text.startsWith('BEGIN')) pending = [];
      if (text.startsWith('INSERT INTO "app_schema_migrations"')) pending.push({ name: String(params?.[0]), checksum: String(params?.[1]) });
      if (text.startsWith('COMMIT')) committed.push(...pending);
      if (text.startsWith('ROLLBACK')) pending = [];
      return { rows: [] };
    },
  };
  return { db, log, committed };
}

const silent = () => undefined;

describe('applyAppMigrations', () => {
  it('happy: пустой журнал — файлы применяются по порядку, каждый в своей транзакции, под блокировкой', async () => {
    const { db, log, committed } = fakeDb();
    const done = await applyAppMigrations(db, [file('0001-a.sql', 'CREATE TABLE a ()'), file('0002-b.sql', 'CREATE TABLE b ()')], silent);
    expect(done).toEqual(['0001-a.sql', '0002-b.sql']);
    expect(committed.map((row) => row.name)).toEqual(['0001-a.sql', '0002-b.sql']);
    expect(log[0]).toBe('SELECT pg_advisory_lock($1)');
    expect(log[log.length - 1]).toBe('SELECT pg_advisory_unlock($1)');
    expect(log.filter((q) => q === 'BEGIN')).toHaveLength(2);
  });

  it('side: применённые файлы пропускаются, применяется только новый', async () => {
    const a = file('0001-a.sql', 'CREATE TABLE a ()');
    const { db, committed } = fakeDb([{ name: a.name, checksum: a.checksum }]);
    const done = await applyAppMigrations(db, [a, file('0002-b.sql', 'CREATE TABLE b ()')], silent);
    expect(done).toEqual(['0002-b.sql']);
    expect(committed).toHaveLength(2);
  });

  it('break: применённый файл изменён — отказ до применения новых файлов, блокировка снята', async () => {
    const { db, log } = fakeDb([{ name: '0001-a.sql', checksum: migrationChecksum('CREATE TABLE a ()') }]);
    const files = [file('0001-a.sql', 'CREATE TABLE a (id int)'), file('0002-b.sql', 'CREATE TABLE b ()')];
    await expect(applyAppMigrations(db, files, silent)).rejects.toThrow(AppMigrationError);
    expect(log).not.toContain('BEGIN');
    expect(log[log.length - 1]).toBe('SELECT pg_advisory_unlock($1)');
  });

  it('break: SQL миграции падает — транзакция откатывается, в журнал файл не попадает, следующие не применяются', async () => {
    const { db, log, committed } = fakeDb([], 'BROKEN');
    const files = [file('0001-a.sql', 'CREATE TABLE a ()'), file('0002-b.sql', 'BROKEN'), file('0003-c.sql', 'CREATE TABLE c ()')];
    await expect(applyAppMigrations(db, files, silent)).rejects.toThrow(/0002-b\.sql не применена/);
    expect(committed.map((row) => row.name)).toEqual(['0001-a.sql']);
    expect(log).toContain('ROLLBACK');
    expect(log.some((q) => q.startsWith('CREATE TABLE c'))).toBe(false);
    expect(log[log.length - 1]).toBe('SELECT pg_advisory_unlock($1)');
  });

  it('side: журнал хранит сумму с хвостовыми пробелами (character(64)) — сверка их не учитывает', async () => {
    const a = file('0001-a.sql', 'CREATE TABLE a ()');
    const { db } = fakeDb([{ name: a.name, checksum: `${a.checksum}  ` }]);
    await expect(applyAppMigrations(db, [a], silent)).resolves.toEqual([]);
  });
});

describe('readAppMigrations', () => {
  it('happy: только файлы .sql, по порядку имён', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'app-migrations-'));
    await writeFile(join(dir, '0002-b.sql'), 'B');
    await writeFile(join(dir, '0001-a.sql'), 'A');
    await writeFile(join(dir, 'README.md'), 'not a migration');
    const files = await readAppMigrations(dir);
    expect(files.map((f) => f.name)).toEqual(['0001-a.sql', '0002-b.sql']);
    expect(files[0].checksum).toBe(migrationChecksum('A'));
  });

  it('side: папки нет — миграций нет, без ошибки', async () => {
    await expect(readAppMigrations(join(tmpdir(), 'no-such-dir-487-42'))).resolves.toEqual([]);
  });
});
