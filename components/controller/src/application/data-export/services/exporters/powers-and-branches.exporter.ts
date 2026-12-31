// i18n-ignore-file: структура папок и заголовки колонок доверенностей и участков в оффлайн-архиве кооператива
import { Inject, Injectable } from '@nestjs/common';
import { BranchContract } from 'cooptypes';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { t } from '~/i18n';
import { formatIsoMoscow, SectionTableBuilder } from '../utils/spreadsheet-writer.util';
import type { DataExportExecutionContext, DataExportSectionResult } from './exporter.types';

const BATCH_SIZE = 500;
const FOLDER = '07_Доверенности_и_участки';

const POA_COLUMNS = [
  { key: 'id', header: 'ID', width: 12, isNumeric: true },
  { key: 'number', header: 'Номер', width: 12, isNumeric: true },
  { key: 'type', header: 'Тип доверенности', width: 22 },
  { key: 'status', header: 'Статус', width: 16 },
  { key: 'holder', header: 'Держатель (username)', width: 18 },
  { key: 'holderName', header: 'ФИО держателя', width: 32 },
  { key: 'braname', header: 'Участок', width: 18 },
  { key: 'subjectTitle', header: 'Наименование / предмет', width: 38 },
  { key: 'issuedAt', header: 'Дата выдачи', width: 22 },
  { key: 'validUntil', header: 'Действует до', width: 22 },
  { key: 'signedAt', header: 'Дата подписи', width: 22 },
  { key: 'protocolNumber', header: 'Номер протокола', width: 16 },
  { key: 'protocolDate', header: 'Дата протокола', width: 16 },
  { key: 'documentHash', header: 'Хэш документа', width: 40 },
];

const BRANCHES_COLUMNS = [
  { key: 'braname', header: 'Код участка (braname)', width: 20 },
  { key: 'trustee', header: 'Председатель участка (username)', width: 22 },
  { key: 'trusteeName', header: 'ФИО председателя участка', width: 32 },
  { key: 'trusted', header: 'Доверенные лица', width: 44 },
  { key: 'status', header: 'Статус', width: 16 },
];

/**
 * Экспортёр раздела `07_Доверенности_и_участки/` (`POWERS_OF_ATTORNEY_AND_BRANCHES`).
 *
 * Формирует 2 таблицы:
 *   1. Доверенности кооператива (`powers_of_attorney`);
 *   2. Кооперативные участки (`blockchain_deltas` `branch::branches`).
 */
@Injectable()
export class PowersAndBranchesExporter {
  constructor(@Inject(KYSELY) private readonly db: Database) {}

  async export(ctx: DataExportExecutionContext): Promise<DataExportSectionResult> {
    await ctx.reportSectionProgress(t('dataExport.progress.powersAndBranches'), 0.05);

    const builder = new SectionTableBuilder({
      format: ctx.tableFormat,
      workDir: ctx.workDir,
      xlsxFileName: 'Доверенности_и_участки.xlsx',
    });
    const poaSheet = builder.createSheet({
      sheetTitle: 'Доверенности',
      csvFileName: 'powers_of_attorney.csv',
      columns: POA_COLUMNS,
    });
    const branchesSheet = builder.createSheet({
      sheetTitle: 'Кооперативные участки',
      csvFileName: 'branches.csv',
      columns: BRANCHES_COLUMNS,
    });

    await this.exportPowersOfAttorney(ctx, poaSheet);
    await this.exportBranches(ctx, branchesSheet);

    await poaSheet.commit();
    await branchesSheet.commit();
    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }
    return { rowCount: totalRows, pdfCount: 0, attachmentCount: 0 };
  }

  private async exportPowersOfAttorney(
    ctx: DataExportExecutionContext,
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
  ): Promise<void> {
    let offset = 0;
    while (true) {
      let query = this.db
        .selectFrom('powers_of_attorney')
        .selectAll()
        .where('coopname', '=', ctx.coopname)
        .orderBy('issued_at', 'asc')
        .orderBy('id', 'asc')
        .offset(offset)
        .limit(BATCH_SIZE);
      if (ctx.dateFrom) query = query.where('issued_at', '>=', ctx.dateFrom);
      if (ctx.dateTo) query = query.where('issued_at', '<=', ctx.dateTo);

      const rows = await query.execute();
      if (rows.length === 0) break;

      await ctx.nameCache.preload(rows.map((r) => r.holder));
      for (const row of rows) {
        sheet.addRow({
          id: row.id,
          number: row.number,
          type: row.type,
          status: row.status,
          holder: row.holder,
          holderName: ctx.nameCache.get(row.holder),
          braname: row.braname,
          subjectTitle: row.subject_title,
          issuedAt: formatIsoMoscow(row.issued_at),
          validUntil: formatIsoMoscow(row.valid_until),
          signedAt: formatIsoMoscow(row.signed_at),
          protocolNumber: row.protocol_number,
          protocolDate: row.protocol_date,
          documentHash: row.document_hash,
        });
      }
      offset += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }
  }

  private async exportBranches(
    ctx: DataExportExecutionContext,
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
  ): Promise<void> {
    const deltaRows = await this.db
      .selectFrom('blockchain_deltas')
      .distinctOn('primary_key')
      .select(['primary_key', 'value', 'present'])
      .where('code', '=', BranchContract.contractName.production)
      .where('table', '=', BranchContract.Tables.Branches.tableName)
      .where('scope', '=', ctx.coopname)
      .orderBy('primary_key', 'asc')
      .orderBy('block_num', 'desc')
      .orderBy('id', 'desc')
      .execute();

    const activeBranches = extractActiveBranches(deltaRows);
    const people = activeBranches.flatMap((b) => [
      String(b.trustee ?? ''),
      ...(Array.isArray(b.trusted) ? b.trusted.map(String) : []),
    ]);
    await ctx.nameCache.preload(people);

    for (const b of activeBranches) {
      const trustee = String(b.trustee ?? '');
      sheet.addRow({
        braname: String(b.braname ?? ''),
        trustee,
        trusteeName: ctx.nameCache.get(trustee),
        trusted: formatTrustedList(b.trusted, ctx),
        status: String(b.status ?? 'active'),
      });
    }
  }
}

function extractActiveBranches(
  deltaRows: Array<{ primary_key: string; value: unknown; present: boolean }>,
): Array<Record<string, unknown>> {
  const seen = new Set<string>();
  const active: Array<Record<string, unknown>> = [];
  for (const row of deltaRows) {
    if (seen.has(row.primary_key)) continue;
    seen.add(row.primary_key);
    if (row.present && row.value && typeof row.value === 'object') {
      active.push(row.value as Record<string, unknown>);
    }
  }
  return active;
}

function formatTrustedList(trusted: unknown, ctx: DataExportExecutionContext): string {
  if (!Array.isArray(trusted)) return '';
  return trusted
    .map((u) => {
      const uname = String(u);
      const name = ctx.nameCache.get(uname);
      return name ? `${name} (${uname})` : uname;
    })
    .join(', ');
}
