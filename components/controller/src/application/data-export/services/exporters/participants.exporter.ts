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

    const summarySheet = builder.createSheet({
      sheetTitle: 'Все пайщики',
      csvFileName: 'participants_summary.csv',
      columns: [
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
      ],
    });

    const individualsSheet = builder.createSheet({
      sheetTitle: 'Физические лица',
      csvFileName: 'individuals.csv',
      columns: [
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
      ],
    });

    const entrepreneursSheet = builder.createSheet({
      sheetTitle: 'ИП',
      csvFileName: 'entrepreneurs.csv',
      columns: [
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
      ],
    });

    const organizationsSheet = builder.createSheet({
      sheetTitle: 'Организации',
      csvFileName: 'organizations.csv',
      columns: [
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
      ],
    });

    const paymentMethodsSheet = builder.createSheet({
      sheetTitle: 'Платёжные реквизиты',
      csvFileName: 'payment_methods.csv',
      columns: [
        { key: 'username', header: 'Учётное имя', width: 18 },
        { key: 'methodId', header: 'ID реквизита', width: 26 },
        { key: 'methodType', header: 'Тип способа оплаты', width: 20 },
        { key: 'isDefault', header: 'Основной', width: 12 },
        { key: 'details', header: 'Реквизиты', width: 60 },
      ],
    });

    let offset = 0;
    while (true) {
      let query = this.db
        .selectFrom('users')
        .selectAll()
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .offset(offset)
        .limit(BATCH_SIZE);

      if (ctx.dateFrom) {
        query = query.where(sql<boolean>`COALESCE(joined_at, created_at) >= ${ctx.dateFrom}`);
      }
      if (ctx.dateTo) {
        query = query.where(sql<boolean>`COALESCE(joined_at, created_at) <= ${ctx.dateTo}`);
      }

      const users = await query.execute();
      if (users.length === 0) break;

      const usernames = users.map((u) => u.username);
      const [recordsMap, paymentMethodsList, chainMap] = await Promise.all([
        this.loadLatestPrivateRecords(usernames),
        this.loadPaymentMethods(usernames),
        this.loadChainParticipants(ctx.coopname, usernames),
      ]);

      for (const user of users) {
        const priv = recordsMap.get(user.username);
        const payload = priv?.payload ?? {};
        const collection = priv?.collection ?? '';
        const chain = chainMap.get(user.username);
        const details = (payload.details ?? {}) as Record<string, unknown>;
        const passport = (payload.passport ?? {}) as Record<string, unknown>;
        const rep = (payload.represented_by ?? {}) as Record<string, unknown>;
        const displayName = collection ? formatSubjectName(collection, payload) : '';
        const joinedAt = formatIsoMoscow(user.joined_at ?? (chain?.created_at as string | undefined) ?? null);

        summarySheet.addRow({
          username: user.username,
          type: ACCOUNT_TYPE_LABELS[user.type] ?? user.type,
          displayName,
          role: user.role,
          nodeStatus: user.status,
          chainStatus: String(chain?.status ?? ''),
          braname: String(chain?.braname ?? ''),
          email: user.email ?? String(payload.email ?? ''),
          emailVerified: user.is_email_verified,
          phone: String(payload.phone ?? ''),
          inn: String(details.inn ?? ''),
          ogrn: String(details.ogrn ?? ''),
          address: String(payload.full_address ?? ''),
          joinedAt,
          createdAt: formatIsoMoscow(user.created_at),
          publicKey: user.public_key,
          referer: user.referer,
        });

        if (collection === 'individuals') {
          individualsSheet.addRow({
            username: user.username,
            lastName: String(payload.last_name ?? ''),
            firstName: String(payload.first_name ?? ''),
            middleName: String(payload.middle_name ?? ''),
            birthdate: String(payload.birthdate ?? ''),
            phone: String(payload.phone ?? ''),
            email: user.email ?? String(payload.email ?? ''),
            fullAddress: String(payload.full_address ?? ''),
            passportSeries: String(passport.series ?? ''),
            passportNumber: String(passport.number ?? ''),
            passportIssuedBy: String(passport.issued_by ?? ''),
            passportIssuedAt: String(passport.issued_at ?? ''),
            passportCode: String(passport.code ?? ''),
            status: String(chain?.status ?? user.status),
            joinedAt,
          });
        } else if (collection === 'entrepreneurs') {
          entrepreneursSheet.addRow({
            username: user.username,
            lastName: String(payload.last_name ?? ''),
            firstName: String(payload.first_name ?? ''),
            middleName: String(payload.middle_name ?? ''),
            birthdate: String(payload.birthdate ?? ''),
            inn: String(details.inn ?? ''),
            ogrn: String(details.ogrn ?? ''),
            country: String(payload.country ?? ''),
            city: String(payload.city ?? ''),
            fullAddress: String(payload.full_address ?? ''),
            phone: String(payload.phone ?? ''),
            email: user.email ?? String(payload.email ?? ''),
            status: String(chain?.status ?? user.status),
            joinedAt,
          });
        } else if (collection === 'organizations') {
          const repName = [rep.last_name, rep.first_name, rep.middle_name]
            .map((v) => (typeof v === 'string' ? v.trim() : ''))
            .filter(Boolean)
            .join(' ');
          organizationsSheet.addRow({
            username: user.username,
            orgType: String(payload.type ?? ''),
            shortName: String(payload.short_name ?? ''),
            fullName: String(payload.full_name ?? ''),
            inn: String(details.inn ?? ''),
            ogrn: String(details.ogrn ?? ''),
            kpp: String(details.kpp ?? ''),
            repName,
            repPosition: String(rep.position ?? ''),
            repBasedOn: String(rep.based_on ?? ''),
            country: String(payload.country ?? ''),
            city: String(payload.city ?? ''),
            fullAddress: String(payload.full_address ?? ''),
            factAddress: String(payload.fact_address ?? ''),
            phone: String(payload.phone ?? ''),
            email: user.email ?? String(payload.email ?? ''),
            status: String(chain?.status ?? user.status),
            joinedAt,
          });
        }
      }

      for (const pm of paymentMethodsList) {
        paymentMethodsSheet.addRow({
          username: String(pm.username ?? ''),
          methodId: String(pm.method_id ?? ''),
          methodType: String(pm.method_type ?? ''),
          isDefault: Boolean(pm.is_default),
          details: pm.data ? JSON.stringify(pm.data) : '',
        });
      }

      offset += users.length;
      if (users.length < BATCH_SIZE) break;
    }

    await summarySheet.commit();
    await individualsSheet.commit();
    await entrepreneursSheet.commit();
    await organizationsSheet.commit();
    await paymentMethodsSheet.commit();

    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }

    return { rowCount: totalRows, pdfCount: 0, attachmentCount: 0 };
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
    const map = new Map<string, Record<string, unknown>>();
    if (usernames.length === 0) return map;

    const rows = await this.db
      .selectFrom('blockchain_deltas')
      .select(['primary_key', 'value', 'present'])
      .where('code', '=', SovietContract.contractName.production)
      .where('table', '=', SovietContract.Tables.Participants.tableName)
      .where('scope', '=', coopname)
      .where('primary_key', 'in', usernames)
      .orderBy('block_num', 'desc')
      .execute();

    for (const row of rows) {
      if (map.has(row.primary_key)) continue;
      if (row.present && row.value && typeof row.value === 'object') {
        map.set(row.primary_key, row.value as Record<string, unknown>);
      }
    }
    return map;
  }
}
