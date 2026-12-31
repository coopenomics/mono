import { Inject, Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { IntercoopObligationDirection } from '@coopenomics/intercoop';
import { IntercoopContract } from 'cooptypes';
import config from '~/config/config';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { IntercoopReconciliationStatus } from '~/domain/intercoop/enums/intercoop.enums';
import {
  INTERCOOP_LINK_REPOSITORY,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import {
  INTERCOOP_LEDGER_ENTRY_REPOSITORY,
  INTERCOOP_RECONCILIATION_REPOSITORY,
  type IntercoopLedgerEntryItem,
  type IntercoopLedgerEntryRepository,
  type IntercoopReconciliationRepository,
} from '~/domain/intercoop/repositories/intercoop-storage.repositories';
import {
  assetStringToMoneyAmount,
  formatMinorUnitsToDecimal,
  parseAssetToMinorUnits,
  parseDecimalToMinorUnits,
} from '~/infrastructure/intercoop/math/intercoop-clearing-math.util';
import type { IAction } from '~/types/common';

const INTERCOOP_CONTRACT = IntercoopContract.contractName.production;
const ACTION_RECORDOBLG = `action::${INTERCOOP_CONTRACT}::${IntercoopContract.Actions.RecordOblg.actionName}`;
const ACTION_RECONCILE = `action::${INTERCOOP_CONTRACT}::${IntercoopContract.Actions.Reconcile.actionName}`;
const ACTION_SETTLE = `action::${INTERCOOP_CONTRACT}::${IntercoopContract.Actions.Settle.actionName}`;

const DEFAULT_PRECISION = 4;

/**
 * Индексатор он-чейн книги обязательств Федерации v4.0 из `parser2` (FR30, ARCH §Data Architecture).
 *
 * Подписывается на `action::intercoop::{recordoblg,reconcile,settle}`:
 * - идемпотентно сохраняет построчную детализацию обязательств в `intercoop_ledger_entries`
 *   по ключу `(edge_key, seq)` с привязкой к приложению `app` и первичному `doc_hash`;
 * - синхронизирует состояние закрытия периодов (`reconcile`) и банковских погашений (`settle`)
 *   в `intercoop_reconciliations`.
 */
@Injectable()
export class IntercoopLedgerActionIndexer {
  constructor(
    @Inject(INTERCOOP_LEDGER_ENTRY_REPOSITORY)
    private readonly ledgerEntryRepo: IntercoopLedgerEntryRepository,
    @Inject(INTERCOOP_RECONCILIATION_REPOSITORY)
    private readonly reconciliationRepo: IntercoopReconciliationRepository,
    @Inject(INTERCOOP_LINK_REPOSITORY)
    private readonly linkRepo: IntercoopLinkRepository,
    private readonly logger: WinstonLoggerService,
  ) {
    this.logger.setContext(IntercoopLedgerActionIndexer.name);
  }

  /** Индексация `intercoop::recordoblg` → `intercoop_ledger_entries` (идемпотентно по `(edge_key, seq)`). */
  @OnEvent(ACTION_RECORDOBLG)
  async handleRecordOblg(action: IAction): Promise<boolean> {
    const data = this.extractOwnActionData<IntercoopContract.Actions.RecordOblg.IRecordOblg>(action);
    if (!data) return false;

    const entry = this.buildLedgerEntryFromAction(action, data);
    if (!entry) return false;

    const inserted = await this.ledgerEntryRepo.insertIfNotExists(entry);
    if (inserted) {
      this.logger.debug(
        `Indexed intercoop::recordoblg edge=${entry.edge_key} seq=${entry.seq} app=${entry.app} amount=${data.amount}`,
      );
    }
    return inserted;
  }

  /** Индексация `intercoop::reconcile` → перевод периода в `RECONCILED` и привязка строк книги. */
  @OnEvent(ACTION_RECONCILE)
  async handleReconcile(action: IAction): Promise<boolean> {
    const data = this.extractOwnActionData<IntercoopContract.Actions.Reconcile.IReconcile>(action);
    if (!data) return false;

    const parsed = this.extractReconcileRefs(data);
    if (!parsed) return false;

    const existing = await this.findMatchingPeriod(parsed.edgeKey, parsed.actDocHash, parsed.actHash);
    if (existing) {
      await this.markExistingPeriodReconciled(existing, parsed.edgeKey, parsed.actDocHash);
      return true;
    }

    await this.createChainReconciledPeriod(parsed.edgeKey, parsed.actDocHash, parsed.expectedHash);
    return true;
  }

  /** Индексация `intercoop::settle` → отметка погашения нетто-сальдо (`SETTLED`). */
  @OnEvent(ACTION_SETTLE)
  async handleSettle(action: IAction): Promise<boolean> {
    const data = this.extractOwnActionData<IntercoopContract.Actions.Settle.ISettle>(action);
    if (!data) return false;

    const edgeKey = String(data.edge_key ?? '').trim().toLowerCase();
    const settlementHash = String(data.settlement_hash ?? '').trim().toLowerCase();
    if (!edgeKey || !settlementHash) return false;

    const reconciled = await this.reconciliationRepo.findByEdgeAndStatus(
      edgeKey,
      IntercoopReconciliationStatus.RECONCILED,
    );
    if (reconciled.length === 0) return false;

    // findByEdgeAndStatus возвращает периоды от новых к старым — гасим самый ранний (FIFO).
    const oldest = reconciled[reconciled.length - 1];
    await this.applySettleToPeriod(oldest, edgeKey, String(data.amount ?? ''), settlementHash);
    return true;
  }

  private buildLedgerEntryFromAction(
    action: IAction,
    data: IntercoopContract.Actions.RecordOblg.IRecordOblg,
  ): Omit<IntercoopLedgerEntryItem, 'created_at'> | null {
    const edgeKey = this.lowerTrim(data.edge_key);
    const seqRaw = this.lowerTrim(data.seq);
    if (!edgeKey || !/^\d+$/.test(seqRaw)) {
      this.logger.warn(
        `Skipping malformed intercoop::recordoblg action (block=${action.block_num}, trx=${action.transaction_id})`,
      );
      return null;
    }

    const rawAmount = String(data.amount ?? '').trim();
    const money = assetStringToMoneyAmount(rawAmount, '');
    if (!rawAmount || !money.unit) {
      this.logger.warn(
        `Skipping intercoop::recordoblg action with malformed amount (block=${action.block_num}, trx=${action.transaction_id})`,
      );
      return null;
    }
    const direction =
      Number(data.direction) === IntercoopContract.ObligationDirection.INBOUND
        ? IntercoopObligationDirection.INBOUND
        : IntercoopObligationDirection.OUTBOUND;

    return {
      edge_key: edgeKey,
      seq: seqRaw,
      direction,
      app: this.lowerTrim(data.app),
      amount: money.amount,
      unit: money.unit,
      op_ref: this.lowerTrim(data.op_ref),
      doc_hash: this.lowerTrim(data.doc_hash),
      ledger_chain_hash: this.lowerTrim(data.expected_chain_hash),
      reconcile_period_id: null,
      block_num: action.block_num != null ? Number(action.block_num) : null,
      trx_id: action.transaction_id ? String(action.transaction_id) : null,
    };
  }

  private lowerTrim(value: unknown): string {
    return String(value ?? '').trim().toLowerCase();
  }

  private extractReconcileRefs(data: IntercoopContract.Actions.Reconcile.IReconcile): {
    edgeKey: string;
    actHash: string;
    actDocHash: string;
    expectedHash: string;
  } | null {
    const edgeKey = String(data.edge_key ?? '').trim().toLowerCase();
    const actHash = String(data.reconcile_act_hash ?? '').trim().toLowerCase();
    if (!edgeKey || !actHash) return null;

    const rawDocHash = (data.reconcile_act as { doc_hash?: unknown } | undefined)?.doc_hash;
    const actDocHash = String(rawDocHash ?? actHash).trim().toLowerCase();
    const expectedHash = String(data.expected_ledger_hash ?? '').trim().toLowerCase();
    return { edgeKey, actHash, actDocHash, expectedHash };
  }

  private async findMatchingPeriod(edgeKey: string, actDocHash: string, actHash: string) {
    const byDoc = await this.reconciliationRepo.findByActHash(edgeKey, actDocHash);
    if (byDoc) return byDoc;
    if (actHash !== actDocHash) {
      const byChainHash = await this.reconciliationRepo.findByActHash(edgeKey, actHash);
      if (byChainHash) return byChainHash;
    }
    return this.findLatestPendingPeriod(edgeKey);
  }

  private async markExistingPeriodReconciled(
    existing: Awaited<ReturnType<IntercoopReconciliationRepository['findByEdgeAndPeriod']>> & object,
    edgeKey: string,
    actDocHash: string,
  ): Promise<void> {
    if (existing.status !== IntercoopReconciliationStatus.SETTLED) {
      const precision = await this.resolvePeriodPrecision(edgeKey, existing.net_amount);
      const netMinor = parseDecimalToMinorUnits(existing.net_amount, precision);
      const nextStatus =
        netMinor === 0n
          ? IntercoopReconciliationStatus.SETTLED
          : IntercoopReconciliationStatus.RECONCILED;
      await this.reconciliationRepo.updateStatus(existing.id, nextStatus, {
        reconcile_act_hash: existing.reconcile_act_hash ?? actDocHash,
        ...(nextStatus === IntercoopReconciliationStatus.SETTLED ? { settled_at: new Date() } : {}),
      });
    }
    await this.ledgerEntryRepo.assignPeriod(
      edgeKey,
      BigInt(existing.from_seq),
      BigInt(existing.to_seq),
      existing.period_id,
    );
  }

  private async resolvePeriodPrecision(edgeKey: string, rawDecimal: string): Promise<number> {
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    const limitParsed = parseAssetToMinorUnits(link?.open_balance_limit);
    const decimalMatch = /\.(\d+)$/.exec(rawDecimal.trim());
    const valuePrecision = decimalMatch ? decimalMatch[1].length : 0;
    const edgePrecision = limitParsed.unit ? limitParsed.precision : DEFAULT_PRECISION;
    return Math.max(edgePrecision, valuePrecision);
  }

  private async createChainReconciledPeriod(
    edgeKey: string,
    actDocHash: string,
    expectedHash: string,
  ): Promise<void> {
    const openEntries = await this.ledgerEntryRepo.findByEdge(edgeKey, null);
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    const limitParsed = parseAssetToMinorUnits(link?.open_balance_limit);
    const summary = this.summarizeEntries(
      openEntries,
      limitParsed.unit ? limitParsed.precision : DEFAULT_PRECISION,
      limitParsed.unit || 'RUB',
    );
    const periodId = `chain-${actDocHash.slice(0, 16)}`;
    const linkUnit = limitParsed.unit || summary.unit;
    const isZeroNet = summary.netMinor === 0n;
    const nextStatus = isZeroNet
      ? IntercoopReconciliationStatus.SETTLED
      : IntercoopReconciliationStatus.RECONCILED;

    await this.reconciliationRepo.upsertPeriod({
      edge_key: edgeKey,
      period_id: periodId,
      status: nextStatus,
      from_seq: summary.fromSeq.toString(),
      to_seq: summary.toSeq.toString(),
      expected_ledger_hash: expectedHash,
      reconcile_act_hash: actDocHash,
      outbound_total: summary.outboundTotal,
      inbound_total: summary.inboundTotal,
      net_amount: summary.netAmount,
      unit: linkUnit,
      settlement_reference: null,
      settled_at: isZeroNet ? new Date() : null,
    });

    if (openEntries.length > 0) {
      await this.ledgerEntryRepo.assignPeriod(edgeKey, summary.fromSeq, summary.toSeq, periodId);
    }
  }

  private async applySettleToPeriod(
    target: NonNullable<Awaited<ReturnType<IntercoopReconciliationRepository['findByEdgeAndPeriod']>>>,
    edgeKey: string,
    rawAmount: string,
    settlementHash: string,
  ): Promise<void> {
    const settledMoney = parseAssetToMinorUnits(rawAmount);
    const link = await this.linkRepo.findByEdgeKey(edgeKey);
    const limitParsed = parseAssetToMinorUnits(link?.open_balance_limit);
    const zeroBalances =
      link !== null &&
      parseAssetToMinorUnits(link.outbound_balance).minor === 0n &&
      parseAssetToMinorUnits(link.inbound_balance).minor === 0n;
    const precision = limitParsed.unit
      ? limitParsed.precision
      : settledMoney.unit
        ? settledMoney.precision
        : DEFAULT_PRECISION;
    const periodNetMinor = parseDecimalToMinorUnits(target.net_amount, precision);

    if (zeroBalances || settledMoney.minor >= periodNetMinor) {
      await this.reconciliationRepo.updateStatus(target.id, IntercoopReconciliationStatus.SETTLED, {
        settlement_reference: target.settlement_reference ?? settlementHash,
        settled_at: new Date(),
      });
      return;
    }

    if (!target.settlement_reference) {
      await this.reconciliationRepo.updateStatus(target.id, IntercoopReconciliationStatus.RECONCILED, {
        settlement_reference: settlementHash,
      });
    }
  }

  private extractOwnActionData<T extends { coopname?: string }>(action: IAction): T | null {
    const rawData = action?.data as T | undefined;
    if (!rawData || typeof rawData !== 'object') return null;
    if (String(rawData.coopname ?? '').trim().toLowerCase() !== config.coopname.toLowerCase()) {
      return null;
    }
    return rawData;
  }

  private async findLatestPendingPeriod(edgeKey: string) {
    const pending = await this.reconciliationRepo.findByEdgeAndStatus(
      edgeKey,
      IntercoopReconciliationStatus.PENDING_SIGN,
    );
    if (pending.length > 0) return pending[0];
    const open = await this.reconciliationRepo.findByEdgeAndStatus(
      edgeKey,
      IntercoopReconciliationStatus.OPEN,
    );
    return open[0] ?? null;
  }

  private summarizeEntries(
    entries: IntercoopLedgerEntryItem[],
    fallbackPrecision: number = DEFAULT_PRECISION,
    fallbackUnit = 'RUB',
  ): {
    fromSeq: bigint;
    toSeq: bigint;
    outboundTotal: string;
    inboundTotal: string;
    netAmount: string;
    netMinor: bigint;
    unit: string;
  } {
    if (entries.length === 0) return this.emptySummary(fallbackPrecision, fallbackUnit);

    const firstParsed = parseAssetToMinorUnits(`${entries[0].amount} ${entries[0].unit}`);
    const precision = firstParsed.unit ? firstParsed.precision : fallbackPrecision;
    const unit = this.pickNonEmpty(firstParsed.unit, entries[0].unit, fallbackUnit);
    const totals = this.totalsOfEntries(entries, precision);
    const netMinor =
      totals.outbound >= totals.inbound
        ? totals.outbound - totals.inbound
        : totals.inbound - totals.outbound;

    return {
      fromSeq: totals.fromSeq,
      toSeq: totals.toSeq,
      outboundTotal: formatMinorUnitsToDecimal(totals.outbound, precision),
      inboundTotal: formatMinorUnitsToDecimal(totals.inbound, precision),
      netAmount: formatMinorUnitsToDecimal(netMinor, precision),
      netMinor,
      unit,
    };
  }

  private emptySummary(
    precision: number,
    fallbackUnit: string,
  ): {
    fromSeq: bigint;
    toSeq: bigint;
    outboundTotal: string;
    inboundTotal: string;
    netAmount: string;
    netMinor: bigint;
    unit: string;
  } {
    const zero = formatMinorUnitsToDecimal(0n, precision);
    return {
      fromSeq: 0n,
      toSeq: 0n,
      outboundTotal: zero,
      inboundTotal: zero,
      netAmount: zero,
      netMinor: 0n,
      unit: this.pickNonEmpty(fallbackUnit),
    };
  }

  private totalsOfEntries(
    entries: IntercoopLedgerEntryItem[],
    precision: number,
  ): { outbound: bigint; inbound: bigint; fromSeq: bigint; toSeq: bigint } {
    let outbound = 0n;
    let inbound = 0n;
    let fromSeq = BigInt(entries[0].seq);
    let toSeq = fromSeq;
    for (const entry of entries) {
      const seq = BigInt(entry.seq);
      if (seq < fromSeq) fromSeq = seq;
      if (seq > toSeq) toSeq = seq;
      const minor = parseDecimalToMinorUnits(entry.amount, precision);
      if (entry.direction === IntercoopObligationDirection.OUTBOUND) {
        outbound += minor;
      } else {
        inbound += minor;
      }
    }
    return { outbound, inbound, fromSeq, toSeq };
  }

  private pickNonEmpty(...values: Array<string | undefined>): string {
    for (const value of values) {
      if (value && value.trim().length > 0) return value;
    }
    return 'RUB';
  }
}
