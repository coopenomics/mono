import { Injectable } from '@nestjs/common';
import { LedgerInteractor } from '../interactors/ledger.interactor';
import { GetLedgerInputDTO } from '../dto/get-ledger-input.dto';
import { GetLedgerHistoryInputDTO } from '../dto/get-ledger-history-input.dto';
import { LedgerStateDTO } from '../dto/ledger-state.dto';
import { LedgerHistoryResponseDTO } from '../dto/ledger-operation.dto';

/**
 * Сервис для работы с ledger
 * Связывает GraphQL резолверы с интеракторами приложения
 */
@Injectable()
export class LedgerService {
  constructor(private readonly ledgerInteractor: LedgerInteractor) {}

  /**
   * Получить состояние ledger кооператива
   */
  async getLedger(data: GetLedgerInputDTO): Promise<LedgerStateDTO> {
    const result = await this.ledgerInteractor.getLedger(data);

    return {
      coopname: result.coopname,
      chartOfAccounts: result.chartOfAccounts,
    };
  }

  /**
   * Получить историю операций ledger
   */
  async getLedgerHistory(data: GetLedgerHistoryInputDTO): Promise<LedgerHistoryResponseDTO> {
    const result = await this.ledgerInteractor.getLedgerHistory(data);

    // Преобразуем доменные операции в DTO
    const items = result.items.map((operation) => ({
      global_sequence: operation.global_sequence,
      coopname: operation.coopname,
      action: operation.action,
      created_at: operation.created_at,
      // Поля есть в схеме и в журнале, но до 25.09.2026 сюда не передавались и
      // всегда приходили пустыми — по ним совет находит операцию пайщика.
      hash: operation.hash,
      username: operation.username,
      account_id: operation.account_id,
      quantity: operation.quantity,
      comment: operation.comment,
    }));

    return {
      items: items as any,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      currentPage: result.currentPage,
    };
  }
}
