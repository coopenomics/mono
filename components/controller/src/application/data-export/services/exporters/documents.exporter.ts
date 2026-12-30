// i18n-ignore-file: структура папок и заголовки колонок реестра документов в оффлайн-архиве кооператива
import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'kysely';
import type { Cooperative } from 'cooptypes';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { documentTitle } from '~/domain/document/services/document-title';
import { t } from '~/i18n';
import { DataExportSection } from '../../enums/data-export.enums';
import { formatIsoMoscow, SectionTableBuilder } from '../utils/spreadsheet-writer.util';
import {
  buildCoopsigFile,
  coopsigFileNameFor,
  extractSignerSurnames,
  parseMetaObject,
  sanitizeArchiveSegment,
  type SignedDocumentLike,
} from '../utils/sig-file-builder.util';
import type { DataExportExecutionContext, DataExportSectionResult } from './exporter.types';

const BATCH_SIZE = 50;
const FOLDER = '02_Документы';

interface ExtractedDocEntry {
  doc: SignedDocumentLike;
  title: string;
  role: string;
  protocolId: number | null;
}

/**
 * Экспортёр раздела `02_Документы/` (`DOCUMENTS`).
 *
 * Выгружает:
 *   1. Табличный реестр всех подписанных документов (`Реестр_документов.xlsx` / `documents.csv`)
 *      с указанием точных путей к PDF и `.coopsig` в архиве и статуса целостности.
 *   2. При `includeDocumentFiles = true` — папку `Файлы/<ГГГГ>/<ГГГГ-ММ>/<пакет>/` со всеми
 *      бинарными PDF из `factory_documents` и рядом с каждым PDF — его канонический файл
 *      откреплённой электронной подписи `.coopsig` (`SigFile v2.0`) плюс единый
 *      `02_Документы/manifest.json` (`PackageManifest v1.0`) для Локального верификатора (`35E-1`).
 */
@Injectable()
export class DocumentsExporter {
  constructor(@Inject(KYSELY) private readonly db: Database) {}

  async export(ctx: DataExportExecutionContext): Promise<DataExportSectionResult> {
    const countRow = await this.buildBaseQuery(ctx)
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .executeTakeFirstOrThrow();
    const totalDocs = Number(countRow.count);

    await ctx.reportSectionProgress(
      t('dataExport.progress.documents', { done: 0, total: totalDocs }),
      0.02,
    );

    const builder = new SectionTableBuilder({
      format: ctx.tableFormat,
      workDir: ctx.workDir,
      xlsxFileName: 'Реестр_документов.xlsx',
    });

    const sheet = builder.createSheet({
      sheetTitle: 'Документы',
      csvFileName: 'documents.csv',
      columns: [
        { key: 'signedAt', header: 'Дата подписи', width: 22 },
        { key: 'documentCreatedAt', header: 'Дата создания', width: 22 },
        { key: 'registryId', header: 'Код шаблона (registry_id)', width: 16, isNumeric: true },
        { key: 'title', header: 'Наименование документа', width: 42 },
        { key: 'role', header: 'Роль в пакете', width: 16 },
        { key: 'status', header: 'Статус', width: 16 },
        { key: 'protocolId', header: 'Номер протокола', width: 16, isNumeric: true },
        { key: 'username', header: 'Пайщик (username)', width: 18 },
        { key: 'subjectName', header: 'ФИО / наименование', width: 32 },
        { key: 'signers', header: 'Подписанты', width: 38 },
        { key: 'hash', header: 'Хэш документа (hash)', width: 40 },
        { key: 'docHash', header: 'Хэш PDF (doc_hash)', width: 40 },
        { key: 'packageHash', header: 'Хэш пакета', width: 40 },
        { key: 'blockNum', header: 'Блок', width: 14, isNumeric: true },
        { key: 'pdfPath', header: 'Путь к PDF в архиве', width: 54 },
        { key: 'sigPath', header: 'Путь к подписи (.coopsig)', width: 54 },
        { key: 'fileStatus', header: 'Статус файла', width: 18 },
      ],
    });

    const manifestEntries: Cooperative.Document.PackageManifestEntry[] = [];
    const packageFolderByKey = new Map<string, string>();
    const packageCounter = new Map<string, number>();
    const exportedDocKeys = new Set<string>();

    let offset = 0;
    let processed = 0;
    let pdfCount = 0;

    while (true) {
      const rows = await this.buildBaseQuery(ctx)
        .select([
          'id',
          'package',
          'doc_hash',
          'hash',
          'username',
          'status',
          'registry_id',
          'full_title',
          'signers_text',
          'block_num',
          'document_created_at',
          'signed_at',
          'package_signed_at',
          'created_at',
          'role',
          'document_aggregate',
        ])
        .orderBy('package_signed_at', (o) => o.asc().nullsLast())
        .orderBy('package', 'asc')
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc')
        .offset(offset)
        .limit(BATCH_SIZE)
        .execute();

      if (rows.length === 0) break;

      await ctx.nameCache.preload(rows.map((r) => r.username));

      for (const row of rows) {
        const effectiveDate = row.signed_at ?? row.document_created_at ?? row.created_at;
        const aggregate = (row.document_aggregate ?? null) as Record<string, unknown> | null;
        const extracted = this.extractRowDocument(row, aggregate);
        const title = extracted.title || documentTitle(row.registry_id, row.full_title, '');
        const protocolId = extracted.protocolId;

        let pdfRelToDocs = '';
        let sigRelToDocs = '';
        let fileStatus = ctx.includeDocumentFiles ? 'SKIPPED' : 'TABLE_ONLY';

        if (ctx.includeDocumentFiles) {
          const dedupKey = `${row.package.toUpperCase()}:${row.doc_hash.toUpperCase()}:${row.hash.toUpperCase()}`;
          if (!exportedDocKeys.has(dedupKey)) {
            exportedDocKeys.add(dedupKey);
            const result = await this.exportPdfAndSig(ctx, {
              row: {
                package: row.package,
                doc_hash: row.doc_hash,
                hash: row.hash,
                username: row.username,
                effectiveDate: effectiveDate ? new Date(effectiveDate) : new Date(),
              },
              title,
              protocolId,
              doc: extracted.doc,
              packageFolderByKey,
              packageCounter,
            });
            pdfRelToDocs = result.pdfRelToDocs;
            sigRelToDocs = result.sigRelToDocs;
            fileStatus = result.fileStatus;
            if (result.written) {
              pdfCount += 1;
              manifestEntries.push({
                name: result.pdfFileName.replace(/\.pdf$/i, ''),
                document: pdfRelToDocs,
                signature: sigRelToDocs,
              });
            }
          } else {
            fileStatus = 'DUPLICATE_IN_PACKAGE';
          }
        }

        sheet.addRow({
          signedAt: formatIsoMoscow(row.signed_at),
          documentCreatedAt: formatIsoMoscow(row.document_created_at ?? row.created_at),
          registryId: row.registry_id,
          title,
          role: row.role,
          status: row.status,
          protocolId: protocolId ?? '',
          username: row.username,
          subjectName: ctx.nameCache.get(row.username),
          signers: row.signers_text,
          hash: row.hash,
          docHash: row.doc_hash,
          packageHash: row.package,
          blockNum: row.block_num != null ? Number(row.block_num) : '',
          pdfPath: pdfRelToDocs ? `${FOLDER}/${pdfRelToDocs}` : '',
          sigPath: sigRelToDocs ? `${FOLDER}/${sigRelToDocs}` : '',
          fileStatus,
        });

        processed += 1;
      }

      offset += rows.length;
      const fraction = totalDocs > 0 ? Math.min(0.95, processed / totalDocs) : 0.95;
      await ctx.reportSectionProgress(
        t('dataExport.progress.documents', { done: processed, total: totalDocs }),
        fraction,
      );

      if (rows.length < BATCH_SIZE) break;
    }

    await sheet.commit();
    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }

    if (ctx.includeDocumentFiles) {
      const manifest: Cooperative.Document.PackageManifest = {
        v: '1.0',
        generator: 'coopenomics-data-export',
        created_at: new Date().toISOString(),
        documents: manifestEntries,
      };
      await ctx.appendBuffer(JSON.stringify(manifest, null, 2), `${FOLDER}/manifest.json`);
    }

    return { rowCount: totalRows, pdfCount, attachmentCount: 0 };
  }

  private buildBaseQuery(ctx: DataExportExecutionContext) {
    let query = this.db.selectFrom('signed_documents').where('coopname', '=', ctx.coopname);
    if (ctx.dateFrom) {
      query = query.where(sql<boolean>`COALESCE(signed_at, document_created_at, created_at) >= ${ctx.dateFrom}`);
    }
    if (ctx.dateTo) {
      query = query.where(sql<boolean>`COALESCE(signed_at, document_created_at, created_at) <= ${ctx.dateTo}`);
    }
    return query;
  }

  /** Извлекает объект подписанного документа, соответствующий конкретной строке `signed_documents`. */
  private extractRowDocument(
    row: { hash: string; doc_hash: string; role: string; registry_id: number; full_title: string },
    aggregate: Record<string, unknown> | null,
  ): ExtractedDocEntry {
    const candidates: SignedDocumentLike[] = [];
    if (aggregate) {
      const stmt = (aggregate.statement as { documentAggregate?: { document?: SignedDocumentLike } } | null)
        ?.documentAggregate?.document;
      const dec = (aggregate.decision as { documentAggregate?: { document?: SignedDocumentLike } } | null)
        ?.documentAggregate?.document;
      if (stmt) candidates.push(stmt);
      if (dec) candidates.push(dec);
      const acts = Array.isArray(aggregate.acts) ? aggregate.acts : [];
      for (const act of acts) {
        const actDoc = (act as { documentAggregate?: { document?: SignedDocumentLike } } | null)?.documentAggregate
          ?.document;
        if (actDoc) candidates.push(actDoc);
      }
      const links = Array.isArray(aggregate.links) ? aggregate.links : [];
      for (const link of links) {
        const linkDoc = (link as { document?: SignedDocumentLike } | null)?.document;
        if (linkDoc) candidates.push(linkDoc);
      }
    }

    const rowHashUpper = row.hash.toUpperCase();
    const rowDocHashUpper = row.doc_hash.toUpperCase();
    const matched =
      candidates.find((c) => c.hash?.toUpperCase() === rowHashUpper) ??
      candidates.find((c) => c.doc_hash?.toUpperCase() === rowDocHashUpper) ??
      candidates[0] ?? {
        hash: row.hash,
        doc_hash: row.doc_hash,
        signatures: [],
      };

    const meta = parseMetaObject(matched.meta);
    const metaTitle = typeof meta.title === 'string' ? meta.title : undefined;
    const protocolRaw = Number(meta.decision_id);
    const protocolId = Number.isFinite(protocolRaw) && protocolRaw > 0 ? protocolRaw : null;

    return {
      doc: matched,
      title: documentTitle(row.registry_id, row.full_title, metaTitle),
      role: row.role,
      protocolId,
    };
  }

  private async exportPdfAndSig(
    ctx: DataExportExecutionContext,
    params: {
      row: { package: string; doc_hash: string; hash: string; username: string; effectiveDate: Date };
      title: string;
      protocolId: number | null;
      doc: SignedDocumentLike;
      packageFolderByKey: Map<string, string>;
      packageCounter: Map<string, number>;
    },
  ): Promise<{ pdfRelToDocs: string; sigRelToDocs: string; pdfFileName: string; fileStatus: string; written: boolean }> {
    const meta = parseMetaObject(params.doc.meta);
    const targetBlockNum = typeof meta.block_num === 'number' ? meta.block_num : undefined;
    const pdfBytes = await this.loadPdfBinary(params.row.doc_hash, targetBlockNum);

    if (!pdfBytes || pdfBytes.length === 0) {
      ctx.addWarning({
        section: DataExportSection.DOCUMENTS,
        code: 'PDF_MISSING',
        item: params.row.doc_hash,
        message: `Бинарный PDF не найден в factory_documents (doc_hash=${params.row.doc_hash}, документ «${params.title}»)`,
      });
      return { pdfRelToDocs: '', sigRelToDocs: '', pdfFileName: '', fileStatus: 'PDF_MISSING', written: false };
    }

    const actualSha256 = createHash('sha256').update(pdfBytes).digest('hex');
    const expectedDocHash = (params.doc.doc_hash || params.row.doc_hash || '').toLowerCase();
    const hashMismatch = Boolean(expectedDocHash && actualSha256 !== expectedDocHash);
    if (hashMismatch) {
      ctx.addWarning({
        section: DataExportSection.DOCUMENTS,
        code: 'HASH_MISMATCH',
        item: params.row.doc_hash,
        message: `SHA-256 PDF (${actualSha256}) не совпал с doc_hash (${expectedDocHash}) документа «${params.title}»`,
      });
    }

    const pkgKey = params.row.package.toUpperCase();
    let pkgFolder = params.packageFolderByKey.get(pkgKey);
    if (!pkgFolder) {
      const d = params.row.effectiveDate;
      const yyyy = String(d.getUTCFullYear());
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(d.getUTCDate()).padStart(2, '0');
      const safeTitle = sanitizeArchiveSegment(params.title, 44);
      const safeUser = sanitizeArchiveSegment(params.row.username, 16);
      const pkgShort = pkgKey.slice(0, 8).toLowerCase();
      pkgFolder = `Файлы/${yyyy}/${yyyy}-${mm}/${yyyy}-${mm}-${dd}_${safeTitle}_${safeUser}_${pkgShort}`;
      params.packageFolderByKey.set(pkgKey, pkgFolder);
    }

    const seq = (params.packageCounter.get(pkgKey) ?? 0) + 1;
    params.packageCounter.set(pkgKey, seq);

    const seqPrefix = String(seq).padStart(2, '0');
    const protoPart = params.protocolId ? `_протокол_${params.protocolId}` : '';
    const hashShort = (params.row.hash || params.row.doc_hash).slice(0, 10).toLowerCase();
    const surnames = extractSignerSurnames(params.doc);
    const stem = sanitizeArchiveSegment(
      `${seqPrefix}_${params.title}${protoPart}_${hashShort}${surnames ? `_${surnames}` : ''}`,
      88,
    );
    const pdfFileName = `${stem}.pdf`;
    const sigFileName = coopsigFileNameFor(pdfFileName);

    const pdfRelToDocs = `${pkgFolder}/${pdfFileName}`;
    const sigRelToDocs = `${pkgFolder}/${sigFileName}`;

    const sigObj = buildCoopsigFile(params.doc, pdfFileName);
    const sigJson = JSON.stringify(sigObj, null, 2);

    // PDF уже сжат — записываем в ZIP без повторного сжатия (store: true) для скорости и экономии CPU.
    await ctx.appendBuffer(pdfBytes, `${FOLDER}/${pdfRelToDocs}`, { store: true });
    await ctx.appendBuffer(sigJson, `${FOLDER}/${sigRelToDocs}`, { store: false });

    return {
      pdfRelToDocs,
      sigRelToDocs,
      pdfFileName,
      fileStatus: hashMismatch ? 'HASH_MISMATCH' : 'OK',
      written: true,
    };
  }

  /** Читает PDF из `factory_documents` по хэшу (с приоритетом точного `block_num` метаданных). */
  private async loadPdfBinary(docHash: string, blockNum?: number): Promise<Buffer | null> {
    if (!docHash) return null;
    const upper = docHash.toUpperCase();
    const lower = docHash.toLowerCase();

    if (blockNum !== undefined) {
      const exact = await this.db
        .selectFrom('factory_documents')
        .select(['binary'])
        .where('hash', 'in', [upper, lower])
        .where('block_num', '=', String(blockNum))
        .limit(1)
        .executeTakeFirst();
      if (exact?.binary) return Buffer.isBuffer(exact.binary) ? exact.binary : Buffer.from(exact.binary);
    }

    const latest = await this.db
      .selectFrom('factory_documents')
      .select(['binary'])
      .where('hash', 'in', [upper, lower])
      .orderBy(sql`COALESCE(block_num, 0)`, 'desc')
      .orderBy('id', 'desc')
      .limit(1)
      .executeTakeFirst();

    if (!latest?.binary) return null;
    return Buffer.isBuffer(latest.binary) ? latest.binary : Buffer.from(latest.binary);
  }
}
