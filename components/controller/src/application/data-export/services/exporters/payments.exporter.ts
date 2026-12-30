// i18n-ignore-file: структура папок и заголовки колонок реестра платежей в оффлайн-архиве кооператива
import { Inject, Injectable, Optional } from '@nestjs/common';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { MinioFileStorageAdapter } from '~/infrastructure/file-storage/minio-file-storage.adapter';
import { GATEWAY_BUCKET } from '~/domain/gateway/constants/gateway-bucket';
import { t } from '~/i18n';
import { DataExportSection } from '../../enums/data-export.enums';
import { formatIsoMoscow, SectionTableBuilder } from '../utils/spreadsheet-writer.util';
import { sanitizeArchiveSegment } from '../utils/sig-file-builder.util';
import { isAlreadyCompressedExt, type DataExportExecutionContext, type DataExportSectionResult } from './exporter.types';

const BATCH_SIZE = 500;
const FOLDER = '03_Платежи';
const GATEWAY_BUCKET_PREFIX = GATEWAY_BUCKET.name.replace(/:/g, '-');

/**
 * Экспортёр раздела `03_Платежи/` (`PAYMENTS`).
 *
 * Выгружает реестр входящих и исходящих платежей и (при `includeAttachments = true`
 * и настроенном MinIO) потоково добавляет приложенные чеки из `payment_files` в `03_Платежи/Чеки/`.
 */
@Injectable()
export class PaymentsExporter {
  constructor(
    @Inject(KYSELY) private readonly db: Database,
    @Optional() @Inject(MinioFileStorageAdapter) private readonly fileStorage?: MinioFileStorageAdapter | null,
  ) {}

  async export(ctx: DataExportExecutionContext): Promise<DataExportSectionResult> {
    await ctx.reportSectionProgress(t('dataExport.progress.payments'), 0.05);

    const builder = new SectionTableBuilder({
      format: ctx.tableFormat,
      workDir: ctx.workDir,
      xlsxFileName: 'Реестр_платежей.xlsx',
    });

    const sheet = builder.createSheet({
      sheetTitle: 'Платежи',
      csvFileName: 'payments.csv',
      columns: [
        { key: 'id', header: 'ID платежа', width: 36 },
        { key: 'hash', header: 'Хэш платежа', width: 40 },
        { key: 'createdAt', header: 'Дата создания', width: 22 },
        { key: 'completedAt', header: 'Дата завершения', width: 22 },
        { key: 'failedAt', header: 'Дата отказа', width: 22 },
        { key: 'expiredAt', header: 'Срок оплаты', width: 22 },
        { key: 'direction', header: 'Направление', width: 16 },
        { key: 'type', header: 'Тип платежа', width: 20 },
        { key: 'status', header: 'Статус', width: 18 },
        { key: 'quantity', header: 'Сумма', width: 16, isNumeric: true },
        { key: 'symbol', header: 'Валюта', width: 10 },
        { key: 'username', header: 'Пайщик (username)', width: 18 },
        { key: 'subjectName', header: 'ФИО / наименование', width: 32 },
        { key: 'provider', header: 'Провайдер', width: 16 },
        { key: 'memo', header: 'Назначение (memo)', width: 42 },
        { key: 'message', header: 'Комментарий', width: 32 },
        { key: 'relatedExtension', header: 'Расширение', width: 16 },
        { key: 'relatedEntityId', header: 'Связанная сущность', width: 28 },
        { key: 'filesCount', header: 'Число чеков', width: 14, isNumeric: true },
        { key: 'filesPaths', header: 'Пути к чекам в архиве', width: 52 },
      ],
    });

    let offset = 0;
    let attachmentCount = 0;

    while (true) {
      let query = this.db
        .selectFrom('payments')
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

      await ctx.nameCache.preload(rows.map((r) => r.username));

      const hashes = rows.map((r) => r.hash.toLowerCase());
      const paymentFiles = await this.db
        .selectFrom('payment_files')
        .selectAll()
        .where('coopname', '=', ctx.coopname)
        .where('payment_hash', 'in', hashes)
        .orderBy('id', 'asc')
        .execute();

      const filesByHash = new Map<string, typeof paymentFiles>();
      for (const pf of paymentFiles) {
        const key = pf.payment_hash.toLowerCase();
        const list = filesByHash.get(key) ?? [];
        list.push(pf);
        filesByHash.set(key, list);
      }

      for (const row of rows) {
        const attached = filesByHash.get(row.hash.toLowerCase()) ?? [];
        const exportedPaths: string[] = [];

        if (ctx.includeAttachments && attached.length > 0 && this.fileStorage) {
          const d = new Date(row.created_at);
          const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
          for (const pf of attached) {
            const safeName = sanitizeArchiveSegment(pf.original_filename ?? `receipt_${pf.id}`, 64);
            const zipEntry = `${FOLDER}/Чеки/${ym}/${row.hash.slice(0, 8).toLowerCase()}_${pf.id}_${safeName}`;
            const physicalKey = `${GATEWAY_BUCKET_PREFIX}/${pf.storage_key}`;
            try {
              const obj = await this.fileStorage.fetchObjectForReadProxy(physicalKey);
              await ctx.appendStream(obj.stream, zipEntry, { store: isAlreadyCompressedExt(safeName) });
              exportedPaths.push(zipEntry);
              attachmentCount += 1;
            } catch (e) {
              ctx.addWarning({
                section: DataExportSection.PAYMENTS,
                code: 'ATTACHMENT_UNAVAILABLE',
                item: physicalKey,
                message: `Не удалось выгрузить чек платежа ${row.hash}: ${e instanceof Error ? e.message : e}`,
              });
            }
          }
        }

        const expiredAt =
          row.expired_at && new Date(row.expired_at).getTime() === -1 ? '' : formatIsoMoscow(row.expired_at);

        sheet.addRow({
          id: row.id,
          hash: row.hash,
          createdAt: formatIsoMoscow(row.created_at),
          completedAt: formatIsoMoscow(row.completed_at),
          failedAt: formatIsoMoscow(row.failed_at),
          expiredAt,
          direction: row.direction === 'incoming' ? 'Входящий' : 'Исходящий',
          type: row.type,
          status: row.status,
          quantity: Number(row.quantity),
          symbol: row.symbol,
          username: row.username,
          subjectName: ctx.nameCache.get(row.username),
          provider: row.provider ?? '',
          memo: row.memo ?? '',
          message: row.message ?? '',
          relatedExtension: row.related_extension ?? '',
          relatedEntityId: row.related_entity_id ?? '',
          filesCount: attached.length,
          filesPaths: exportedPaths.join(', '),
        });
      }

      offset += rows.length;
      if (rows.length < BATCH_SIZE) break;
    }

    await sheet.commit();
    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }

    return { rowCount: totalRows, pdfCount: 0, attachmentCount };
  }
}
