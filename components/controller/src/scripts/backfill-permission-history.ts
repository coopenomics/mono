import fs from 'node:fs';
import readline from 'node:readline';
import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';
import { SovietContract } from 'cooptypes';
import config from '~/config/config';
import { PermissionHistorySource } from '~/domain/document-verifier/enums/permission-history.enum';
import type {
  IPermissionHistoryRecord,
  IPermissionKeyWeight,
} from '~/domain/document-verifier/interfaces/permission-history.interface';
import type { PermissionHistoryRepository } from '~/domain/document-verifier/repositories/permission-history.repository';
import { extractBoardMembers } from '~/infrastructure/blockchain/services/coop-account-registry.service';
import type { DB } from '~/infrastructure/database/kysely/database.types';
import { PermissionHistoryKyselyRepository } from '~/infrastructure/database/kysely/repositories/permission-history.kysely-repository';

export interface BackfillNdjsonRow {
  username: string;
  permission_name: string;
  parent?: string;
  threshold?: number;
  keys?: Array<{ public_key?: string; key?: string; weight?: number }>;
  accounts?: unknown[];
  waits?: unknown[];
  block_num: number | string;
  block_time: string;
  is_deleted?: boolean;
  event_id?: string | null;
}

export interface BackfillOptions {
  coopAccounts: ReadonlySet<string> | null;
  dryRun: boolean;
  batchSize: number;
  /** Необязательный подсчёт новых записей при `--dry-run` (сколько из батча ещё нет в БД). */
  countNewInBatch?: (batch: IPermissionHistoryRecord[]) => Promise<number>;
}

export interface BackfillSummary {
  totalRead: number;
  matchedCoop: number;
  inserted: number;
  deletedRpcSeed: number;
  affectedAccounts: number;
  dryRun: boolean;
}

function trimString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function parseBlockTime(rawTime: unknown): Date | null {
  const trimmed = trimString(rawTime);
  if (!trimmed) return null;
  const isoTime = /[zZ]|[+-]\d{2}:?\d{2}$/.test(trimmed) ? trimmed : `${trimmed}Z`;
  const blockTime = new Date(isoTime);
  return Number.isNaN(blockTime.getTime()) ? null : blockTime;
}

function normalizeKeys(rawKeys: BackfillNdjsonRow['keys']): IPermissionKeyWeight[] {
  if (!Array.isArray(rawKeys)) return [];
  return rawKeys
    .map((k) => ({
      public_key: String(k.public_key ?? k.key ?? ''),
      weight: Number(k.weight ?? 1),
    }))
    .filter((k) => k.public_key.length > 0);
}

export function normalizeNdjsonRow(raw: BackfillNdjsonRow): IPermissionHistoryRecord | null {
  const username = trimString(raw.username);
  const permissionName = trimString(raw.permission_name);
  const blockNum = Number(raw.block_num);
  const blockTime = parseBlockTime(raw.block_time);
  if (!username || !permissionName || !Number.isFinite(blockNum) || !blockTime) return null;

  return {
    username,
    permission_name: permissionName,
    parent: trimString(raw.parent),
    threshold: Number(raw.threshold ?? 1),
    keys: normalizeKeys(raw.keys),
    accounts: asArray(raw.accounts),
    waits: asArray(raw.waits),
    block_num: blockNum,
    block_time: blockTime,
    is_deleted: Boolean(raw.is_deleted),
    source: PermissionHistorySource.BACKFILL,
    event_id: raw.event_id ?? null,
  };
}

function parseNdjsonLine(line: string, lineNumber: number): BackfillNdjsonRow {
  try {
    return JSON.parse(line) as BackfillNdjsonRow;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // i18n-ignore: вывод CLI-скрипта оператора
    throw new Error(`Ошибка разбора JSON в строке ${lineNumber}: ${message}`);
  }
}

async function flushBackfillBatch(
  batch: IPermissionHistoryRecord[],
  repository: Pick<PermissionHistoryRepository, 'upsertBatch'>,
  options: Pick<BackfillOptions, 'dryRun' | 'countNewInBatch'>
): Promise<number> {
  if (batch.length === 0) return 0;
  if (!options.dryRun) {
    return repository.upsertBatch(batch);
  }
  return options.countNewInBatch ? options.countNewInBatch(batch) : batch.length;
}

/**
 * Потоково читает NDJSON-строки выгрузки глобального верификатора, отбирает аккаунты
 * текущего кооператива, идемпотентно вставляет батчами с `source = 'backfill'` и
 * очищает временные снимки `rpc_seed` для заполненных аккаунтов.
 */
export async function runPermissionHistoryBackfill(
  lines: AsyncIterable<string>,
  repository: Pick<PermissionHistoryRepository, 'upsertBatch' | 'deleteRpcSeedForUsernames'>,
  options: BackfillOptions
): Promise<BackfillSummary> {
  const batchSize = Math.max(1, options.batchSize);
  let totalRead = 0;
  let matchedCoop = 0;
  let inserted = 0;
  const loadedAccounts = new Set<string>();
  let batch: IPermissionHistoryRecord[] = [];

  for await (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    totalRead += 1;

    const record = normalizeNdjsonRow(parseNdjsonLine(line, totalRead));
    if (!record) continue;
    if (options.coopAccounts !== null && !options.coopAccounts.has(record.username)) continue;

    matchedCoop += 1;
    loadedAccounts.add(record.username);
    batch.push(record);

    if (batch.length >= batchSize) {
      inserted += await flushBackfillBatch(batch, repository, options);
      batch = [];
    }
  }

  inserted += await flushBackfillBatch(batch, repository, options);

  const deletedRpcSeed =
    !options.dryRun && loadedAccounts.size > 0
      ? await repository.deleteRpcSeedForUsernames([...loadedAccounts])
      : 0;

  return {
    totalRead,
    matchedCoop,
    inserted,
    deletedRpcSeed,
    affectedAccounts: loadedAccounts.size,
    dryRun: options.dryRun,
  };
}

function addNonEmpty(target: Set<string>, values: Iterable<string | null | undefined>): void {
  for (const value of values) {
    if (value) target.add(value);
  }
}

/** Собирает множество всех аккаунтов текущего кооператива из локальной базы. */
export async function collectCoopAccounts(db: Kysely<DB>, coopname: string): Promise<Set<string>> {
  const accounts = new Set<string>();
  if (coopname) accounts.add(coopname);

  const [users, participants, boards, docOwners, docParticipants] = await Promise.all([
    db.selectFrom('users').select('username').execute(),
    db
      .selectFrom('blockchain_deltas')
      .select('primary_key')
      .distinct()
      .where('code', '=', SovietContract.contractName.production)
      .where('table', '=', SovietContract.Tables.Participants.tableName)
      .where('scope', '=', coopname)
      .execute(),
    db
      .selectFrom('blockchain_deltas')
      .select('value')
      .where('code', '=', SovietContract.contractName.production)
      .where('table', '=', SovietContract.Tables.Boards.tableName)
      .where('scope', '=', coopname)
      .where('present', '=', true)
      .execute(),
    db
      .selectFrom('signed_documents')
      .select('username')
      .distinct()
      .where('coopname', '=', coopname)
      .execute(),
    sql<{ username: string }>`
      SELECT DISTINCT unnest(participants) AS username
      FROM signed_documents
      WHERE coopname = ${coopname}
    `.execute(db),
  ]);

  addNonEmpty(accounts, users.map((r) => r.username));
  addNonEmpty(accounts, participants.map((r) => r.primary_key));
  addNonEmpty(accounts, boards.flatMap((r) => extractBoardMembers(r.value)));
  addNonEmpty(accounts, docOwners.map((r) => r.username));
  addNonEmpty(accounts, docParticipants.rows.map((r) => r.username));

  return accounts;
}

interface CliArgs {
  file: string;
  dryRun: boolean;
  batchSize: number;
  allAccounts: boolean;
}

function applyCliArg(argv: string[], index: number, state: CliArgs): number {
  const arg = argv[index];
  if (arg === '--file' && argv[index + 1]) {
    state.file = argv[index + 1];
    return index + 1;
  }
  if (arg.startsWith('--file=')) {
    state.file = arg.slice('--file='.length);
    return index;
  }
  if (arg === '--dry-run') {
    state.dryRun = true;
    return index;
  }
  if (arg === '--all-accounts') {
    state.allAccounts = true;
    return index;
  }
  if (arg === '--batch-size' && argv[index + 1]) {
    state.batchSize = Number(argv[index + 1]);
    return index + 1;
  }
  if (arg.startsWith('--batch-size=')) {
    state.batchSize = Number(arg.slice('--batch-size='.length));
  }
  return index;
}

function parseCliArgs(argv: string[]): CliArgs {
  const state: CliArgs = { file: '', dryRun: false, batchSize: 500, allAccounts: false };

  for (let i = 0; i < argv.length; i++) {
    i = applyCliArg(argv, i, state);
  }

  if (!state.file) {
    throw new Error(
      'Использование: pnpm -F @coopenomics/controller permission-history:backfill --file <path.ndjson|-> [--dry-run] [--batch-size 500] [--all-accounts]' // i18n-ignore: вывод CLI-скрипта оператора
    );
  }
  if (!Number.isInteger(state.batchSize) || state.batchSize <= 0) {
    throw new Error(`Некорректный --batch-size: ${state.batchSize}`); // i18n-ignore: вывод CLI-скрипта оператора
  }

  return state;
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));

  const pool = new Pool({
    host: config.postgres.host,
    port: Number(config.postgres.port),
    user: config.postgres.username,
    password: config.postgres.password,
    database: config.postgres.database,
  });
  const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });

  try {
    const repository = new PermissionHistoryKyselyRepository(db);
    const coopAccounts = args.allAccounts ? null : await collectCoopAccounts(db, config.coopname);

    if (coopAccounts) {
      process.stdout.write(
        `Кооператив ${config.coopname}: определено ${coopAccounts.size} аккаунт(ов) для отбора записей\n` // i18n-ignore: вывод CLI-скрипта оператора
      );
    } else {
      process.stdout.write('Режим --all-accounts: фильтр по кооперативу отключён\n'); // i18n-ignore: вывод CLI-скрипта оператора
    }

    const inputStream = args.file === '-' ? process.stdin : fs.createReadStream(args.file, { encoding: 'utf8' });
    const rl = readline.createInterface({ input: inputStream, crlfDelay: Infinity });

    const countNewInBatch = async (batch: IPermissionHistoryRecord[]): Promise<number> => {
      const usernames = [...new Set(batch.map((r) => r.username))];
      const blockNums = [...new Set(batch.map((r) => String(r.block_num)))];
      const existing = await db
        .selectFrom('permission_history')
        .select(['block_num', 'username', 'permission_name'])
        .where('username', 'in', usernames)
        .where('block_num', 'in', blockNums)
        .execute();
      const existingKeys = new Set(existing.map((r) => `${r.block_num}:${r.username}:${r.permission_name}`));
      let fresh = 0;
      const seenInBatch = new Set<string>();
      for (const r of batch) {
        const key = `${r.block_num}:${r.username}:${r.permission_name}`;
        if (!existingKeys.has(key) && !seenInBatch.has(key)) {
          seenInBatch.add(key);
          fresh += 1;
        }
      }
      return fresh;
    };

    const summary = await runPermissionHistoryBackfill(rl, repository, {
      coopAccounts,
      dryRun: args.dryRun,
      batchSize: args.batchSize,
      countNewInBatch: args.dryRun ? countNewInBatch : undefined,
    });

    const mode = summary.dryRun ? ' [DRY-RUN]' : '';
    const insertedLabel = summary.dryRun ? 'новых к вставке' : 'вставлено'; // i18n-ignore: вывод CLI-скрипта оператора
    process.stdout.write(
      `Готово${mode}: прочитано=${summary.totalRead}, отобрано=${summary.matchedCoop}, ` + // i18n-ignore: вывод CLI-скрипта оператора
        `${insertedLabel}=${summary.inserted}, ` +
        `аккаунтов=${summary.affectedAccounts}, удалено rpc_seed=${summary.deletedRpcSeed}\n` // i18n-ignore: вывод CLI-скрипта оператора
    );
  } finally {
    await db.destroy();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
