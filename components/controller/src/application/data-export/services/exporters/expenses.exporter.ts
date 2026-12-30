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

    const proposalsSheet = builder.createSheet({
      sheetTitle: 'Служебные записки',
      csvFileName: 'expense_proposals.csv',
      columns: [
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
      ],
    });

    const plansSheet = builder.createSheet({
      sheetTitle: 'План расходов',
      csvFileName: 'expense_plans.csv',
      columns: [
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
      ],
    });

    const counterpartiesSheet = builder.createSheet({
      sheetTitle: 'Контрагенты',
      csvFileName: 'expense_counterparties.csv',
      columns: [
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
      ],
    });

    let attachmentCount = 0;

    // 1. Служебные записки и приложенные файлы
    let offset = 0;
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

      const hashes = rows.map((r) => r.proposal_hash.toLowerCase());
      const expenseFiles = await this.db
        .selectFrom('expense_files')
        .selectAll()
        .where('coopname', '=', ctx.coopname)
        .where('proposal_hash', 'in', hashes)
        .orderBy('id', 'asc')
        .execute();

      const filesByProposal = new Map<string, typeof expenseFiles>();
      for (const ef of expenseFiles) {
        const key = ef.proposal_hash.toLowerCase();
        const list = filesByProposal.get(key) ?? [];
        list.push(ef);
        filesByProposal.set(key, list);
      }

      for (const row of rows) {
        const attached = filesByProposal.get(row.proposal_hash.toLowerCase()) ?? [];
        const exportedPaths: string[] = [];

        if (ctx.includeAttachments && attached.length > 0 && this.fileStorage) {
          for (const ef of attached) {
            const safeName = sanitizeArchiveSegment(ef.original_filename ?? `file_${ef.id}`, 64);
            const zipEntry = `${FOLDER}/Файлы/${row.proposal_hash.slice(0, 8).toLowerCase()}/${ef.kind}_${ef.id}_${safeName}`;
            const physicalKey = `${EXPENSES_BUCKET_PREFIX}/${ef.storage_key}`;
            try {
              const obj = await this.fileStorage.fetchObjectForReadProxy(physicalKey);
              await ctx.appendStream(obj.stream, zipEntry, { store: isAlreadyCompressedExt(safeName) });
              exportedPaths.push(zipEntry);
              attachmentCount += 1;
            } catch (e) {
              ctx.addWarning({
                section: DataExportSection.EXPENSES,
                code: 'ATTACHMENT_UNAVAILABLE',
                item: physicalKey,
                message: `Не удалось выгрузить файл расхода ${row.proposal_hash}: ${e instanceof Error ? e.message : e}`,
              });
            }
          }
        }

        const items = Array.isArray(row.items) ? (row.items as Record<string, unknown>[]) : [];
        const itemsSummary = items
          .map((it) => `${it.title ?? it.description ?? ''} (${it.planned_amount ?? it.amount ?? ''})`.trim())
          .filter(Boolean)
          .join('; ');

        proposalsSheet.addRow({
          id: row.id ?? '',
          proposalHash: row.proposal_hash,
          createdAt: formatIsoMoscow(row.created_at),
          updatedAt: formatIsoMoscow(row.updated_at),
          username: row.username,
          subjectName: ctx.nameCache.get(row.username),
          sourceWallet: row.source_wallet,
          status: row.status,
          totalPlanned: row.total_planned,
          totalActual: row.total_actual,
          itemsSummary,
          filesCount: attached.length,
          filesPaths: exportedPaths.join(', '),
        });
      }

      offset += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }

    // 2. Контрагенты (справочник целиком, используется и для расшифровки плана расходов)
    const counterpartyNames = new Map<number, string>();
    offset = 0;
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
        counterpartyNames.set(row.id, `${row.name} (ИНН ${row.tax_id})`);
        counterpartiesSheet.addRow({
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

    // 3. План расходов
    offset = 0;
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
        const recipientDisplay =
          row.counterparty_id != null
            ? counterpartyNames.get(row.counterparty_id) ?? `#${row.counterparty_id}`
            : row.recipient
              ? formatCreator(row.recipient, ctx.nameCache.get(row.recipient))
              : row.pay_to ?? '';

        plansSheet.addRow({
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
        });
      }
      offset += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }

    await proposalsSheet.commit();
    await plansSheet.commit();
    await counterpartiesSheet.commit();
    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }

    return { rowCount: totalRows, pdfCount: 0, attachmentCount };
  }
}

function formatCreator(username: string, name: string): string {
  return name ? `${name} (${username})` : username;
}
