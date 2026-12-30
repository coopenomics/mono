// i18n-ignore-file: структура папок и заголовки колонок реестра пайщиков в оффлайн-архиве кооператива
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import { SovietContract } from 'cooptypes';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { t } from '~/i18n';
import { formatIsoMoscow, SectionTableBuilder } from '../utils/spreadsheet-writer.util';
import { formatSubjectName } from '../utils/subject-name-cache.util';
import type { DataExportExecutionContext, DataExportSectionResult } from './exporter.types';

const BATCH_SIZE = 500;
const FOLDER = '01_Пайщики';

const ACCOUNT_TYPE_LABELS: Record<string, string> = {
  individual: 'Физическое лицо',
  entrepreneur: 'Индивидуальный предприниматель',
  organization: 'Организация',
};

const SUMMARY_COLUMNS = [
  { key: 'username', header: 'Учётное имя (username)', width: 18 },
  { key: 'type', header: 'Тип субъекта', width: 24 },
  { key: 'displayName', header: 'ФИО / наименование', width: 34 },
  { key: 'role', header: 'Роль в узле', width: 14 },
  { key: 'nodeStatus', header: 'Статус в узле', width: 16 },
  { key: 'chainStatus', header: 'Статус в цепи', width: 16 },
  { key: 'braname', header: 'Кооперативный участок', width: 20 },
  { key: 'email', header: 'Электронная почта', width: 26 },
  { key: 'emailVerified', header: 'Почта подтверждена', width: 14 },
  { key: 'phone', header: 'Телефон', width: 18 },
  { key: 'inn', header: 'ИНН', width: 16 },
  { key: 'ogrn', header: 'ОГРН / ОГРНИП', width: 18 },
  { key: 'address', header: 'Адрес', width: 42 },
  { key: 'joinedAt', header: 'Дата вступления', width: 22 },
  { key: 'createdAt', header: 'Создан в узле', width: 22 },
  { key: 'publicKey', header: 'Публичный ключ', width: 36 },
  { key: 'referer', header: 'Реферер', width: 16 },
];

const INDIVIDUALS_COLUMNS = [
  { key: 'username', header: 'Учётное имя', width: 18 },
  { key: 'lastName', header: 'Фамилия', width: 20 },
  { key: 'firstName', header: 'Имя', width: 18 },
  { key: 'middleName', header: 'Отчество', width: 20 },
  { key: 'birthdate', header: 'Дата рождения', width: 16 },
  { key: 'phone', header: 'Телефон', width: 18 },
  { key: 'email', header: 'Электронная почта', width: 26 },
  { key: 'fullAddress', header: 'Адрес регистрации', width: 42 },
  { key: 'passportSeries', header: 'Паспорт: серия', width: 14 },
  { key: 'passportNumber', header: 'Паспорт: номер', width: 14 },
  { key: 'passportIssuedBy', header: 'Паспорт: кем выдан', width: 38 },
  { key: 'passportIssuedAt', header: 'Паспорт: дата выдачи', width: 16 },
  { key: 'passportCode', header: 'Паспорт: код подразделения', width: 18 },
  { key: 'status', header: 'Статус', width: 16 },
  { key: 'joinedAt', header: 'Дата вступления', width: 22 },
];

const ENTREPRENEURS_COLUMNS = [
  { key: 'username', header: 'Учётное имя', width: 18 },
  { key: 'lastName', header: 'Фамилия', width: 20 },
  { key: 'firstName', header: 'Имя', width: 18 },
  { key: 'middleName', header: 'Отчество', width: 20 },
  { key: 'birthdate', header: 'Дата рождения', width: 16 },
  { key: 'inn', header: 'ИНН', width: 16 },
  { key: 'ogrn', header: 'ОГРНИП', width: 18 },
  { key: 'country', header: 'Страна', width: 16 },
  { key: 'city', header: 'Город', width: 18 },
  { key: 'fullAddress', header: 'Адрес', width: 42 },
  { key: 'phone', header: 'Телефон', width: 18 },
  { key: 'email', header: 'Электронная почта', width: 26 },
  { key: 'status', header: 'Статус', width: 16 },
  { key: 'joinedAt', header: 'Дата вступления', width: 22 },
];

const ORGANIZATIONS_COLUMNS = [
  { key: 'username', header: 'Учётное имя', width: 18 },
  { key: 'orgType', header: 'Вид организации', width: 18 },
  { key: 'shortName', header: 'Краткое наименование', width: 30 },
  { key: 'fullName', header: 'Полное наименование', width: 42 },
  { key: 'inn', header: 'ИНН', width: 16 },
  { key: 'ogrn', header: 'ОГРН', width: 18 },
  { key: 'kpp', header: 'КПП', width: 14 },
  { key: 'repName', header: 'Представитель (ФИО)', width: 30 },
  { key: 'repPosition', header: 'Должность представителя', width: 24 },
  { key: 'repBasedOn', header: 'Основание полномочий', width: 24 },
  { key: 'country', header: 'Страна', width: 16 },
  { key: 'city', header: 'Город', width: 18 },
  { key: 'fullAddress', header: 'Юридический адрес', width: 42 },
  { key: 'factAddress', header: 'Фактический адрес', width: 42 },
  { key: 'phone', header: 'Телефон', width: 18 },
  { key: 'email', header: 'Электронная почта', width: 26 },
  { key: 'status', header: 'Статус', width: 16 },
  { key: 'joinedAt', header: 'Дата вступления', width: 22 },
];

const PAYMENT_METHODS_COLUMNS = [
  { key: 'username', header: 'Учётное имя', width: 18 },
  { key: 'methodId', header: 'ID реквизита', width: 26 },
  { key: 'methodType', header: 'Тип способа оплаты', width: 20 },
  { key: 'isDefault', header: 'Основной', width: 12 },
  { key: 'details', header: 'Реквизиты', width: 60 },
];

interface ParticipantSheets {
  summary: ReturnType<SectionTableBuilder['createSheet']>;
  individuals: ReturnType<SectionTableBuilder['createSheet']>;
  entrepreneurs: ReturnType<SectionTableBuilder['createSheet']>;
  organizations: ReturnType<SectionTableBuilder['createSheet']>;
  paymentMethods: ReturnType<SectionTableBuilder['createSheet']>;
}

/**
 * Экспортёр раздела `01_Пайщики/` (`PARTICIPANTS`).
 *
 * Формирует 5 таблиц (листов в XLSX или отдельных CSV):
 *   1. Все пайщики (сводная)
 *   2. Физические лица (включая паспортные данные)
 *   3. Индивидуальные предприниматели
 *   4. Организации (включая представителя и реквизиты)
 *   5. Платёжные реквизиты пайщиков
 */
@Injectable()
export class ParticipantsExporter {
  constructor(@Inject(KYSELY) private readonly db: Database) {}

  async export(ctx: DataExportExecutionContext): Promise<DataExportSectionResult> {
    await ctx.reportSectionProgress(t('dataExport.progress.participants'), 0.05);

    const builder = new SectionTableBuilder({
      format: ctx.tableFormat,
      workDir: ctx.workDir,
      xlsxFileName: 'Реестр_пайщиков.xlsx',
    });
    const sheets: ParticipantSheets = {
      summary: builder.createSheet({ sheetTitle: 'Все пайщики', csvFileName: 'participants_summary.csv', columns: SUMMARY_COLUMNS }),
      individuals: builder.createSheet({ sheetTitle: 'Физические лица', csvFileName: 'individuals.csv', columns: INDIVIDUALS_COLUMNS }),
      entrepreneurs: builder.createSheet({ sheetTitle: 'ИП', csvFileName: 'entrepreneurs.csv', columns: ENTREPRENEURS_COLUMNS }),
      organizations: builder.createSheet({ sheetTitle: 'Организации', csvFileName: 'organizations.csv', columns: ORGANIZATIONS_COLUMNS }),
      paymentMethods: builder.createSheet({ sheetTitle: 'Платёжные реквизиты', csvFileName: 'payment_methods.csv', columns: PAYMENT_METHODS_COLUMNS }),
    };

    await this.streamAllUsers(ctx, sheets);
    await Promise.all([
      sheets.summary.commit(),
      sheets.individuals.commit(),
      sheets.entrepreneurs.commit(),
      sheets.organizations.commit(),
      sheets.paymentMethods.commit(),
    ]);

    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }
    return { rowCount: totalRows, pdfCount: 0, attachmentCount: 0 };
  }

  private async streamAllUsers(ctx: DataExportExecutionContext, sheets: ParticipantSheets): Promise<void> {
    let offset = 0;
    while (true) {
      const users = await this.loadUsersBatch(ctx, offset);
      if (users.length === 0) break;
      await this.writeUsersBatch(ctx, users, sheets);
      offset += users.length;
      if (users.length < BATCH_SIZE) break;
    }
  }

  private loadUsersBatch(ctx: DataExportExecutionContext, offset: number) {
    let query = this.db.selectFrom('users').selectAll().orderBy('created_at', 'asc').orderBy('id', 'asc').offset(offset).limit(BATCH_SIZE);
    if (ctx.dateFrom) query = query.where(sql<boolean>`COALESCE(joined_at, created_at) >= ${ctx.dateFrom}`);
    if (ctx.dateTo) query = query.where(sql<boolean>`COALESCE(joined_at, created_at) <= ${ctx.dateTo}`);
    return query.execute();
  }

  private async writeUsersBatch(
    ctx: DataExportExecutionContext,
    users: Awaited<ReturnType<ParticipantsExporter['loadUsersBatch']>>,
    sheets: ParticipantSheets,
  ): Promise<void> {
    const usernames = users.map((u) => u.username);
    const [recordsMap, paymentMethodsList, chainMap] = await Promise.all([
      this.loadLatestPrivateRecords(usernames),
      this.loadPaymentMethods(usernames),
      this.loadChainParticipants(ctx.coopname, usernames),
    ]);

    for (const user of users) {
      appendUserToSheets(user, recordsMap.get(user.username), chainMap.get(user.username), sheets);
    }
    for (const pm of paymentMethodsList) {
      sheets.paymentMethods.addRow(buildPaymentMethodRow(pm));
    }
  }

  private async loadLatestPrivateRecords(
    usernames: string[],
  ): Promise<Map<string, { collection: string; payload: Record<string, unknown> }>> {
    const map = new Map<string, { collection: string; payload: Record<string, unknown> }>();
    if (usernames.length === 0) return map;

    const rows = await this.db
      .selectFrom('factory_records')
      .select([sql<string>`payload ->> 'username'`.as('username'), 'collection', 'payload'])
      .where('deleted', '=', false)
      .where('collection', 'in', ['individuals', 'entrepreneurs', 'organizations'])
      .where(sql<boolean>`payload ->> 'username' = ANY(${usernames}::text[])`)
      .orderBy(sql`COALESCE(block_num, 0)`, 'desc')
      .orderBy('id', 'desc')
      .execute();

    for (const row of rows) {
      if (!row.username || map.has(row.username)) continue;
      map.set(row.username, {
        collection: row.collection,
        payload: (row.payload ?? {}) as Record<string, unknown>,
      });
    }
    return map;
  }

  private async loadPaymentMethods(usernames: string[]): Promise<Record<string, unknown>[]> {
    if (usernames.length === 0) return [];
    const rows = await this.db
      .selectFrom('factory_records')
      .select([sql<string>`payload ->> 'method_id'`.as('method_id'), 'payload'])
      .where('deleted', '=', false)
      .where('collection', '=', 'paymentMethods')
      .where(sql<boolean>`payload ->> 'username' = ANY(${usernames}::text[])`)
      .orderBy(sql`COALESCE(block_num, 0)`, 'desc')
      .orderBy('id', 'desc')
      .execute();

    const seen = new Set<string>();
    const out: Record<string, unknown>[] = [];
    for (const row of rows) {
      const payload = (row.payload ?? {}) as Record<string, unknown>;
      const key = `${payload.username ?? ''}:${row.method_id ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(payload);
    }
    return out;
  }

  private async loadChainParticipants(
    coopname: string,
    usernames: string[],
  ): Promise<Map<string, Record<string, unknown>>> {
    const pkToUsername = buildUsernamePrimaryKeyMap(usernames);
    if (pkToUsername.size === 0) return new Map();

    const rows = await this.db
      .selectFrom('blockchain_deltas')
      .distinctOn('primary_key')
      .select(['primary_key', 'value', 'present'])
      .where('code', '=', SovietContract.contractName.production)
      .where('table', '=', SovietContract.Tables.Participants.tableName)
      .where('scope', '=', coopname)
      .where('primary_key', 'in', Array.from(pkToUsername.keys()))
      .orderBy('primary_key', 'asc')
      .orderBy('block_num', 'desc')
      .orderBy('id', 'desc')
      .execute();

    return indexChainParticipantRows(rows, pkToUsername);
  }
}

interface ExportUserLike {
  username: string;
  type: string;
  role: string;
  status: unknown;
  email: string | null;
  is_email_verified: boolean;
  joined_at: Date | string | null;
  created_at: Date | string;
  public_key: string;
  referer: string;
}

function str(val: unknown): string {
  return val == null ? '' : String(val);
}

function rec(val: unknown): Record<string, unknown> {
  return (val && typeof val === 'object' ? val : {}) as Record<string, unknown>;
}

function appendUserToSheets(
  user: ExportUserLike,
  priv: { collection: string; payload: Record<string, unknown> } | undefined,
  chain: Record<string, unknown> | undefined,
  sheets: ParticipantSheets,
): void {
  const payload = priv?.payload ?? {};
  const collection = priv?.collection ?? '';
  const joinedAt = formatIsoMoscow(user.joined_at ?? (chain?.created_at as string | undefined) ?? null);
  const status = str(chain?.status) || str(user.status);
  const email = user.email ?? str(payload.email);

  sheets.summary.addRow(buildSummaryRow(user, collection, payload, chain, email, joinedAt));
  if (collection === 'individuals') {
    sheets.individuals.addRow(buildIndividualRow(user.username, payload, email, status, joinedAt));
  } else if (collection === 'entrepreneurs') {
    sheets.entrepreneurs.addRow(buildEntrepreneurRow(user.username, payload, email, status, joinedAt));
  } else if (collection === 'organizations') {
    sheets.organizations.addRow(buildOrganizationRow(user.username, payload, email, status, joinedAt));
  }
}

function buildSummaryRow(
  user: ExportUserLike,
  collection: string,
  payload: Record<string, unknown>,
  chain: Record<string, unknown> | undefined,
  email: string,
  joinedAt: string,
) {
  const details = rec(payload.details);
  return {
    username: user.username,
    type: ACCOUNT_TYPE_LABELS[user.type] ?? user.type,
    displayName: collection ? formatSubjectName(collection, payload) : '',
    role: user.role,
    nodeStatus: user.status,
    chainStatus: str(chain?.status),
    braname: str(chain?.braname),
    email,
    emailVerified: user.is_email_verified,
    phone: str(payload.phone),
    inn: str(details.inn),
    ogrn: str(details.ogrn),
    address: str(payload.full_address),
    joinedAt,
    createdAt: formatIsoMoscow(user.created_at),
    publicKey: user.public_key,
    referer: user.referer,
  };
}

function buildIndividualRow(
  username: string,
  payload: Record<string, unknown>,
  email: string,
  status: string,
  joinedAt: string,
) {
  const passport = rec(payload.passport);
  return {
    username,
    lastName: str(payload.last_name),
    firstName: str(payload.first_name),
    middleName: str(payload.middle_name),
    birthdate: str(payload.birthdate),
    phone: str(payload.phone),
    email,
    fullAddress: str(payload.full_address),
    passportSeries: str(passport.series),
    passportNumber: str(passport.number),
    passportIssuedBy: str(passport.issued_by),
    passportIssuedAt: str(passport.issued_at),
    passportCode: str(passport.code),
    status,
    joinedAt,
  };
}

function buildEntrepreneurRow(
  username: string,
  payload: Record<string, unknown>,
  email: string,
  status: string,
  joinedAt: string,
) {
  const details = rec(payload.details);
  return {
    username,
    lastName: str(payload.last_name),
    firstName: str(payload.first_name),
    middleName: str(payload.middle_name),
    birthdate: str(payload.birthdate),
    inn: str(details.inn),
    ogrn: str(details.ogrn),
    country: str(payload.country),
    city: str(payload.city),
    fullAddress: str(payload.full_address),
    phone: str(payload.phone),
    email,
    status,
    joinedAt,
  };
}

function buildOrganizationRow(
  username: string,
  payload: Record<string, unknown>,
  email: string,
  status: string,
  joinedAt: string,
) {
  const details = rec(payload.details);
  const rep = rec(payload.represented_by);
  const repName = [rep.last_name, rep.first_name, rep.middle_name]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)
    .join(' ');
  return {
    username,
    orgType: str(payload.type),
    shortName: str(payload.short_name),
    fullName: str(payload.full_name),
    inn: str(details.inn),
    ogrn: str(details.ogrn),
    kpp: str(details.kpp),
    repName,
    repPosition: str(rep.position),
    repBasedOn: str(rep.based_on),
    country: str(payload.country),
    city: str(payload.city),
    fullAddress: str(payload.full_address),
    factAddress: str(payload.fact_address),
    phone: str(payload.phone),
    email,
    status,
    joinedAt,
  };
}

function buildPaymentMethodRow(pm: Record<string, unknown>) {
  return {
    username: str(pm.username),
    methodId: str(pm.method_id),
    methodType: str(pm.method_type),
    isDefault: Boolean(pm.is_default),
    details: pm.data ? JSON.stringify(pm.data) : '',
  };
}

const EOSIO_NAME_ALPHABET = '.12345abcdefghijklmnopqrstuvwxyz';

function buildUsernamePrimaryKeyMap(usernames: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const username of usernames) {
    const pk = eosioNameToUint64(username);
    if (pk) map.set(pk, username);
  }
  return map;
}

function indexChainParticipantRows(
  rows: Array<{ primary_key: string; value: unknown; present: boolean }>,
  pkToUsername: Map<string, string>,
): Map<string, Record<string, unknown>> {
  const map = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (!row.present || !row.value || typeof row.value !== 'object') continue;
    const val = row.value as Record<string, unknown>;
    const uname = typeof val.username === 'string' && val.username ? val.username : pkToUsername.get(row.primary_key);
    if (uname) map.set(uname, val);
  }
  return map;
}

/**
 * Кодирует имя аккаунта EOSIO/Antelope в десятичную строку uint64 (`blockchain_deltas.primary_key`)
 * без прямого импорта `@wharfkit/antelope` в прикладном слое.
 */
export function eosioNameToUint64(name: string): string | null {
  if (!name || name.length > 13) return null;
  let value = BigInt(0);
  const limit = Math.min(name.length, 12);
  for (let i = 0; i < limit; i++) {
    const idx = EOSIO_NAME_ALPHABET.indexOf(name[i]);
    if (idx < 0) return null;
    value |= BigInt(idx) << BigInt(64 - 5 * (i + 1));
  }
  if (name.length === 13) {
    const idx = EOSIO_NAME_ALPHABET.indexOf(name[12]);
    if (idx < 0 || idx > 15) return null;
    value |= BigInt(idx);
  }
  return value.toString();
}
