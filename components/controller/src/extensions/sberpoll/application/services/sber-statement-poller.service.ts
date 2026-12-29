import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import cron, { type ScheduledTask } from 'node-cron';
import {
  DomainError,
  EXTENSION_APP_TERMINATE_EVENT,
  EXTENSION_REPOSITORY,
  checkPaymentAmount,
  checkPaymentSymbol,
  platformSettings,
  type ExtensionAppTerminatePayload,
  type ExtensionDomainRepository,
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
import {
  isSberpollCredentialsConfigured,
  type SberpollUnmatchedTransactionRecord,
} from '../../domain/entities/sberpoll.records';
import {
  SBER_BANK_TIMEZONE,
  getTodayBankDateIso,
  getYesterdayBankDateIso,
  isValidIsoCalendarDate,
} from '../../domain/utils/sber-date.utils';
import { SberpollRepository } from '../../infrastructure/database/sberpoll.repository';
import { SberAuthService } from '../../infrastructure/sber/sber-auth.service';
import {
  SberStatementClient,
  extractSberOperationId,
  normalizeSberCurrency,
  type SberStatementPageV2,
  type SberStatementTransactionV2,
} from '../../infrastructure/sber/sber-statement.client';
import { SberMtlsHttpClient, sanitizeSberSecretText } from '../../infrastructure/sber/sber-mtls-http.client';

/** Верхний предел числа страниц выписки за один цикл (защита от зацикливания `_links[rel=next]`). */
const MAX_STATEMENT_PAGES = 100;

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
  const raw = (tx.operationDate || tx.transactionDate || tx.documentDate || '').trim();
  if (!raw) return new Date();
  // Реальный Sber API v2 возвращает `operationDate` без смещения (`2026-12-21T23:15:14`, время MSK +03:00).
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw) ? `${raw}+03:00` : raw;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/** Строгий разбор суммы из выписки: пустая/нечисловая/неположительная строка даёт NaN. */
function parsePositiveAmount(raw: unknown): number {
  if (raw === null || raw === undefined) return Number.NaN;
  const text = String(raw).trim();
  if (!text) return Number.NaN;
  const num = Number(text);
  return Number.isFinite(num) && num > 0 ? num : Number.NaN;
}

/**
 * Единый формат поиска/записи уведомления в `PAYMENT_NOTICE_LOG_PORT`:
 * `IpnKyselyRepository.findOne` фильтрует по `data -> 'object' ->> 'id'`,
 * поэтому `operationId` дублируется в `object.id`.
 */
function buildNoticeLookup(operationId: string) {
  return {
    provider: 'sberpoll',
    data: {
      object: { id: operationId },
      operationId,
    },
  };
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
    @Inject(LOGGER_PORT) private readonly logger: ILoggerPort,
    @Optional() @Inject(EXTENSION_REPOSITORY) private readonly extensionRepository?: ExtensionDomainRepository,
    @Optional() private readonly httpClient?: SberMtlsHttpClient
  ) {
    this.logger.setContext(SberStatementPollerService.name);
  }

  private get coopname(): string {
    return platformSettings().coopname;
  }

  onModuleDestroy(): void {
    this.stopScheduler();
  }

  @OnEvent(EXTENSION_APP_TERMINATE_EVENT)
  handleExtensionTerminate(payload: ExtensionAppTerminatePayload): void {
    if (payload?.appName !== 'sberpoll') return;
    this.stopScheduler();
    this.httpClient?.destroyCachedAgent();
    this.logger.info('Планировщик SberStatementPoller и кэш mTLS остановлены при выключении расширения');
  }

  /** Запустить или перенастроить фоновый планировщик опроса выписки (5 мин + ночная сверка в 02:00 MSK). */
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
    this.nightlyTask = cron.schedule(
      '0 2 * * *',
      () => {
        void this.runNightlyReconciliation();
      },
      { timezone: SBER_BANK_TIMEZONE }
    );

    this.logger.info(
      `Планировщик SberStatementPoller запущен: инкремент каждые ${safeMinutes} мин, ночная сверка в 02:00 (${SBER_BANK_TIMEZONE})`
    );
  }

  /** Остановить cron-задачи. */
  stopScheduler(): void {
    this.incrementTask?.stop();
    this.incrementTask = null;
    this.nightlyTask?.stop();
    this.nightlyTask = null;
  }

  /** Плановый инкрементальный тик: не падает, если расширение ещё не настроено или выключено. */
  async runScheduledIncrement(): Promise<SberpollSyncSummary | null> {
    if (!(await this.isConfiguredForPolling())) return null;
    try {
      return await this.syncIncremental();
    } catch (err: unknown) {
      this.logger.error(`Ошибка планового инкрементального опроса Сбера: ${this.formatError(err)}`);
      return null;
    }
  }

  /** Ночная контрольная сверка полной выписки за вчерашний день (по часовому поясу банка). */
  async runNightlyReconciliation(): Promise<SberpollSyncSummary | null> {
    if (!(await this.isConfiguredForPolling())) return null;
    const yesterday = getYesterdayBankDateIso();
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
      if (!isValidIsoCalendarDate(cleanDate)) {
        throw DomainError.badRequest('SBERPOLL_INVALID_STATEMENT_DATE');
      }
      return this.syncByStatementDate(cleanDate);
    }
    return this.syncIncremental();
  }

  /** Инкрементальная синхронизация `/fintech/api/v2/statement/increment` под single-flight lock. */
  async syncIncremental(): Promise<SberpollSyncSummary> {
    const accountNumber = await this.resolveSyncAccountNumber();
    const today = getTodayBankDateIso();
    return this.runLockedSync(accountNumber, 'increment', null, async (state, summary) => {
      const session = await this.authService.getValidSession();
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
        last_modify_date: latestModify ?? state?.last_modify_date ?? null,
        last_full_reconcile_date: state?.last_full_reconcile_date ?? null,
        last_success_at: new Date(),
        last_error_code: null,
        last_error_at: null,
        consecutive_failures: 0,
        last_sync_mode: 'increment',
        last_sync_statement_date: today,
        last_sync_pages_fetched: summary.pagesFetched,
        last_sync_transactions_seen: summary.transactionsSeen,
        last_sync_credit_processed: summary.creditProcessed,
        last_sync_debit_skipped: summary.debitSkippedCount,
        last_sync_matched_count: summary.matchedCount,
        last_sync_unmatched_count: summary.unmatchedCount,
        last_sync_duplicate_count: summary.duplicateCount,
      });
    });
  }

  /** Полная сверка выписки за конкретную дату `/fintech/api/v2/statement/transactions`. */
  async syncByStatementDate(statementDate: string): Promise<SberpollSyncSummary> {
    const accountNumber = await this.resolveSyncAccountNumber();
    return this.runLockedSync(accountNumber, 'full_date', statementDate, async (state, summary) => {
      const session = await this.authService.getValidSession();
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
        last_sync_mode: 'full_date',
        last_sync_statement_date: statementDate,
        last_sync_pages_fetched: summary.pagesFetched,
        last_sync_transactions_seen: summary.transactionsSeen,
        last_sync_credit_processed: summary.creditProcessed,
        last_sync_debit_skipped: summary.debitSkippedCount,
        last_sync_matched_count: summary.matchedCount,
        last_sync_unmatched_count: summary.unmatchedCount,
        last_sync_duplicate_count: summary.duplicateCount,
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

    const operationId = extractSberOperationId(tx);
    if (!operationId) {
      this.logger.warn('Пропущена входящая операция выписки Сбера без идентификатора operationId/id/uuid');
      return;
    }

    summary.creditProcessed += 1;

    const existingNotice = await this.noticeLog.find(buildNoticeLookup(operationId));
    if (existingNotice) {
      summary.duplicateCount += 1;
      return;
    }

    if (typeof this.repository.findUnmatchedByOperationId === 'function') {
      const existingUnmatched = await this.repository.findUnmatchedByOperationId(operationId);
      if (existingUnmatched && existingUnmatched.status !== SberpollUnmatchedStatus.OPEN) {
        summary.duplicateCount += 1;
        return;
      }
    }

    await this.matchAndSettleCreditTransaction(accountNumber, operationId, tx, summary);
  }

  /** Ручной разбор спорного поступления кассиром или председателем (с защитой от гонок). */
  async resolveUnmatchedTransaction(params: {
    id: string;
    action: SberpollResolveUnmatchedAction;
    paymentHash?: string | null;
    resolvedBy: string;
  }): Promise<SberpollUnmatchedTransactionRecord> {
    const run = async (): Promise<SberpollUnmatchedTransactionRecord> => {
      const record = await this.repository.findUnmatchedById(params.id);
      if (!record) {
        throw DomainError.notFound('SBERPOLL_UNMATCHED_NOT_FOUND', { id: params.id });
      }
      if (record.status !== SberpollUnmatchedStatus.OPEN) {
        throw DomainError.badRequest('SBERPOLL_UNMATCHED_ALREADY_RESOLVED', { id: params.id });
      }

      if (params.action === SberpollResolveUnmatchedAction.IGNORE) {
        const updated = await this.repository.updateUnmatchedIfOpen(record.id, {
          status: SberpollUnmatchedStatus.IGNORED,
          resolved_by: params.resolvedBy,
          resolved_at: new Date(),
        });
        if (!updated) {
          throw DomainError.badRequest('SBERPOLL_UNMATCHED_ALREADY_RESOLVED', { id: params.id });
        }
        return updated;
      }

      return this.linkUnmatchedToPayment(record, params.paymentHash ?? '', params.resolvedBy);
    };

    return typeof this.repository.withUnmatchedLock === 'function'
      ? this.repository.withUnmatchedLock(params.id, run)
      : run();
  }

  private async isConfiguredForPolling(): Promise<boolean> {
    if (this.extensionRepository) {
      const ext = await this.extensionRepository.findByName('sberpoll');
      if (!ext?.enabled) return false;
    }
    const creds = await this.repository.findCredentials(this.coopname);
    return isSberpollCredentialsConfigured(creds);
  }

  private async resolveSyncAccountNumber(): Promise<string> {
    if (typeof this.repository.findCredentials === 'function') {
      const creds = await this.repository.findCredentials(this.coopname);
      if (creds?.sber_account_number) return creds.sber_account_number;
    }
    const session = await this.authService.getValidSession();
    return session.accountNumber;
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

    while (page <= MAX_STATEMENT_PAGES) {
      const data = await fetchPage(page);
      summary.pagesFetched += 1;
      if (data.lastModifyDate) latestModifyDate = data.lastModifyDate;

      const txs = data.transactions ?? [];
      for (const tx of txs) {
        await this.processTransaction(accountNumber, tx, summary);
      }

      await this.pollingState.save({
        accountNumber,
        statementDate: pollingDate,
        lastProcessedPage: page,
      });

      const hasNextLink = Boolean(data._links?.some((link) => link.rel === 'next'));
      if (!hasNextLink || (page > 1 && txs.length === 0)) break;
      page += 1;
    }

    if (page > MAX_STATEMENT_PAGES) {
      this.logger.warn(`Достигнут лимит страниц выписки (${MAX_STATEMENT_PAGES}) для счёта ***${accountNumber.slice(-4)}`);
    }

    return latestModifyDate;
  }

  private async matchAndSettleCreditTransaction(
    accountNumber: string,
    operationId: string,
    tx: SberStatementTransactionV2,
    summary: SberpollSyncSummary
  ): Promise<void> {
    const amountBlock = tx.amountRub ?? tx.amount;
    const amount = parsePositiveAmount(amountBlock?.amount);
    const currency = normalizeSberCurrency(amountBlock?.currencyName);
    const marker = extractPaymentMarker(tx.paymentPurpose ?? '');

    if (!currency) {
      await this.addUnmatched(accountNumber, operationId, tx, amount, 'UNKNOWN', marker, SberpollUnmatchedReasonCode.CURRENCY_MISMATCH, null, summary);
      return;
    }
    if (!Number.isFinite(amount)) {
      await this.addUnmatched(accountNumber, operationId, tx, 0, currency, marker, SberpollUnmatchedReasonCode.AMOUNT_MISMATCH, null, summary);
      return;
    }
    if (!marker) {
      await this.addUnmatched(accountNumber, operationId, tx, amount, currency, null, SberpollUnmatchedReasonCode.NO_MARKER, null, summary);
      return;
    }

    const payment = await this.findPendingIncomingPaymentByMarker(marker);
    if (!payment?.id) {
      await this.addUnmatched(accountNumber, operationId, tx, amount, currency, marker, SberpollUnmatchedReasonCode.PAYMENT_NOT_FOUND, null, summary);
      return;
    }

    const mismatchReason = this.validateCurrencyAndAmount(currency, amount, payment);
    if (mismatchReason) {
      await this.addUnmatched(accountNumber, operationId, tx, amount, currency, marker, mismatchReason, payment.id, summary);
      return;
    }

    await this.confirmPaymentPaid(payment.id, operationId, currency, tx);
    summary.matchedCount += 1;
  }

  private async addUnmatched(
    accountNumber: string,
    operationId: string,
    tx: SberStatementTransactionV2,
    amount: number,
    currency: string,
    marker: string | null,
    reason: SberpollUnmatchedReasonCode,
    candidatePaymentId: string | null,
    summary: SberpollSyncSummary
  ): Promise<void> {
    const inserted = await this.recordUnmatched(
      accountNumber,
      operationId,
      tx,
      amount,
      currency,
      marker,
      reason,
      candidatePaymentId
    );
    if (inserted) {
      summary.unmatchedCount += 1;
    } else {
      summary.duplicateCount += 1;
    }
  }

  private validateCurrencyAndAmount(
    currency: string,
    amount: number,
    payment: InnerPayment
  ): SberpollUnmatchedReasonCode | null {
    if (!currency || checkPaymentSymbol(currency, payment.symbol).status === 'error') {
      return SberpollUnmatchedReasonCode.CURRENCY_MISMATCH;
    }
    const underpaid =
      !Number.isFinite(amount) ||
      amount <= 0 ||
      checkPaymentAmount(amount, payment.quantity, this.tolerancePercent).status === 'error';
    const tolerance = payment.quantity * (this.tolerancePercent / 100);
    const overpaid = Math.round(amount * 100) > Math.round((payment.quantity + tolerance) * 100);
    if (underpaid || overpaid) {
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

    // Сначала атомарно фиксируем статус OPEN -> RESOLVED, чтобы исключить гонку двух кассиров.
    const updated = await this.repository.updateUnmatchedIfOpen(record.id, {
      status: SberpollUnmatchedStatus.RESOLVED,
      candidate_payment_id: payment.id,
      resolved_by: resolvedBy,
      resolved_at: new Date(),
    });
    if (!updated) {
      throw DomainError.badRequest('SBERPOLL_UNMATCHED_ALREADY_RESOLVED', { id: record.id });
    }

    try {
      await this.payments.update(payment.id, { status: PaymentStatus.PAID });
    } catch (err) {
      if (typeof this.repository.reopenUnmatched === 'function') {
        await this.repository.reopenUnmatched(record.id).catch(() => undefined);
      }
      throw err;
    }

    const existingNotice = await this.noticeLog.find(buildNoticeLookup(record.operation_id));
    if (!existingNotice) {
      await this.noticeLog.record({
        provider: 'sberpoll',
        data: {
          object: { id: record.operation_id },
          operationId: record.operation_id,
          amount: record.amount,
          currency: record.currency,
          payerInn: record.payer_inn,
          manualResolvedBy: resolvedBy,
          paymentId: payment.id,
        },
      });
    }

    await this.publishOrderPaidSafe(payment.id);
    this.logger.info(
      `Несопоставленное поступление ${record.operation_id} привязано к платежу ${payment.id} пользователем ${resolvedBy}`
    );
    return updated;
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
    const allowHashPrefix = normalized.length >= 8;
    for (let page = 1; page <= 5; page += 1) {
      const pendingPage = await this.payments.list(
        { direction: PaymentDirection.INCOMING, status: PaymentStatus.PENDING },
        { limit: 50, page, sortOrder: 'DESC' }
      );
      const found = pendingPage.items.find((p) => {
        const memoMarker = extractPaymentMarker(p.memo);
        return (
          (memoMarker && memoMarker.toUpperCase() === normalized) ||
          Boolean(allowHashPrefix && p.hash && p.hash.toUpperCase().startsWith(normalized))
        );
      });
      if (found) return found;
      if (page >= pendingPage.totalPages) break;
    }
    return null;
  }

  private async confirmPaymentPaid(
    paymentId: string,
    operationId: string,
    currency: string,
    tx: SberStatementTransactionV2
  ): Promise<void> {
    // Сначала переводим платёж в PAID: при сбое БД operationId не запишется в журнал уведомлений,
    // и следующий опрос безопасно повторит зачисление.
    await this.payments.update(paymentId, { status: PaymentStatus.PAID });
    await this.noticeLog.record({
      provider: 'sberpoll',
      data: {
        object: { id: operationId },
        operationId,
        transactionDate: tx.operationDate ?? tx.transactionDate ?? tx.documentDate ?? null,
        amount: (tx.amountRub ?? tx.amount)?.amount,
        currency,
        payerInn: tx.rurTransfer?.payerInn ?? null,
        paymentId,
      },
    });
    await this.publishOrderPaidSafe(paymentId);
    this.logger.info(`Платёж ${paymentId} подтверждён по банковской операции ${operationId}`);
  }

  private async publishOrderPaidSafe(paymentId: string): Promise<void> {
    try {
      await this.messageChannel.publish(`${this.coopname}:orderStatusUpdate`, {
        id: paymentId,
        status: PaymentStatus.PAID,
      });
    } catch (err: unknown) {
      this.logger.warn(`Не удалось опубликовать orderStatusUpdate для платежа ${paymentId}: ${this.formatError(err)}`);
    }
  }

  private async recordUnmatched(
    accountNumber: string,
    operationId: string,
    tx: SberStatementTransactionV2,
    amount: number,
    currency: string,
    extractedMarker: string | null,
    reasonCode: SberpollUnmatchedReasonCode,
    candidatePaymentId: string | null
  ): Promise<boolean> {
    const inserted = await this.repository.insertUnmatchedIfAbsent({
      operation_id: operationId,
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
        `Входящая операция ${operationId} (${amount} ${currency}) записана в несопоставленные: ${reasonCode}`
      );
    }
    return inserted;
  }

  private async recordSyncError(accountNumber: string, prevFailures: number, err: unknown): Promise<void> {
    const errorCode = err instanceof DomainError ? err.code : 'SBERPOLL_SYNC_FAILED';
    const existing = await this.repository.findSyncState(accountNumber);
    await this.repository.saveSyncState({
      account_number: accountNumber,
      last_modify_date: existing?.last_modify_date ?? null,
      last_full_reconcile_date: existing?.last_full_reconcile_date ?? null,
      last_success_at: existing?.last_success_at ?? null,
      last_error_code: errorCode,
      last_error_at: new Date(),
      consecutive_failures: prevFailures + 1,
      last_sync_mode: existing?.last_sync_mode ?? null,
      last_sync_statement_date: existing?.last_sync_statement_date ?? null,
      last_sync_pages_fetched: existing?.last_sync_pages_fetched ?? 0,
      last_sync_transactions_seen: existing?.last_sync_transactions_seen ?? 0,
      last_sync_credit_processed: existing?.last_sync_credit_processed ?? 0,
      last_sync_debit_skipped: existing?.last_sync_debit_skipped ?? 0,
      last_sync_matched_count: existing?.last_sync_matched_count ?? 0,
      last_sync_unmatched_count: existing?.last_sync_unmatched_count ?? 0,
      last_sync_duplicate_count: existing?.last_sync_duplicate_count ?? 0,
    });
  }

  private formatError(err: unknown): string {
    const raw = err instanceof Error ? err.message : String(err);
    return sanitizeSberSecretText(raw);
  }
}
