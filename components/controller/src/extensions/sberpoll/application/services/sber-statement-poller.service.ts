import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import cron, { type ScheduledTask } from 'node-cron';
import {
  DomainError,
  checkPaymentAmount,
  checkPaymentSymbol,
  platformSettings,
} from '@coopenomics/extension-kit';
import {
  LOGGER_PORT,
  MESSAGE_CHANNEL_PORT,
  PAYMENT_NOTICE_LOG_PORT,
  PAYMENT_POLLING_STATE_PORT,
  PAYMENT_PORT,
  PaymentDirection,
  PaymentStatus,
  type ILoggerPort,
  type IMessageChannelPort,
  type IPaymentNoticeLogPort,
  type IPaymentPollingStatePort,
  type IPaymentPort,
  type InnerPayment,
} from '@coopenomics/innercoop';
import {
  SberStatementDirection,
  SberpollResolveUnmatchedAction,
  SberpollUnmatchedReasonCode,
  SberpollUnmatchedStatus,
} from '../../domain/enums/sberpoll.enums';
import type { SberpollUnmatchedTransactionRecord } from '../../domain/entities/sberpoll.records';
import { SberpollRepository } from '../../infrastructure/database/sberpoll.repository';
import { SberAuthService } from '../../infrastructure/sber/sber-auth.service';
import {
  SberStatementClient,
  type SberStatementPageV2,
  type SberStatementTransactionV2,
} from '../../infrastructure/sber/sber-statement.client';
import { sanitizeSberSecretText } from '../../infrastructure/sber/sber-mtls-http.client';

export interface SberpollSyncSummary {
  skipped: boolean;
  mode: 'increment' | 'full_date';
  statementDate: string | null;
  pagesFetched: number;
  transactionsSeen: number;
  creditProcessed: number;
  matchedCount: number;
  unmatchedCount: number;
  duplicateCount: number;
  debitSkippedCount: number;
}

/** Извлечь короткий маркер платежа из назначения (поддерживает новый `Платёж №<id>` и legacy `№<цифры>`). */
export function extractPaymentMarker(paymentPurpose?: string | null): string | null {
  if (!paymentPurpose) return null;
  const text = paymentPurpose.trim();
  if (!text) return null;

  const canonicalMatch = text.match(/плат[её]ж\s*(?:№|#)\s*([A-Za-z0-9_-]{4,64})/i);
  if (canonicalMatch?.[1]) return canonicalMatch[1];

  const legacyMatch = text.match(/(?:№|#)\s*([A-Za-z0-9_-]{4,64})/);
  return legacyMatch?.[1] ?? null;
}

/** Сформировать короткий стабильный маркер для платежа при генерации QR `ST00012`. */
export function buildShortPaymentMarker(payment: Pick<InnerPayment, 'hash' | 'memo' | 'secret'>): string {
  const fromMemo = extractPaymentMarker(payment.memo);
  if (fromMemo) return fromMemo;
  return payment.hash.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12);
}

function createEmptySummary(mode: 'increment' | 'full_date', statementDate: string | null, skipped = false): SberpollSyncSummary {
  return {
    skipped,
    mode,
    statementDate,
    pagesFetched: 0,
    transactionsSeen: 0,
    creditProcessed: 0,
    matchedCount: 0,
    unmatchedCount: 0,
    duplicateCount: 0,
    debitSkippedCount: 0,
  };
}

function parseTransactionDate(tx: SberStatementTransactionV2): Date {
  const raw = tx.transactionDate || tx.documentDate;
  const parsed = raw ? new Date(raw) : new Date();
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

function getYesterdayDateIso(now = new Date()): string {
  return new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function getTodayDateIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

@Injectable()
export class SberStatementPollerService implements OnModuleDestroy {
  private incrementTask: ScheduledTask | null = null;
  private nightlyTask: ScheduledTask | null = null;
  private currentIntervalMinutes = 5;
  public tolerancePercent = 0;

  constructor(
    private readonly repository: SberpollRepository,
    private readonly authService: SberAuthService,
    private readonly statementClient: SberStatementClient,
    @Inject(PAYMENT_PORT) private readonly payments: IPaymentPort,
    @Inject(PAYMENT_NOTICE_LOG_PORT) private readonly noticeLog: IPaymentNoticeLogPort,
    @Inject(PAYMENT_POLLING_STATE_PORT) private readonly pollingState: IPaymentPollingStatePort,
    @Inject(MESSAGE_CHANNEL_PORT) private readonly messageChannel: IMessageChannelPort,
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort
  ) {
    this.logger.setContext(SberStatementPollerService.name);
  }

  private get coopname(): string {
    return platformSettings().coopname;
  }

  onModuleDestroy(): void {
    this.stopScheduler();
  }

  /** Запустить или перенастроить фоновый планировщик опроса выписки (5 мин + ночная сверка в 02:00). */
  startScheduler(intervalMinutes = 5): void {
    const safeMinutes = Math.max(1, Math.min(59, Math.round(intervalMinutes)));
    if (this.incrementTask && this.currentIntervalMinutes === safeMinutes) {
      return;
    }

    this.stopScheduler();
    this.currentIntervalMinutes = safeMinutes;

    const cronExpr = safeMinutes === 1 ? '* * * * *' : `*/${safeMinutes} * * * *`;
    this.incrementTask = cron.schedule(cronExpr, () => {
      void this.runScheduledIncrement();
    });
    this.nightlyTask = cron.schedule('0 2 * * *', () => {
      void this.runNightlyReconciliation();
    });

    this.logger.info(
      `Планировщик SberStatementPoller запущен: инкремент каждые ${safeMinutes} мин, ночная сверка в 02:00`
    );
  }

  /** Остановить cron-задачи. */
  stopScheduler(): void {
    this.incrementTask?.stop();
    this.incrementTask = null;
    this.nightlyTask?.stop();
    this.nightlyTask = null;
  }

  /** Плановый инкрементальный тик: не падает, если расширение ещё не настроено. */
  async runScheduledIncrement(): Promise<SberpollSyncSummary | null> {
    if (!(await this.isConfiguredForPolling())) return null;
    try {
      return await this.syncIncremental();
    } catch (err: unknown) {
      this.logger.error(`Ошибка планового инкрементального опроса Сбера: ${this.formatError(err)}`);
      return null;
    }
  }

  /** Ночная контрольная сверка полной выписки за вчерашний день. */
  async runNightlyReconciliation(): Promise<SberpollSyncSummary | null> {
    if (!(await this.isConfiguredForPolling())) return null;
    const yesterday = getYesterdayDateIso();
    try {
      return await this.syncByStatementDate(yesterday);
    } catch (err: unknown) {
      this.logger.error(`Ошибка ночной контрольной сверки Сбера за ${yesterday}: ${this.formatError(err)}`);
      return null;
    }
  }

  /** Ручной запуск синхронизации: при указании `statementDate` (YYYY-MM-DD) читает полную выписку за дату. */
  async triggerSync(statementDate?: string | null): Promise<SberpollSyncSummary> {
    if (statementDate && statementDate.trim()) {
      const cleanDate = statementDate.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        throw DomainError.badRequest('SBERPOLL_INVALID_STATEMENT_DATE');
      }
      return this.syncByStatementDate(cleanDate);
    }
    return this.syncIncremental();
  }

  /** Инкрементальная синхронизация `/fintech/api/v2/statement/increment` под single-flight lock. */
  async syncIncremental(): Promise<SberpollSyncSummary> {
    const session = await this.authService.getValidSession();
    const today = getTodayDateIso();
    return this.runLockedSync(session.accountNumber, 'increment', null, async (state, summary) => {
      const latestModify = await this.fetchAndProcessPages(
        session.accountNumber,
        today,
        summary,
        (page) =>
          this.statementClient.getIncrementStatement({
            accountNumber: session.accountNumber,
            page,
            lastModifyDate: state?.last_modify_date ?? null,
            statementDate: state?.last_modify_date ? null : today,
          })
      );
      await this.repository.saveSyncState({
        account_number: session.accountNumber,
        last_modify_date: latestModify ?? state?.last_modify_date ?? new Date().toISOString().slice(0, 23),
        last_full_reconcile_date: state?.last_full_reconcile_date ?? null,
        last_success_at: new Date(),
        last_error_code: null,
        last_error_at: null,
        consecutive_failures: 0,
      });
    });
  }

  /** Полная сверка выписки за конкретную дату `/fintech/api/v2/statement/transactions`. */
  async syncByStatementDate(statementDate: string): Promise<SberpollSyncSummary> {
    const session = await this.authService.getValidSession();
    return this.runLockedSync(session.accountNumber, 'full_date', statementDate, async (state, summary) => {
      await this.fetchAndProcessPages(session.accountNumber, statementDate, summary, (page) =>
        this.statementClient.getTransactionsStatement({
          accountNumber: session.accountNumber,
          statementDate,
          page,
        })
      );
      await this.repository.saveSyncState({
        account_number: session.accountNumber,
        last_modify_date: state?.last_modify_date ?? null,
        last_full_reconcile_date: statementDate,
        last_success_at: new Date(),
        last_error_code: null,
        last_error_at: null,
        consecutive_failures: 0,
      });
    });
  }

  /** Обработать одну транзакцию выписки с проверкой CREDIT, идемпотентности, валюты и суммы. */
  async processTransaction(
    accountNumber: string,
    tx: SberStatementTransactionV2,
    summary: SberpollSyncSummary
  ): Promise<void> {
    summary.transactionsSeen += 1;

    if (tx.direction !== SberStatementDirection.CREDIT) {
      summary.debitSkippedCount += 1;
      return;
    }

    summary.creditProcessed += 1;

    const existingNotice = await this.noticeLog.find({
      provider: 'sberpoll',
      data: { operationId: tx.id },
    });
    if (existingNotice) {
      summary.duplicateCount += 1;
      return;
    }

    await this.matchAndSettleCreditTransaction(accountNumber, tx, summary);
  }

  /** Ручной разбор спорного поступления кассиром или председателем. */
  async resolveUnmatchedTransaction(params: {
    id: string;
    action: SberpollResolveUnmatchedAction;
    paymentHash?: string | null;
    resolvedBy: string;
  }): Promise<SberpollUnmatchedTransactionRecord> {
    const record = await this.repository.findUnmatchedById(params.id);
    if (!record) {
      throw DomainError.notFound('SBERPOLL_UNMATCHED_NOT_FOUND', { id: params.id });
    }
    if (record.status !== SberpollUnmatchedStatus.OPEN) {
      throw DomainError.badRequest('SBERPOLL_UNMATCHED_ALREADY_RESOLVED', { id: params.id });
    }

    if (params.action === SberpollResolveUnmatchedAction.IGNORE) {
      const updated = await this.repository.updateUnmatched(record.id, {
        status: SberpollUnmatchedStatus.IGNORED,
        resolved_by: params.resolvedBy,
        resolved_at: new Date(),
      });
      return updated!;
    }

    return this.linkUnmatchedToPayment(record, params.paymentHash ?? '', params.resolvedBy);
  }

  private async isConfiguredForPolling(): Promise<boolean> {
    const creds = await this.repository.findCredentials(this.coopname);
    return Boolean(creds?.sber_account_number && creds.sber_p12_enc && creds.sber_access_token_enc);
  }

  private async runLockedSync(
    accountNumber: string,
    mode: 'increment' | 'full_date',
    statementDate: string | null,
    runner: (
      state: Awaited<ReturnType<SberpollRepository['findSyncState']>>,
      summary: SberpollSyncSummary
    ) => Promise<void>
  ): Promise<SberpollSyncSummary> {
    const locked = await this.repository.tryWithPollLock(accountNumber, async () => {
      const state = await this.repository.findSyncState(accountNumber);
      const summary = createEmptySummary(mode, statementDate, false);
      try {
        await runner(state, summary);
        return summary;
      } catch (err: unknown) {
        await this.recordSyncError(accountNumber, state?.consecutive_failures ?? 0, err);
        throw err;
      }
    });

    if (!locked.acquired) {
      this.logger.info(`Пропуск цикла опроса Сбера для счёта ***${accountNumber.slice(-4)}: блокировка занята`);
      return createEmptySummary(mode, statementDate, true);
    }
    return locked.result;
  }

  private async fetchAndProcessPages(
    accountNumber: string,
    pollingDate: string,
    summary: SberpollSyncSummary,
    fetchPage: (page: number) => Promise<SberStatementPageV2>
  ): Promise<string | null> {
    let page = 1;
    let latestModifyDate: string | null = null;

    for (;;) {
      const data = await fetchPage(page);
      summary.pagesFetched += 1;
      if (data.lastModifyDate) latestModifyDate = data.lastModifyDate;

      for (const tx of data.transactions ?? []) {
        await this.processTransaction(accountNumber, tx, summary);
      }

      await this.pollingState.save({
        accountNumber,
        statementDate: pollingDate,
        lastProcessedPage: page,
      });

      const hasNextLink = Boolean(data._links?.some((link) => link.rel === 'next'));
      if (!hasNextLink) break;
      page += 1;
    }

    return latestModifyDate;
  }

  private async matchAndSettleCreditTransaction(
    accountNumber: string,
    tx: SberStatementTransactionV2,
    summary: SberpollSyncSummary
  ): Promise<void> {
    const amount = Number.parseFloat(tx.amountRub?.amount ?? '0');
    const currency = (tx.amountRub?.currencyName ?? 'RUB').toUpperCase();
    const marker = extractPaymentMarker(tx.paymentPurpose ?? '');

    if (!marker) {
      await this.recordUnmatched(accountNumber, tx, amount, currency, null, SberpollUnmatchedReasonCode.NO_MARKER, null);
      summary.unmatchedCount += 1;
      return;
    }

    const payment = await this.findPendingIncomingPaymentByMarker(marker);
    if (!payment?.id) {
      await this.recordUnmatched(
        accountNumber,
        tx,
        amount,
        currency,
        marker,
        SberpollUnmatchedReasonCode.PAYMENT_NOT_FOUND,
        null
      );
      summary.unmatchedCount += 1;
      return;
    }

    const mismatchReason = this.validateCurrencyAndAmount(currency, amount, payment);
    if (mismatchReason) {
      await this.recordUnmatched(accountNumber, tx, amount, currency, marker, mismatchReason, payment.id);
      summary.unmatchedCount += 1;
      return;
    }

    await this.confirmPaymentPaid(payment.id, tx);
    summary.matchedCount += 1;
  }

  private validateCurrencyAndAmount(
    currency: string,
    amount: number,
    payment: InnerPayment
  ): SberpollUnmatchedReasonCode | null {
    if (checkPaymentSymbol(currency, payment.symbol).status === 'error') {
      return SberpollUnmatchedReasonCode.CURRENCY_MISMATCH;
    }
    if (checkPaymentAmount(amount, payment.quantity, this.tolerancePercent).status === 'error') {
      return SberpollUnmatchedReasonCode.AMOUNT_MISMATCH;
    }
    return null;
  }

  private async linkUnmatchedToPayment(
    record: SberpollUnmatchedTransactionRecord,
    rawHash: string,
    resolvedBy: string
  ): Promise<SberpollUnmatchedTransactionRecord> {
    const hash = rawHash.trim();
    if (!hash) {
      throw DomainError.badRequest('SBERPOLL_PAYMENT_HASH_REQUIRED');
    }

    const payment = await this.payments.findByHash(hash);
    if (!payment?.id) {
      throw DomainError.notFound('SBERPOLL_PAYMENT_NOT_FOUND', { hash });
    }
    if (payment.direction !== PaymentDirection.INCOMING || payment.status !== PaymentStatus.PENDING) {
      throw DomainError.badRequest('SBERPOLL_PAYMENT_NOT_PENDING', { hash });
    }

    const existingNotice = await this.noticeLog.find({
      provider: 'sberpoll',
      data: { operationId: record.operation_id },
    });
    if (!existingNotice) {
      await this.noticeLog.record({
        provider: 'sberpoll',
        data: {
          operationId: record.operation_id,
          amount: record.amount,
          currency: record.currency,
          payerInn: record.payer_inn,
          manualResolvedBy: resolvedBy,
          paymentId: payment.id,
        },
      });
    }

    await this.payments.update(payment.id, { status: PaymentStatus.PAID });
    await this.messageChannel.publish(`${this.coopname}:orderStatusUpdate`, {
      id: payment.id,
      status: PaymentStatus.PAID,
    });

    const updated = await this.repository.updateUnmatched(record.id, {
      status: SberpollUnmatchedStatus.RESOLVED,
      candidate_payment_id: payment.id,
      resolved_by: resolvedBy,
      resolved_at: new Date(),
    });
    this.logger.info(
      `Несопоставленное поступление ${record.operation_id} привязано к платежу ${payment.id} пользователем ${resolvedBy}`
    );
    return updated!;
  }

  private async findPendingIncomingPaymentByMarker(marker: string): Promise<InnerPayment | null> {
    const bySecret = await this.payments.list(
      { direction: PaymentDirection.INCOMING, status: PaymentStatus.PENDING, secret: marker },
      { limit: 1, page: 1, sortOrder: 'DESC' }
    );
    if (bySecret.items[0]) return bySecret.items[0];

    if (marker.length >= 32) {
      const byHash = await this.payments.findByHash(marker);
      if (byHash && byHash.direction === PaymentDirection.INCOMING && byHash.status === PaymentStatus.PENDING) {
        return byHash;
      }
    }

    return this.searchPendingPaymentsByMarker(marker);
  }

  private async searchPendingPaymentsByMarker(marker: string): Promise<InnerPayment | null> {
    const normalized = marker.toUpperCase();
    for (let page = 1; page <= 5; page += 1) {
      const pendingPage = await this.payments.list(
        { direction: PaymentDirection.INCOMING, status: PaymentStatus.PENDING },
        { limit: 50, page, sortOrder: 'DESC' }
      );
      const found = pendingPage.items.find((p) => {
        const memoMarker = extractPaymentMarker(p.memo);
        return (
          (memoMarker && memoMarker.toUpperCase() === normalized) ||
          Boolean(p.hash && p.hash.toUpperCase().startsWith(normalized))
        );
      });
      if (found) return found;
      if (page >= pendingPage.totalPages) break;
    }
    return null;
  }

  private async confirmPaymentPaid(paymentId: string, tx: SberStatementTransactionV2): Promise<void> {
    await this.noticeLog.record({
      provider: 'sberpoll',
      data: {
        operationId: tx.id,
        transactionDate: tx.transactionDate,
        amount: tx.amountRub?.amount,
        currency: tx.amountRub?.currencyName,
        payerInn: tx.rurTransfer?.payerInn ?? null,
        paymentId,
      },
    });
    await this.payments.update(paymentId, { status: PaymentStatus.PAID });
    await this.messageChannel.publish(`${this.coopname}:orderStatusUpdate`, {
      id: paymentId,
      status: PaymentStatus.PAID,
    });
    this.logger.info(`Платёж ${paymentId} подтверждён по банковской операции ${tx.id}`);
  }

  private async recordUnmatched(
    accountNumber: string,
    tx: SberStatementTransactionV2,
    amount: number,
    currency: string,
    extractedMarker: string | null,
    reasonCode: SberpollUnmatchedReasonCode,
    candidatePaymentId: string | null
  ): Promise<void> {
    const inserted = await this.repository.insertUnmatchedIfAbsent({
      operation_id: tx.id,
      account_number: accountNumber,
      transaction_date: parseTransactionDate(tx),
      amount: Number.isFinite(amount) ? amount : 0,
      currency,
      payer_inn: tx.rurTransfer?.payerInn ?? null,
      payer_name: tx.rurTransfer?.payerName ?? null,
      payment_purpose: (tx.paymentPurpose ?? '').slice(0, 1000),
      extracted_marker: extractedMarker,
      reason_code: reasonCode,
      candidate_payment_id: candidatePaymentId,
    });
    if (inserted) {
      this.logger.warn(
        `Входящая операция ${tx.id} (${amount} ${currency}) записана в несопоставленные: ${reasonCode}`
      );
    }
  }

  private async recordSyncError(accountNumber: string, prevFailures: number, err: unknown): Promise<void> {
    const code = err instanceof DomainError ? err.code : this.formatError(err).slice(0, 120);
    const existing = await this.repository.findSyncState(accountNumber);
    await this.repository.saveSyncState({
      account_number: accountNumber,
      last_modify_date: existing?.last_modify_date ?? null,
      last_full_reconcile_date: existing?.last_full_reconcile_date ?? null,
      last_success_at: existing?.last_success_at ?? null,
      last_error_code: code,
      last_error_at: new Date(),
      consecutive_failures: prevFailures + 1,
    });
  }

  private formatError(err: unknown): string {
    return sanitizeSberSecretText(err instanceof Error ? err.message : String(err));
  }
}
