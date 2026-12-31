// i18n-ignore-file: структура папок и заголовки колонок общих собраний в оффлайн-архиве кооператива
import { Inject, Injectable } from '@nestjs/common';
import { MeetContract } from 'cooptypes';
import { KYSELY, type Database } from '~/infrastructure/database/kysely/kysely.tokens';
import { t } from '~/i18n';
import { formatIsoMoscow, SectionTableBuilder } from '../utils/spreadsheet-writer.util';
import type { DataExportExecutionContext, DataExportSectionResult } from './exporter.types';

const BATCH_SIZE = 200;
const FOLDER = '04_Общие_собрания';

const MEETS_COLUMNS = [
  { key: 'hash', header: 'Хэш собрания', width: 40 },
  { key: 'openAt', header: 'Дата открытия', width: 22 },
  { key: 'closeAt', header: 'Дата закрытия', width: 22 },
  { key: 'chainStatus', header: 'Статус в цепи', width: 16 },
  { key: 'initiator', header: 'Инициатор', width: 28 },
  { key: 'presider', header: 'Председатель собрания', width: 28 },
  { key: 'secretary', header: 'Секретарь собрания', width: 28 },
  { key: 'quorumPassed', header: 'Кворум пройден', width: 16 },
  { key: 'quorumPercent', header: 'Процент кворума', width: 16, isNumeric: true },
  { key: 'signedBallots', header: 'Подписано бюллетеней', width: 20, isNumeric: true },
  { key: 'replacedBy', header: 'Повторный созыв (хэш)', width: 40 },
  { key: 'details', header: 'Детали', width: 42 },
  { key: 'decisionHash', header: 'Хэш протокола решения', width: 40 },
];

const AGENDA_COLUMNS = [
  { key: 'meetHash', header: 'Хэш собрания', width: 40 },
  { key: 'number', header: '№ вопроса', width: 12, isNumeric: true },
  { key: 'title', header: 'Заголовок вопроса', width: 40 },
  { key: 'context', header: 'Контекст', width: 42 },
  { key: 'decision', header: 'Проект решения', width: 42 },
  { key: 'votesFor', header: 'За', width: 12, isNumeric: true },
  { key: 'votesAgainst', header: 'Против', width: 12, isNumeric: true },
  { key: 'votesAbstained', header: 'Воздержались', width: 14, isNumeric: true },
  { key: 'accepted', header: 'Принято', width: 12 },
];

/**
 * Экспортёр раздела `04_Общие_собрания/` (`MEETS`).
 *
 * Формирует 2 таблицы:
 *   1. Собрания (инициатор, председатель, секретарь, даты, кворум, бюллетени, протокол);
 *   2. Вопросы повестки и итоги голосований.
 */
@Injectable()
export class MeetsExporter {
  constructor(@Inject(KYSELY) private readonly db: Database) {}

  async export(ctx: DataExportExecutionContext): Promise<DataExportSectionResult> {
    await ctx.reportSectionProgress(t('dataExport.progress.meets'), 0.05);

    const builder = new SectionTableBuilder({
      format: ctx.tableFormat,
      workDir: ctx.workDir,
      xlsxFileName: 'Реестр_общих_собраний.xlsx',
    });
    const meetsSheet = builder.createSheet({ sheetTitle: 'Собрания', csvFileName: 'meets.csv', columns: MEETS_COLUMNS });
    const agendaSheet = builder.createSheet({
      sheetTitle: 'Вопросы повестки и итоги',
      csvFileName: 'meet_agenda_results.csv',
      columns: AGENDA_COLUMNS,
    });

    const chainMeets = await this.loadChainMeets(ctx.coopname);
    let offset = 0;

    while (true) {
      const preRows = await this.loadPreBatch(ctx, offset);
      if (preRows.length === 0) break;
      await this.writeBatch(ctx, preRows, chainMeets, meetsSheet, agendaSheet);
      offset += preRows.length;
      if (preRows.length < BATCH_SIZE) break;
    }

    await meetsSheet.commit();
    await agendaSheet.commit();
    const { files, totalRows } = await builder.finalize();
    for (const file of files) {
      ctx.appendTempFile(file.tempAbsPath, `${FOLDER}/${file.fileName}`);
    }
    return { rowCount: totalRows, pdfCount: 0, attachmentCount: 0 };
  }

  private async loadPreBatch(ctx: DataExportExecutionContext, offset: number) {
    let query = this.db
      .selectFrom('meet_pre')
      .selectAll()
      .where('coopname', '=', ctx.coopname)
      .orderBy('open_at', 'asc')
      .offset(offset)
      .limit(BATCH_SIZE);
    if (ctx.dateFrom) query = query.where('open_at', '>=', ctx.dateFrom);
    if (ctx.dateTo) query = query.where('open_at', '<=', ctx.dateTo);
    return query.execute();
  }

  private async writeBatch(
    ctx: DataExportExecutionContext,
    preRows: Awaited<ReturnType<MeetsExporter['loadPreBatch']>>,
    chainMeets: Map<string, Record<string, unknown>>,
    meetsSheet: ReturnType<SectionTableBuilder['createSheet']>,
    agendaSheet: ReturnType<SectionTableBuilder['createSheet']>,
  ): Promise<void> {
    const hashes = preRows.map((r) => r.hash);
    const processedRows = await this.db.selectFrom('meet_processed').selectAll().where('hash', 'in', hashes).execute();
    const processedByHash = new Map(processedRows.map((r) => [r.hash.toUpperCase(), r]));
    await ctx.nameCache.preload(preRows.flatMap((r) => [r.initiator, r.presider, r.secretary]));

    for (const pre of preRows) {
      const key = pre.hash.toUpperCase();
      const proc = processedByHash.get(key);
      meetsSheet.addRow(buildMeetRow(pre, proc, chainMeets.get(key), ctx));
      writeAgendaRows(pre, proc, agendaSheet);
    }
  }

  private async loadChainMeets(coopname: string): Promise<Map<string, Record<string, unknown>>> {
    const rows = await this.db
      .selectFrom('blockchain_deltas')
      .distinctOn('primary_key')
      .select(['primary_key', 'value', 'present'])
      .where('code', '=', MeetContract.contractName.production)
      .where('table', '=', MeetContract.Tables.Meets.tableName)
      .where('scope', '=', coopname)
      .orderBy('primary_key', 'asc')
      .orderBy('block_num', 'desc')
      .orderBy('id', 'desc')
      .execute();

    const map = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      if (!row.present || !row.value || typeof row.value !== 'object') continue;
      const val = row.value as Record<string, unknown>;
      const hash = String(val.hash ?? row.primary_key).toUpperCase();
      if (hash) map.set(hash, val);
    }
    return map;
  }
}

function orEmpty(value: unknown): unknown {
  return value ?? '';
}

function buildMeetRow(
  pre: {
    hash: string;
    open_at: Date | string;
    close_at: Date | string;
    initiator: string;
    presider: string;
    secretary: string;
    replaced_by: string | null;
    details: string | null;
  },
  proc: { quorum_passed: boolean; quorum_percent: number; signed_ballots: number; decision: unknown } | undefined,
  chain: Record<string, unknown> | undefined,
  ctx: DataExportExecutionContext,
) {
  const decisionObj = (proc?.decision ?? null) as Record<string, unknown> | null;
  const fallbackStatus = proc ? 'processed' : 'pre';
  const decisionHash = String(orEmpty(decisionObj?.hash ?? decisionObj?.doc_hash));
  return {
    hash: pre.hash,
    openAt: formatIsoMoscow(pre.open_at),
    closeAt: formatIsoMoscow(pre.close_at),
    chainStatus: String(chain?.status ?? fallbackStatus),
    initiator: formatPerson(pre.initiator, ctx.nameCache.get(pre.initiator)),
    presider: formatPerson(pre.presider, ctx.nameCache.get(pre.presider)),
    secretary: formatPerson(pre.secretary, ctx.nameCache.get(pre.secretary)),
    quorumPassed: orEmpty(proc?.quorum_passed),
    quorumPercent: orEmpty(proc?.quorum_percent),
    signedBallots: orEmpty(proc?.signed_ballots),
    replacedBy: orEmpty(pre.replaced_by),
    details: orEmpty(pre.details),
    decisionHash,
  };
}

function writeAgendaRows(
  pre: { hash: string; agenda: unknown },
  proc: { results: unknown } | undefined,
  agendaSheet: ReturnType<SectionTableBuilder['createSheet']>,
): void {
  const agendaItems = Array.isArray(pre.agenda) ? (pre.agenda as Record<string, unknown>[]) : [];
  const resultsItems = Array.isArray(proc?.results) ? (proc.results as Record<string, unknown>[]) : [];
  agendaItems.forEach((item, idx) => {
    const res = resultsItems[idx] ?? {};
    agendaSheet.addRow({
      meetHash: pre.hash,
      number: Number(item.number ?? idx + 1),
      title: String(item.title ?? ''),
      context: String(item.context ?? ''),
      decision: String(item.decision ?? ''),
      votesFor: res.votes_for != null ? Number(res.votes_for) : '',
      votesAgainst: res.votes_against != null ? Number(res.votes_against) : '',
      votesAbstained: res.votes_abstained != null ? Number(res.votes_abstained) : '',
      accepted: typeof res.accepted === 'boolean' ? res.accepted : '',
    });
  });
}

function formatPerson(username: string, name: string): string {
  return name ? `${name} (${username})` : username;
}
