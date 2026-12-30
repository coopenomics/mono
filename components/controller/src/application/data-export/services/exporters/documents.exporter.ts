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

const DOCUMENT_COLUMNS = [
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
];

interface ExtractedDocEntry {
  doc: SignedDocumentLike;
  title: string;
  role: string;
  protocolId: number | null;
}

interface ExportRunState {
  manifestEntries: Cooperative.Document.PackageManifestEntry[];
  packageFolderByKey: Map<string, string>;
  packageCounter: Map<string, number>;
  exportedDocKeys: Set<string>;
  pdfCount: number;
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
    await ctx.reportSectionProgress(t('dataExport.progress.documents', { done: 0, total: totalDocs }), 0.02);

    const builder = new SectionTableBuilder({
      format: ctx.tableFormat,
      workDir: ctx.workDir,
      xlsxFileName: 'Реестр_документов.xlsx',
    });
    const sheet = builder.createSheet({ sheetTitle: 'Документы', csvFileName: 'documents.csv', columns: DOCUMENT_COLUMNS });
    const runState: ExportRunState = {
      manifestEntries: [],
      packageFolderByKey: new Map(),
      packageCounter: new Map(),
      exportedDocKeys: new Set(),
      pdfCount: 0,
    };

    await this.streamAllBatches(ctx, sheet, runState, totalDocs);

    await sheet.commit();
    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }
    if (ctx.includeDocumentFiles) {
      await this.appendManifest(ctx, runState.manifestEntries);
    }
    return { rowCount: totalRows, pdfCount: runState.pdfCount, attachmentCount: 0 };
  }

  private async streamAllBatches(
    ctx: DataExportExecutionContext,
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
    runState: ExportRunState,
    totalDocs: number,
  ): Promise<void> {
    let offset = 0;
    let processed = 0;

    while (true) {
      const rows = await this.loadDocumentsBatch(ctx, offset);
      if (rows.length === 0) break;
      await ctx.nameCache.preload(rows.map((r) => r.username));

      for (const row of rows) {
        await this.processDocumentRow(ctx, row, sheet, runState);
        processed += 1;
      }

      offset += rows.length;
      const fraction = totalDocs > 0 ? Math.min(0.95, processed / totalDocs) : 0.95;
      await ctx.reportSectionProgress(t('dataExport.progress.documents', { done: processed, total: totalDocs }), fraction);
      if (rows.length < BATCH_SIZE) break;
    }
  }

  private loadDocumentsBatch(ctx: DataExportExecutionContext, offset: number) {
    return this.buildBaseQuery(ctx)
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
  }

  private async processDocumentRow(
    ctx: DataExportExecutionContext,
    row: Awaited<ReturnType<DocumentsExporter['loadDocumentsBatch']>>[number],
    sheet: ReturnType<SectionTableBuilder['createSheet']>,
    runState: ExportRunState,
  ): Promise<void> {
    const aggregate = (row.document_aggregate ?? null) as Record<string, unknown> | null;
    const extracted = this.extractRowDocument(row, aggregate);
    const title = extracted.title || documentTitle(row.registry_id, row.full_title, '');
    const fileInfo = await this.handleDocumentBinary(ctx, row, extracted, title, runState);

    sheet.addRow({
      signedAt: formatIsoMoscow(row.signed_at),
      documentCreatedAt: formatIsoMoscow(row.document_created_at ?? row.created_at),
      registryId: row.registry_id,
      title,
      role: row.role,
      status: row.status,
      protocolId: extracted.protocolId ?? '',
      username: row.username,
      subjectName: ctx.nameCache.get(row.username),
      signers: row.signers_text,
      hash: row.hash,
      docHash: row.doc_hash,
      packageHash: row.package,
      blockNum: row.block_num != null ? Number(row.block_num) : '',
      pdfPath: fileInfo.pdfRelToDocs ? `${FOLDER}/${fileInfo.pdfRelToDocs}` : '',
      sigPath: fileInfo.sigRelToDocs ? `${FOLDER}/${fileInfo.sigRelToDocs}` : '',
      fileStatus: fileInfo.fileStatus,
    });
  }

  private async handleDocumentBinary(
    ctx: DataExportExecutionContext,
    row: { package: string; doc_hash: string; hash: string; username: string; signed_at: Date | null; document_created_at: Date | null; created_at: Date },
    extracted: ExtractedDocEntry,
    title: string,
    runState: ExportRunState,
  ): Promise<{ pdfRelToDocs: string; sigRelToDocs: string; fileStatus: string }> {
    if (!ctx.includeDocumentFiles) {
      return { pdfRelToDocs: '', sigRelToDocs: '', fileStatus: 'TABLE_ONLY' };
    }
    const dedupKey = `${row.package.toUpperCase()}:${row.doc_hash.toUpperCase()}:${row.hash.toUpperCase()}`;
    if (runState.exportedDocKeys.has(dedupKey)) {
      return { pdfRelToDocs: '', sigRelToDocs: '', fileStatus: 'DUPLICATE_IN_PACKAGE' };
    }
    runState.exportedDocKeys.add(dedupKey);
    const effectiveDate = row.signed_at ?? row.document_created_at ?? row.created_at;
    const result = await this.exportPdfAndSig(ctx, {
      row: {
        package: row.package,
        doc_hash: row.doc_hash,
        hash: row.hash,
        username: row.username,
        effectiveDate: effectiveDate ? new Date(effectiveDate) : new Date(),
      },
      title,
      protocolId: extracted.protocolId,
      doc: extracted.doc,
      packageFolderByKey: runState.packageFolderByKey,
      packageCounter: runState.packageCounter,
    });
    if (result.written) {
      runState.pdfCount += 1;
      runState.manifestEntries.push({
        name: result.pdfFileName.replace(/\.pdf$/i, ''),
        document: result.pdfRelToDocs,
        signature: result.sigRelToDocs,
      });
    }
    return { pdfRelToDocs: result.pdfRelToDocs, sigRelToDocs: result.sigRelToDocs, fileStatus: result.fileStatus };
  }

  private async appendManifest(
    ctx: DataExportExecutionContext,
    documents: Cooperative.Document.PackageManifestEntry[],
  ): Promise<void> {
    const manifest: Cooperative.Document.PackageManifest = {
      v: '1.0',
      generator: 'coopenomics-data-export',
      created_at: new Date().toISOString(),
      documents,
    };
    await ctx.appendBuffer(JSON.stringify(manifest, null, 2), `${FOLDER}/manifest.json`);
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
    const candidates = collectAggregateCandidates(aggregate);
    const matched = matchCandidateDocument(candidates, row.hash, row.doc_hash);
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

    const hashMismatch = verifyPdfHash(ctx, pdfBytes, params.doc.doc_hash || params.row.doc_hash, params.title);
    const pkgKey = params.row.package.toUpperCase();
    const pkgFolder = resolvePackageFolder(params.packageFolderByKey, pkgKey, params.row.effectiveDate, params.title, params.row.username);
    const seq = (params.packageCounter.get(pkgKey) ?? 0) + 1;
    params.packageCounter.set(pkgKey, seq);

    const pdfFileName = buildPdfFileName(seq, params.title, params.protocolId, params.row.hash || params.row.doc_hash, params.doc);
    const sigFileName = coopsigFileNameFor(pdfFileName);
    const pdfRelToDocs = `${pkgFolder}/${pdfFileName}`;
    const sigRelToDocs = `${pkgFolder}/${sigFileName}`;

    // PDF уже сжат — записываем в ZIP без повторного сжатия (store: true) для скорости и экономии CPU.
    await ctx.appendBuffer(pdfBytes, `${FOLDER}/${pdfRelToDocs}`, { store: true });
    await ctx.appendBuffer(JSON.stringify(buildCoopsigFile(params.doc, pdfFileName), null, 2), `${FOLDER}/${sigRelToDocs}`, { store: false });

    return { pdfRelToDocs, sigRelToDocs, pdfFileName, fileStatus: hashMismatch ? 'HASH_MISMATCH' : 'OK', written: true };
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

function collectAggregateCandidates(aggregate: Record<string, unknown> | null): SignedDocumentLike[] {
  if (!aggregate) return [];
  const out: SignedDocumentLike[] = [];
  const pushAgg = (entry: unknown) => {
    const doc = (entry as { documentAggregate?: { document?: SignedDocumentLike } } | null)?.documentAggregate?.document;
    if (doc) out.push(doc);
  };
  pushAgg(aggregate.statement);
  pushAgg(aggregate.decision);
  if (Array.isArray(aggregate.acts)) aggregate.acts.forEach(pushAgg);
  if (Array.isArray(aggregate.links)) {
    for (const link of aggregate.links) {
      const doc = (link as { document?: SignedDocumentLike } | null)?.document;
      if (doc) out.push(doc);
    }
  }
  return out;
}

function matchCandidateDocument(candidates: SignedDocumentLike[], hash: string, docHash: string): SignedDocumentLike {
  const rowHashUpper = hash.toUpperCase();
  const rowDocHashUpper = docHash.toUpperCase();
  return (
    candidates.find((c) => c.hash?.toUpperCase() === rowHashUpper) ??
    candidates.find((c) => c.doc_hash?.toUpperCase() === rowDocHashUpper) ??
    candidates[0] ?? { hash, doc_hash: docHash, signatures: [] }
  );
}

function verifyPdfHash(ctx: DataExportExecutionContext, pdfBytes: Buffer, expected: string, title: string): boolean {
  const actualSha256 = createHash('sha256').update(pdfBytes).digest('hex');
  const expectedLower = (expected || '').toLowerCase();
  if (!expectedLower || actualSha256 === expectedLower) return false;
  ctx.addWarning({
    section: DataExportSection.DOCUMENTS,
    code: 'HASH_MISMATCH',
    item: expected,
    message: `SHA-256 PDF (${actualSha256}) не совпал с doc_hash (${expectedLower}) документа «${title}»`,
  });
  return true;
}

function resolvePackageFolder(
  map: Map<string, string>,
  pkgKey: string,
  d: Date,
  title: string,
  username: string,
): string {
  const existing = map.get(pkgKey);
  if (existing) return existing;
  const yyyy = String(d.getUTCFullYear());
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const folder = `Файлы/${yyyy}/${yyyy}-${mm}/${yyyy}-${mm}-${dd}_${sanitizeArchiveSegment(title, 44)}_${sanitizeArchiveSegment(username, 16)}_${pkgKey.slice(0, 8).toLowerCase()}`;
  map.set(pkgKey, folder);
  return folder;
}

function buildPdfFileName(seq: number, title: string, protocolId: number | null, hash: string, doc: SignedDocumentLike): string {
  const seqPrefix = String(seq).padStart(2, '0');
  const protoPart = protocolId ? `_протокол_${protocolId}` : '';
  const hashShort = hash.slice(0, 10).toLowerCase();
  const surnames = extractSignerSurnames(doc);
  const stem = sanitizeArchiveSegment(`${seqPrefix}_${title}${protoPart}_${hashShort}${surnames ? `_${surnames}` : ''}`, 88);
  return `${stem}.pdf`;
}
