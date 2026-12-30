// i18n-ignore-file: структура папок и заголовки колонок бухгалтерии в оффлайн-архиве кооператива
import { Inject, Injectable } from '@nestjs/common';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { LEDGER2_STATE_PORT, type Ledger2StatePort } from '~/domain/ledger2/ports/ledger2-state.port';
import { t } from '~/i18n';
import { formatIsoMoscow, SectionTableBuilder } from '../utils/spreadsheet-writer.util';
import type { DataExportExecutionContext, DataExportSectionResult } from './exporter.types';

const BATCH_SIZE = 500;
const FOLDER = '06_Бухгалтерия';

const ACCOUNTS_COLUMNS = [
  { key: 'id', header: 'Код счёта', width: 14, isNumeric: true },
  { key: 'name', header: 'Наименование счёта', width: 42 },
  { key: 'accountType', header: 'Тип счёта', width: 14, isNumeric: true },
  { key: 'balance', header: 'Остаток (баланс)', width: 22 },
  { key: 'debitBalance', header: 'Дебетовый оборот', width: 22 },
  { key: 'creditBalance', header: 'Кредитовый оборот', width: 22 },
];

const WALLETS_COLUMNS = [
  { key: 'id', header: 'ID кошелька', width: 22 },
  { key: 'name', header: 'Наименование кошелька', width: 38 },
  { key: 'available', header: 'Доступно', width: 22 },
  { key: 'blocked', header: 'Заблокировано', width: 22 },
];

const PROGRAM_WALLETS_COLUMNS = [
  { key: 'username', header: 'Пайщик (username)', width: 18 },
  { key: 'subjectName', header: 'ФИО / наименование', width: 32 },
  { key: 'programId', header: 'ID программы', width: 16 },
  { key: 'agreementId', header: 'ID соглашения', width: 16 },
  { key: 'available', header: 'Доступно', width: 20 },
  { key: 'blocked', header: 'Заблокировано', width: 20 },
  { key: 'membershipContribution', header: 'Членский взнос', width: 20 },
  { key: 'status', header: 'Статус', width: 16 },
];

const OPERATIONS_COLUMNS = [
  { key: 'createdAt', header: 'Дата и время', width: 22 },
  { key: 'blockNum', header: 'Блок', width: 14, isNumeric: true },
  { key: 'globalSequence', header: 'Global sequence', width: 18 },
  { key: 'action', header: 'Действие', width: 16 },
  { key: 'operationCode', header: 'Код операции', width: 24 },
  { key: 'processHash', header: 'Хэш процесса', width: 40 },
  { key: 'username', header: 'Пайщик (username)', width: 18 },
  { key: 'subjectName', header: 'ФИО / наименование', width: 32 },
  { key: 'accountId', header: 'Код счёта', width: 14, isNumeric: true },
  { key: 'walletFrom', header: 'Кошелёк списания', width: 22 },
  { key: 'walletTo', header: 'Кошелёк зачисления', width: 22 },
  { key: 'quantity', header: 'Сумма', width: 20 },
  { key: 'memo', header: 'Комментарий (memo)', width: 44 },
];

const POSTINGS_COLUMNS = [
  { key: 'createdAt', header: 'Дата и время', width: 22 },
  { key: 'blockNum', header: 'Блок', width: 14, isNumeric: true },
  { key: 'processHash', header: 'Хэш процесса', width: 40 },
  { key: 'operationCode', header: 'Код операции', width: 24 },
  { key: 'debitAccountId', header: 'Дебет (счёт)', width: 14, isNumeric: true },
  { key: 'creditAccountId', header: 'Кредит (счёт)', width: 14, isNumeric: true },
  { key: 'quantity', header: 'Сумма', width: 20 },
  { key: 'username', header: 'Пайщик (username)', width: 18 },
  { key: 'subjectName', header: 'ФИО / наименование', width: 32 },
  { key: 'memo', header: 'Комментарий (memo)', width: 44 },
];

/**
 * Экспортёр раздела `06_Бухгалтерия/`:
 *   - `LEDGER_ACCOUNTS`: счета `ledger2`, кошельки кооператива и программные кошельки пайщиков;
 *   - `LEDGER_POSTINGS`: журнал всех операций учёта и журнал двойных бухгалтерских проводок.
 */
@Injectable()
export class LedgerExporter {
  constructor(
    @Inject(KYSELY) private readonly db: Database,
    @Inject(LEDGER2_STATE_PORT) private readonly ledger2State: Ledger2StatePort,
  ) {}

  async exportAccounts(ctx: DataExportExecutionContext): Promise<DataExportSectionResult> {
    await ctx.reportSectionProgress(t('dataExport.progress.ledgerAccounts'), 0.05);

    const builder = new SectionTableBuilder({
      format: ctx.tableFormat,
      workDir: ctx.workDir,
      xlsxFileName: 'Счета_и_кошельки.xlsx',
    });
    const accountsSheet = builder.createSheet({ sheetTitle: 'Бухгалтерские счета', csvFileName: 'ledger_accounts.csv', columns: ACCOUNTS_COLUMNS });
    const walletsSheet = builder.createSheet({ sheetTitle: 'Кошельки кооператива', csvFileName: 'ledger_wallets.csv', columns: WALLETS_COLUMNS });
    const programWalletsSheet = builder.createSheet({ sheetTitle: 'Кошельки пайщиков', csvFileName: 'program_wallets.csv', columns: PROGRAM_WALLETS_COLUMNS });

    await this.writeCoopAccountsAndWallets(ctx.coopname, accountsSheet, walletsSheet);
    await this.writeProgramWallets(ctx, programWalletsSheet);

    await accountsSheet.commit();
    await walletsSheet.commit();
    await programWalletsSheet.commit();
    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }
    return { rowCount: totalRows, pdfCount: 0, attachmentCount: 0 };
  }

  private async writeCoopAccountsAndWallets(
    coopname: string,
    accountsSheet: ReturnType<SectionTableBuilder['createSheet']>,
    walletsSheet: ReturnType<SectionTableBuilder['createSheet']>,
  ): Promise<void> {
    const [accounts, wallets] = await Promise.all([
      this.ledger2State.getAccounts(coopname),
      this.ledger2State.getWallets(coopname),
    ]);
    for (const acc of accounts) {
      accountsSheet.addRow({
        id: acc.id,
        name: acc.name,
        accountType: acc.accountType,
        balance: acc.balance,
        debitBalance: acc.debitBalance,
        creditBalance: acc.creditBalance,
      });
    }
    for (const w of wallets) {
      walletsSheet.addRow({ id: w.id, name: w.name, available: w.available, blocked: w.blocked });
    }
  }

  private async writeProgramWallets(
    ctx: DataExportExecutionContext,
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
  ): Promise<void> {
    let offset = 0;
    while (true) {
      const rows = await this.db
        .selectFrom('program_wallets')
        .selectAll()
        .where('coopname', '=', ctx.coopname)
        .where('present', '=', true)
        .orderBy('username', 'asc')
        .orderBy('program_id', 'asc')
        .offset(offset)
        .limit(BATCH_SIZE)
        .execute();
      if (rows.length === 0) break;

      await ctx.nameCache.preload(rows.map((r) => r.username));
      for (const row of rows) {
        sheet.addRow({
          username: row.username,
          subjectName: ctx.nameCache.get(row.username),
          programId: row.program_id,
          agreementId: row.agreement_id,
          available: row.available,
          blocked: row.blocked,
          membershipContribution: row.membership_contribution,
          status: row.status,
        });
      }
      offset += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }
  }

  async exportPostings(ctx: DataExportExecutionContext): Promise<DataExportSectionResult> {
    await ctx.reportSectionProgress(t('dataExport.progress.ledgerPostings'), 0.05);

    const builder = new SectionTableBuilder({
      format: ctx.tableFormat,
      workDir: ctx.workDir,
      xlsxFileName: 'Операции_и_проводки.xlsx',
    });
    const operationsSheet = builder.createSheet({ sheetTitle: 'Операции', csvFileName: 'ledger_operations.csv', columns: OPERATIONS_COLUMNS });
    const postingsSheet = builder.createSheet({ sheetTitle: 'Проводки', csvFileName: 'ledger_postings.csv', columns: POSTINGS_COLUMNS });

    await this.writeOperations(ctx, operationsSheet);
    await ctx.reportSectionProgress(t('dataExport.progress.ledgerPostings'), 0.5);
    await this.writePostings(ctx, postingsSheet);

    await operationsSheet.commit();
    await postingsSheet.commit();
    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }
    return { rowCount: totalRows, pdfCount: 0, attachmentCount: 0 };
  }

  private async writeOperations(
    ctx: DataExportExecutionContext,
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
  ): Promise<void> {
    let page = 1;
    while (true) {
      const resp = await this.ledger2State.getHistory({ coopname: ctx.coopname, page, limit: BATCH_SIZE, sortOrder: 'ASC' });
      if (resp.items.length === 0) break;
      await ctx.nameCache.preload(resp.items.map((item) => item.username));
      for (const op of resp.items) {
        if (!inDateRange(op.createdAt, ctx.dateFrom, ctx.dateTo)) continue;
        sheet.addRow(buildOperationRow(op, ctx.nameCache.get(op.username)));
      }
      if (page >= resp.totalPages) break;
      page += 1;
    }
  }

  private async writePostings(
    ctx: DataExportExecutionContext,
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
  ): Promise<void> {
    let page = 1;
    while (true) {
      const resp = await this.ledger2State.getPostings({ coopname: ctx.coopname, page, limit: BATCH_SIZE, sortOrder: 'ASC' });
      if (resp.items.length === 0) break;
      await ctx.nameCache.preload(resp.items.map((item) => item.username));
      for (const p of resp.items) {
        if (!inDateRange(p.createdAt, ctx.dateFrom, ctx.dateTo)) continue;
        sheet.addRow(buildPostingRow(p, ctx.nameCache.get(p.username)));
      }
      if (page >= resp.totalPages) break;
      page += 1;
    }
  }
}

function buildOperationRow(
  op: {
    createdAt: Date | string;
    blockNum: number;
    globalSequence: string | number;
    action: string;
    operationCode?: string | null;
    processHash?: string | null;
    username?: string | null;
    accountId?: number | null;
    walletFrom?: string | null;
    walletTo?: string | null;
    quantity?: string | null;
    memo?: string | null;
  },
  subjectName: string,
) {
  return {
    createdAt: formatIsoMoscow(op.createdAt),
    blockNum: op.blockNum,
    globalSequence: String(op.globalSequence),
    action: op.action,
    operationCode: op.operationCode ?? '',
    processHash: op.processHash ?? '',
    username: op.username ?? '',
    subjectName,
    accountId: op.accountId ?? '',
    walletFrom: op.walletFrom ?? '',
    walletTo: op.walletTo ?? '',
    quantity: op.quantity ?? '',
    memo: op.memo ?? '',
  };
}

function buildPostingRow(
  p: {
    createdAt: Date | string;
    blockNum: number;
    processHash?: string | null;
    operationCode?: string | null;
    debitAccountId?: number | null;
    creditAccountId?: number | null;
    quantity?: string | null;
    username?: string | null;
    memo?: string | null;
  },
  subjectName: string,
) {
  return {
    createdAt: formatIsoMoscow(p.createdAt),
    blockNum: p.blockNum,
    processHash: p.processHash ?? '',
    operationCode: p.operationCode ?? '',
    debitAccountId: p.debitAccountId ?? '',
    creditAccountId: p.creditAccountId ?? '',
    quantity: p.quantity ?? '',
    username: p.username ?? '',
    subjectName,
    memo: p.memo ?? '',
  };
}

function inDateRange(value: Date | string | null | undefined, from: Date | null, to: Date | null): boolean {
  if (!from && !to) return true;
  if (!value) return false;
  const ts = (value instanceof Date ? value : new Date(value)).getTime();
  if (Number.isNaN(ts)) return false;
  if (from && ts < from.getTime()) return false;
  if (to && ts > to.getTime()) return false;
  return true;
}
