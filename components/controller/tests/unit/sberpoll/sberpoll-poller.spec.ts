import { PaymentDirection, PaymentStatus } from '@coopenomics/innercoop';
import {
  SberEnvironment,
  SberStatementDirection,
  SberpollResolveUnmatchedAction,
  SberpollUnmatchedReasonCode,
  SberpollUnmatchedStatus,
} from '../../../src/extensions/sberpoll/domain/enums/sberpoll.enums';
import { SberStatementPollerService } from '../../../src/extensions/sberpoll/application/services/sber-statement-poller.service';
import type { SberStatementTransactionV2 } from '../../../src/extensions/sberpoll/infrastructure/sber/sber-statement.client';

function makeTx(overrides: Partial<SberStatementTransactionV2> = {}): SberStatementTransactionV2 {
  return {
    id: 'op-100',
    transactionDate: '2026-12-28T10:15:00Z',
    paymentPurpose: 'Платеж №ABCD12345678. Паевой взнос. НДС не облагается.',
    amountRub: { amount: '1500.50', currencyName: 'RUB' },
    direction: SberStatementDirection.CREDIT,
    documentDate: '2026-12-28',
    rurTransfer: {
      payerInn: '770123456789',
      payerName: 'Иванов Иван Иванович',
    },
    ...overrides,
  };
}

describe('sberpoll SberStatementPollerService — сверка выписки и разбор поступлений', () => {
  function createHarness() {
    const notices = new Set<string>();
    const unmatchedRows: any[] = [];
    const paymentUpdates: Array<{ id: string; data: any }> = [];
    const publishedMessages: Array<{ channel: string; payload: any }> = [];
    let lockAvailable = true;

    const pendingPayment = {
      id: 'pay-1',
      hash: 'abcd1234567899990000',
      coopname: 'voskhod',
      username: 'ivanov',
      quantity: 1500.5,
      symbol: 'RUB',
      type: 'deposit',
      direction: PaymentDirection.INCOMING,
      status: PaymentStatus.PENDING,
      secret: 'ABCD12345678',
      memo: 'Паевой взнос',
      created_at: new Date(),
    };

    const repository = {
      tryWithPollLock: jest.fn(async (_acc: string, work: () => Promise<any>) => {
        if (!lockAvailable) return { acquired: false as const };
        return { acquired: true as const, result: await work() };
      }),
      findSyncState: jest.fn(async () => null),
      saveSyncState: jest.fn(async (s: any) => s),
      insertUnmatchedIfAbsent: jest.fn(async (row: any) => {
        if (unmatchedRows.some((r) => r.operation_id === row.operation_id)) return false;
        unmatchedRows.push({ ...row, id: `unm-${unmatchedRows.length + 1}`, status: SberpollUnmatchedStatus.OPEN });
        return true;
      }),
      findUnmatchedById: jest.fn(async (id: string) => unmatchedRows.find((r) => r.id === id) ?? null),
      updateUnmatched: jest.fn(async (id: string, patch: any) => {
        const idx = unmatchedRows.findIndex((r) => r.id === id);
        if (idx >= 0) {
          unmatchedRows[idx] = { ...unmatchedRows[idx], ...patch };
          return unmatchedRows[idx];
        }
        return null;
      }),
    };

    const authService = {
      getValidSession: jest.fn(async () => ({
        env: SberEnvironment.SANDBOX,
        accountNumber: '40703810000000000001',
        accessToken: 'tok-1',
        mtls: { pfx: Buffer.from(''), passphrase: '', sha256: 'abc' },
      })),
    };

    const statementClient = {
      getIncrementStatement: jest.fn(),
      getTransactionsStatement: jest.fn(),
    };

    const payments = {
      findByHash: jest.fn(async (hash: string) => (hash === pendingPayment.hash ? pendingPayment : null)),
      list: jest.fn(async (filters: any) => {
        if (filters.secret && filters.secret !== pendingPayment.secret) {
          return { items: [], totalCount: 0, totalPages: 1, currentPage: 1 };
        }
        return { items: [pendingPayment], totalCount: 1, totalPages: 1, currentPage: 1 };
      }),
      update: jest.fn(async (id: string, data: any) => {
        paymentUpdates.push({ id, data });
        return { ...pendingPayment, ...data };
      }),
    };

    const noticeLog = {
      find: jest.fn(async (criteria: any) => {
        const opId = criteria?.data?.operationId;
        return opId && notices.has(opId) ? { provider: 'sberpoll', data: { operationId: opId } } : null;
      }),
      record: jest.fn(async (notice: any) => {
        if (notice?.data?.operationId) notices.add(notice.data.operationId);
        return notice;
      }),
    };

    const pollingState = {
      find: jest.fn(async () => null),
      save: jest.fn(async (s: any) => s),
    };

    const messageChannel = {
      publish: jest.fn(async (channel: string, payload: any) => {
        publishedMessages.push({ channel, payload });
      }),
    };

    const logger = {
      setContext: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      log: jest.fn(),
      debug: jest.fn(),
    };

    const service = new SberStatementPollerService(
      repository as any,
      authService as any,
      statementClient as any,
      payments as any,
      noticeLog as any,
      pollingState as any,
      messageChannel as any,
      logger as any
    );

    return {
      service,
      repository,
      statementClient,
      payments,
      noticeLog,
      unmatchedRows,
      paymentUpdates,
      publishedMessages,
      pendingPayment,
      setLockAvailable: (v: boolean) => {
        lockAvailable = v;
      },
    };
  }

  it('зачисляет корректную CREDIT-операцию, пропускает DEBIT и повтор по operationId', async () => {
    const h = createHarness();
    h.statementClient.getTransactionsStatement.mockResolvedValue({
      _links: [],
      transactions: [
        makeTx({ id: 'op-debit', direction: SberStatementDirection.DEBIT }),
        makeTx({ id: 'op-ok-1' }),
        makeTx({ id: 'op-ok-1' }), // повтор той же операции
      ],
    });

    const summary = await h.service.triggerSync('2026-12-28');

    expect(summary.skipped).toBe(false);
    expect(summary.debitSkippedCount).toBe(1);
    expect(summary.matchedCount).toBe(1);
    expect(summary.duplicateCount).toBe(1);
    expect(summary.unmatchedCount).toBe(0);
    expect(h.paymentUpdates).toEqual([{ id: 'pay-1', data: { status: PaymentStatus.PAID } }]);
    expect(h.publishedMessages).toHaveLength(1);
    expect(h.publishedMessages[0].payload).toEqual({ id: 'pay-1', status: PaymentStatus.PAID });
  });

  it('не переводит платёж в FAILED при расхождении суммы или валюты, а пишет в sberpoll_unmatched_transactions', async () => {
    const h = createHarness();
    h.statementClient.getIncrementStatement.mockResolvedValue({
      _links: [],
      lastModifyDate: '2026-12-28T10:20:00.000',
      transactions: [
        makeTx({ id: 'op-no-marker', paymentPurpose: 'Перевод от Иванова' }),
        makeTx({ id: 'op-wrong-sum', amountRub: { amount: '1400.00', currencyName: 'RUB' } }),
        makeTx({ id: 'op-wrong-cur', amountRub: { amount: '1500.50', currencyName: 'USD' } }),
      ],
    });

    const summary = await h.service.syncIncremental();

    expect(summary.matchedCount).toBe(0);
    expect(summary.unmatchedCount).toBe(3);
    expect(h.paymentUpdates).toHaveLength(0);
    expect(h.unmatchedRows.map((r) => r.reason_code)).toEqual([
      SberpollUnmatchedReasonCode.NO_MARKER,
      SberpollUnmatchedReasonCode.AMOUNT_MISMATCH,
      SberpollUnmatchedReasonCode.CURRENCY_MISMATCH,
    ]);
  });

  it('пропускает цикл, если advisory lock уже занят другим тиком', async () => {
    const h = createHarness();
    h.setLockAvailable(false);

    const summary = await h.service.syncIncremental();

    expect(summary.skipped).toBe(true);
    expect(h.statementClient.getIncrementStatement).not.toHaveBeenCalled();
  });

  it('поддерживает ручную привязку и игнорирование спорного поступления кассиром', async () => {
    const h = createHarness();
    await h.repository.insertUnmatchedIfAbsent({
      operation_id: 'op-manual-1',
      account_number: '40703810000000000001',
      transaction_date: new Date(),
      amount: 1500.5,
      currency: 'RUB',
      payer_inn: '770123456789',
      payer_name: 'Иванов',
      payment_purpose: 'Без номера',
      extracted_marker: null,
      reason_code: SberpollUnmatchedReasonCode.NO_MARKER,
      candidate_payment_id: null,
    });

    const resolved = await h.service.resolveUnmatchedTransaction({
      id: 'unm-1',
      action: SberpollResolveUnmatchedAction.LINK_PAYMENT,
      paymentHash: h.pendingPayment.hash,
      resolvedBy: 'cashier1',
    });

    expect(resolved.status).toBe(SberpollUnmatchedStatus.RESOLVED);
    expect(resolved.resolved_by).toBe('cashier1');
    expect(h.paymentUpdates).toEqual([{ id: 'pay-1', data: { status: PaymentStatus.PAID } }]);
    expect(h.noticeLog.record).toHaveBeenCalledTimes(1);

    // Повторный разбор уже разобранной записи отклоняется
    await expect(
      h.service.resolveUnmatchedTransaction({
        id: 'unm-1',
        action: SberpollResolveUnmatchedAction.IGNORE,
        resolvedBy: 'cashier1',
      })
    ).rejects.toThrow();
  });

  it('отклоняет некорректный формат statementDate в triggerSync', async () => {
    const h = createHarness();
    await expect(h.service.triggerSync('28.12.2026')).rejects.toThrow();
  });
});
