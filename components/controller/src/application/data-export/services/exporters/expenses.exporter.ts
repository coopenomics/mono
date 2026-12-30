// i18n-ignore-file: структура папок и заголовки колонок реестра расходов в оффлайн-архиве кооператива
import { Inject, Injectable, Optional } from '@nestjs/common';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { MinioFileStorageAdapter } from '~/infrastructure/file-storage/minio-file-storage.adapter';
import { t } from '~/i18n';
import { DataExportSection } from '../../enums/data-export.enums';
import { formatIsoMoscow, SectionTableBuilder } from '../utils/spreadsheet-writer.util';
import { sanitizeArchiveSegment } from '../utils/sig-file-builder.util';
import { isAlreadyCompressedExt, type DataExportExecutionContext, type DataExportSectionResult } from './exporter.types';

const BATCH_SIZE = 500;
const FOLDER = '05_Расходы';
const EXPENSES_BUCKET_PREFIX = 'expenses-files';

const PROPOSAL_COLUMNS = [
  { key: 'id', header: 'ID', width: 12, isNumeric: true },
  { key: 'proposalHash', header: 'Хэш записки', width: 40 },
  { key: 'createdAt', header: 'Дата создания', width: 22 },
  { key: 'updatedAt', header: 'Обновлено', width: 22 },
  { key: 'username', header: 'Инициатор (username)', width: 18 },
  { key: 'subjectName', header: 'ФИО инициатора', width: 30 },
  { key: 'sourceWallet', header: 'Кошелёк-источник', width: 22 },
  { key: 'status', header: 'Статус', width: 18 },
  { key: 'totalPlanned', header: 'Плановая сумма', width: 18 },
  { key: 'totalActual', header: 'Фактическая сумма', width: 18 },
  { key: 'itemsSummary', header: 'Позиции расхода', width: 52 },
  { key: 'filesCount', header: 'Число файлов', width: 14, isNumeric: true },
  { key: 'filesPaths', header: 'Пути к файлам в архиве', width: 52 },
];

const PLAN_COLUMNS = [
  { key: 'id', header: 'ID', width: 12, isNumeric: true },
  { key: 'createdAt', header: 'Дата создания', width: 22 },
  { key: 'dueDate', header: 'Срок оплаты', width: 22 },
  { key: 'paidAt', header: 'Дата оплаты', width: 22 },
  { key: 'title', header: 'Назначение расхода', width: 38 },
  { key: 'amount', header: 'Сумма', width: 16, isNumeric: true },
  { key: 'braname', header: 'Участок', width: 18 },
  { key: 'recipientType', header: 'Тип получателя', width: 16 },
  { key: 'recipient', header: 'Получатель / контрагент', width: 30 },
  { key: 'paymentPurpose', header: 'Назначение платежа', width: 38 },
  { key: 'recurrence', header: 'Периодичность', width: 16 },
  { key: 'creator', header: 'Создал', width: 24 },
  { key: 'proposalHash', header: 'Хэш связанной записки', width: 40 },
];

const COUNTERPARTY_COLUMNS = [
  { key: 'id', header: 'ID', width: 12, isNumeric: true },
  { key: 'kind', header: 'Вид', width: 16 },
  { key: 'name', header: 'Наименование', width: 36 },
  { key: 'taxId', header: 'ИНН', width: 16 },
  { key: 'braname', header: 'Участок', width: 18 },
  { key: 'paymentPurpose', header: 'Назначение по умолчанию', width: 36 },
  { key: 'requisites', header: 'Реквизиты', width: 52 },
  { key: 'archived', header: 'В архиве', width: 12 },
  { key: 'creator', header: 'Добавил', width: 24 },
  { key: 'createdAt', header: 'Дата создания', width: 22 },
];

/**
 * Экспортёр раздела `05_Расходы/` (`EXPENSES`).
 *
 * Формирует 3 таблицы:
 *   1. Служебные записки (`expense_proposals`);
 *   2. План расходов (`expense_plans`);
 *   3. Контрагенты (`expense_counterparties`).
 * При `includeAttachments = true` и доступном MinIO потоково выгружает файлы из `expense_files` в `05_Расходы/Файлы/`.
 */
@Injectable()
export class ExpensesExporter {
  constructor(
    @Inject(KYSELY) private readonly db: Database,
    @Optional() @Inject(MinioFileStorageAdapter) private readonly fileStorage?: MinioFileStorageAdapter | null,
  ) {}

  async export(ctx: DataExportExecutionContext): Promise<DataExportSectionResult> {
    await ctx.reportSectionProgress(t('dataExport.progress.expenses'), 0.05);

    const builder = new SectionTableBuilder({
      format: ctx.tableFormat,
      workDir: ctx.workDir,
      xlsxFileName: 'Реестр_расходов.xlsx',
    });
    const proposalsSheet = builder.createSheet({ sheetTitle: 'Служебные записки', csvFileName: 'expense_proposals.csv', columns: PROPOSAL_COLUMNS });
    const plansSheet = builder.createSheet({ sheetTitle: 'План расходов', csvFileName: 'expense_plans.csv', columns: PLAN_COLUMNS });
    const counterpartiesSheet = builder.createSheet({ sheetTitle: 'Контрагенты', csvFileName: 'expense_counterparties.csv', columns: COUNTERPARTY_COLUMNS });

    const attachmentCount = await this.exportProposals(ctx, proposalsSheet);
    const counterpartyNames = await this.exportCounterparties(ctx, counterpartiesSheet);
    await this.exportPlans(ctx, plansSheet, counterpartyNames);

    await proposalsSheet.commit();
    await plansSheet.commit();
    await counterpartiesSheet.commit();
    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }
    return { rowCount: totalRows, pdfCount: 0, attachmentCount };
  }

  private async exportProposals(
    ctx: DataExportExecutionContext,
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
  ): Promise<number> {
    let offset = 0;
    let attachmentCount = 0;
    while (true) {
      let query = this.db
        .selectFrom('expense_proposals')
        .selectAll()
        .where('coopname', '=', ctx.coopname)
        .where('present', '=', true)
        .orderBy('created_at', 'asc')
        .offset(offset)
        .limit(BATCH_SIZE);
      if (ctx.dateFrom) query = query.where('created_at', '>=', ctx.dateFrom);
      if (ctx.dateTo) query = query.where('created_at', '<=', ctx.dateTo);

      const rows = await query.execute();
      if (rows.length === 0) break;

      await ctx.nameCache.preload(rows.map((r) => r.username));
      const filesByProposal = await this.loadExpenseFilesMap(ctx.coopname, rows.map((r) => r.proposal_hash.toLowerCase()));
      for (const row of rows) {
        const attached = filesByProposal.get(row.proposal_hash.toLowerCase()) ?? [];
        const exportedPaths = await this.streamProposalAttachments(ctx, row.proposal_hash, attached);
        attachmentCount += exportedPaths.length;
        sheet.addRow(buildProposalRow(row, ctx.nameCache.get(row.username), attached.length, exportedPaths));
      }
      offset += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }
    return attachmentCount;
  }

  private async loadExpenseFilesMap(coopname: string, hashes: string[]) {
    const expenseFiles = await this.db
      .selectFrom('expense_files')
      .selectAll()
      .where('coopname', '=', coopname)
      .where('proposal_hash', 'in', hashes)
      .orderBy('id', 'asc')
      .execute();
    const map = new Map<string, typeof expenseFiles>();
    for (const ef of expenseFiles) {
      const key = ef.proposal_hash.toLowerCase();
      const list = map.get(key) ?? [];
      list.push(ef);
      map.set(key, list);
    }
    return map;
  }

  private async streamProposalAttachments(
    ctx: DataExportExecutionContext,
    proposalHash: string,
    attached: Array<{ id: number; kind: string; original_filename: string | null; storage_key: string }>,
  ): Promise<string[]> {
    if (!ctx.includeAttachments || attached.length === 0 || !this.fileStorage) return [];
    const exportedPaths: string[] = [];
    for (const ef of attached) {
      const safeName = sanitizeArchiveSegment(ef.original_filename ?? `file_${ef.id}`, 64);
      const zipEntry = `${FOLDER}/Файлы/${proposalHash.slice(0, 8).toLowerCase()}/${ef.kind}_${ef.id}_${safeName}`;
      const physicalKey = `${EXPENSES_BUCKET_PREFIX}/${ef.storage_key}`;
      if (await this.streamSingleExpenseFile(ctx, physicalKey, zipEntry, safeName, proposalHash)) {
        exportedPaths.push(zipEntry);
      }
    }
    return exportedPaths;
  }

  private async streamSingleExpenseFile(
    ctx: DataExportExecutionContext,
    physicalKey: string,
    zipEntry: string,
    safeName: string,
    proposalHash: string,
  ): Promise<boolean> {
    try {
      const obj = await this.fileStorage!.fetchObjectForReadProxy(physicalKey);
      await ctx.appendStream(obj.stream, zipEntry, { store: isAlreadyCompressedExt(safeName) });
      return true;
    } catch (e) {
      ctx.addWarning({
        section: DataExportSection.EXPENSES,
        code: 'ATTACHMENT_UNAVAILABLE',
        item: physicalKey,
        message: `Не удалось выгрузить файл расхода ${proposalHash}: ${e instanceof Error ? e.message : e}`,
      });
      return false;
    }
  }

  private async exportCounterparties(
    ctx: DataExportExecutionContext,
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
  ): Promise<Map<number, string>> {
    const names = new Map<number, string>();
    let offset = 0;
    while (true) {
      const rows = await this.db
        .selectFrom('expense_counterparties')
        .selectAll()
        .where('coopname', '=', ctx.coopname)
        .orderBy('id', 'asc')
        .offset(offset)
        .limit(BATCH_SIZE)
        .execute();
      if (rows.length === 0) break;

      await ctx.nameCache.preload(rows.map((r) => r.creator));
      for (const row of rows) {
        names.set(row.id, `${row.name} (ИНН ${row.tax_id})`);
        sheet.addRow({
          id: row.id,
          kind: row.kind,
          name: row.name,
          taxId: row.tax_id,
          braname: row.braname ?? '',
          paymentPurpose: row.payment_purpose ?? '',
          requisites: row.requisites ? JSON.stringify(row.requisites) : '',
          archived: row.archived,
          creator: formatCreator(row.creator, ctx.nameCache.get(row.creator)),
          createdAt: formatIsoMoscow(row.created_at),
        });
      }
      offset += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }
    return names;
  }

  private async exportPlans(
    ctx: DataExportExecutionContext,
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
    counterpartyNames: Map<number, string>,
  ): Promise<void> {
    let offset = 0;
    while (true) {
      let query = this.db
        .selectFrom('expense_plans')
        .selectAll()
        .where('coopname', '=', ctx.coopname)
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .offset(offset)
        .limit(BATCH_SIZE);
      if (ctx.dateFrom) query = query.where('created_at', '>=', ctx.dateFrom);
      if (ctx.dateTo) query = query.where('created_at', '<=', ctx.dateTo);

      const rows = await query.execute();
      if (rows.length === 0) break;

      await ctx.nameCache.preload(rows.flatMap((r) => [r.creator, r.recipient]));
      for (const row of rows) {
        sheet.addRow(buildPlanRow(row, counterpartyNames, ctx));
      }
      offset += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }
  }
}

function buildProposalRow(
  row: {
    id: number | null;
    proposal_hash: string;
    created_at: Date | string | null;
    updated_at: Date | string | null;
    username: string;
    source_wallet: string;
    status: unknown;
    total_planned: string;
    total_actual: string;
    items: unknown;
  },
  subjectName: string,
  filesCount: number,
  exportedPaths: string[],
) {
  const items = Array.isArray(row.items) ? (row.items as Record<string, unknown>[]) : [];
  const itemsSummary = items
    .map((it) => `${it.title ?? it.description ?? ''} (${it.planned_amount ?? it.amount ?? ''})`.trim())
    .filter(Boolean)
    .join('; ');
  return {
    id: row.id ?? '',
    proposalHash: row.proposal_hash,
    createdAt: formatIsoMoscow(row.created_at),
    updatedAt: formatIsoMoscow(row.updated_at),
    username: row.username,
    subjectName,
    sourceWallet: row.source_wallet,
    status: row.status,
    totalPlanned: row.total_planned,
    totalActual: row.total_actual,
    itemsSummary,
    filesCount,
    filesPaths: exportedPaths.join(', '),
  };
}

function buildPlanRow(
  row: {
    id: number;
    created_at: Date | string | null;
    due_date: Date | string | null;
    paid_at: Date | string | null;
    title: string;
    amount: string | number;
    braname: string | null;
    recipient_type: string | null;
    counterparty_id: number | null;
    recipient: string | null;
    pay_to: string | null;
    payment_purpose: string | null;
    recurrence: string;
    creator: string;
    proposal_hash: string | null;
  },
  counterpartyNames: Map<number, string>,
  ctx: DataExportExecutionContext,
) {
  const recipientDisplay = resolvePlanRecipient(row, counterpartyNames, ctx);
  return {
    id: row.id,
    createdAt: formatIsoMoscow(row.created_at),
    dueDate: formatIsoMoscow(row.due_date),
    paidAt: formatIsoMoscow(row.paid_at),
    title: row.title,
    amount: Number(row.amount),
    braname: row.braname ?? '',
    recipientType: row.recipient_type ?? '',
    recipient: recipientDisplay,
    paymentPurpose: row.payment_purpose ?? '',
    recurrence: row.recurrence,
    creator: formatCreator(row.creator, ctx.nameCache.get(row.creator)),
    proposalHash: row.proposal_hash ?? '',
  };
}

function resolvePlanRecipient(
  row: { counterparty_id: number | null; recipient: string | null; pay_to: string | null },
  counterpartyNames: Map<number, string>,
  ctx: DataExportExecutionContext,
): string {
  if (row.counterparty_id != null) {
    return counterpartyNames.get(row.counterparty_id) ?? `#${row.counterparty_id}`;
  }
  if (row.recipient) {
    return formatCreator(row.recipient, ctx.nameCache.get(row.recipient));
  }
  return row.pay_to ?? '';
}

function formatCreator(username: string, name: string): string {
  return name ? `${name} (${username})` : username;
}
