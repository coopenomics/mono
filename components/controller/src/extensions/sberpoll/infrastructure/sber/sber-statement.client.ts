import { Injectable } from '@nestjs/common';
import { SberStatementDirection } from '../../domain/enums/sberpoll.enums';
import { getTodayBankDateIso } from '../../domain/utils/sber-date.utils';
import { SberAuthService, type ActiveSberSession } from './sber-auth.service';
import { SberMtlsHttpClient, SberUnauthorizedError } from './sber-mtls-http.client';

export interface SberStatementLink {
  href: string;
  rel: string;
}

export interface SberStatementTransactionV2 {
  id: string;
  transactionDate: string;
  paymentPurpose: string;
  amountRub: {
    amount: string;
    currencyName?: string;
  };
  direction: SberStatementDirection;
  documentDate: string;
  rurTransfer?: {
    payerAccount?: string;
    payerName?: string;
    payerInn?: string;
    payerKpp?: string;
    payerBankName?: string;
    payerBankBic?: string;
    payerBankCorrAccount?: string;
    payeeAccount?: string;
    payeeName?: string;
    payeeInn?: string;
    payeeKpp?: string;
    receiptDate?: string;
    valueDate?: string;
  };
}

export interface SberStatementPageV2 {
  _links?: SberStatementLink[];
  transactions?: SberStatementTransactionV2[];
  lastModifyDate?: string;
}

export interface SberConnectionTestResult {
  ok: boolean;
  accountNumber: string;
  transactionsSampleCount: number;
  errorCode: string | null;
  message: string;
}

@Injectable()
export class SberStatementClient {
  constructor(
    private readonly authService: SberAuthService,
    private readonly httpClient: SberMtlsHttpClient
  ) {}

  /** Инкрементальная выписка: GET /fintech/api/v2/statement/increment */
  async getIncrementStatement(params: {
    accountNumber: string;
    page: number;
    lastModifyDate?: string | null;
    statementDate?: string | null;
  }): Promise<SberStatementPageV2> {
    return this.withAuthorizedRequest((session) =>
      this.httpClient.request<SberStatementPageV2>({
        env: session.env,
        path: '/fintech/api/v2/statement/increment',
        method: 'GET',
        mtls: session.mtls,
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          Accept: 'application/json',
        },
        params: {
          accountNumber: params.accountNumber,
          page: params.page,
          ...(params.lastModifyDate ? { lastModifyDate: params.lastModifyDate } : {}),
          ...(!params.lastModifyDate && params.statementDate ? { statementDate: params.statementDate } : {}),
        },
      })
    );
  }

  /** Полная выписка за операционный день: GET /fintech/api/v2/statement/transactions */
  async getTransactionsStatement(params: {
    accountNumber: string;
    statementDate: string;
    page: number;
  }): Promise<SberStatementPageV2> {
    return this.withAuthorizedRequest((session) =>
      this.httpClient.request<SberStatementPageV2>({
        env: session.env,
        path: '/fintech/api/v2/statement/transactions',
        method: 'GET',
        mtls: session.mtls,
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          Accept: 'application/json',
        },
        params: {
          accountNumber: params.accountNumber,
          statementDate: params.statementDate,
          page: params.page,
        },
      })
    );
  }

  /** Проверить mTLS, токен и доступность выписки по настроенному расчётному счёту. */
  async testConnection(): Promise<SberConnectionTestResult> {
    const session = await this.authService.getValidSession();
    const today = getTodayBankDateIso();
    const page = await this.getTransactionsStatement({
      accountNumber: session.accountNumber,
      statementDate: today,
      page: 1,
    });
    return {
      ok: true,
      accountNumber: session.accountNumber,
      transactionsSampleCount: page.transactions?.length ?? 0,
      errorCode: null,
      message: 'OK',
    };
  }

  /**
   * Выполнить запрос с валидным токеном; при HTTP 401 один раз принудительно
   * обновляет токен под advisory lock и повторяет запрос.
   */
  private async withAuthorizedRequest<T>(
    executor: (session: ActiveSberSession) => Promise<{ status: number; data: T }>
  ): Promise<T> {
    const session = await this.authService.getValidSession();
    try {
      const response = await executor(session);
      return response.data;
    } catch (err: unknown) {
      if (!(err instanceof SberUnauthorizedError)) {
        throw err;
      }
      const refreshedSession = await this.authService.getValidSession({ forceRefreshToken: true });
      const retry = await executor(refreshedSession);
      return retry.data;
    }
  }
}
