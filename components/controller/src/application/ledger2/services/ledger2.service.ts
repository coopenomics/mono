import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { Ledger2 } from 'cooptypes';
import { TransactionUtils } from '~/shared/utils/transaction.utils';
import {
  LEDGER2_STATE_PORT,
  type Ledger2StatePort,
} from '~/domain/ledger2/ports/ledger2-state.port';
import {
  LEDGER2_BLOCKCHAIN_PORT,
  type Ledger2BlockchainPort,
} from '~/domain/ledger2/ports/ledger2-blockchain.port';
import type { Ledger2AccountDTO } from '@coopenomics/extension-kit';
import type { Ledger2WalletDTO } from '@coopenomics/extension-kit';
import type {
  Ledger2HistoryResponseDTO,
  Ledger2OperationDTO,
} from '@coopenomics/extension-kit';
import type {
  Ledger2PostingDTO,
  Ledger2PostingsResponseDTO,
} from '@coopenomics/extension-kit';
import type { GetLedger2HistoryInputDTO } from '@coopenomics/extension-kit';
import type { GetLedger2PostingsInputDTO } from '@coopenomics/extension-kit';
import type { WalmoveInputDTO } from '../dto/walmove-input.dto';
import type { Ledger2AdjustmentResultDTO } from '../dto/ledger2-adjustment-result.dto';
import { t } from '~/i18n';
import { DomainError } from '@coopenomics/extension-kit';

@Injectable()
export class Ledger2Service {
  constructor(
    @Inject(LEDGER2_STATE_PORT) private readonly port: Ledger2StatePort,
    @Inject(LEDGER2_BLOCKCHAIN_PORT) private readonly blockchainPort: Ledger2BlockchainPort,
  ) {}

  async getAccounts(coopname: string): Promise<Ledger2AccountDTO[]> {
    return this.port.getAccounts(coopname);
  }

  async getWallets(coopname: string): Promise<Ledger2WalletDTO[]> {
    return this.port.getWallets(coopname);
  }

  async getHistory(input: GetLedger2HistoryInputDTO): Promise<Ledger2HistoryResponseDTO> {
    const resp = await this.port.getHistory(input);
    const items: Ledger2OperationDTO[] = resp.items.map((op) => ({
      globalSequence: String(op.globalSequence),
      blockNum: op.blockNum,
      coopname: op.coopname,
      action: op.action,
      operationCode: op.operationCode,
      processHash: op.processHash,
      username: op.username,
      accountId: op.accountId,
      walletFrom: op.walletFrom,
      walletTo: op.walletTo,
      quantity: op.quantity,
      memo: op.memo,
      parentApplyGlobalSequence: op.parentApplyGlobalSequence,
      createdAt: op.createdAt,
    }));
    return {
      items,
      totalCount: resp.totalCount,
      totalPages: resp.totalPages,
      currentPage: resp.currentPage,
    };
  }

  async getPostings(input: GetLedger2PostingsInputDTO): Promise<Ledger2PostingsResponseDTO> {
    const resp = await this.port.getPostings(input);
    const items: Ledger2PostingDTO[] = resp.items.map((p) => ({
      key: p.key,
      blockNum: p.blockNum,
      processHash: p.processHash,
      operationCode: p.operationCode,
      parentApplyGlobalSequence: p.parentApplyGlobalSequence,
      debitGlobalSequence: p.debitGlobalSequence,
      debitAccountId: p.debitAccountId,
      creditGlobalSequence: p.creditGlobalSequence,
      creditAccountId: p.creditAccountId,
      quantity: p.quantity,
      memo: p.memo,
      username: p.username,
      createdAt: p.createdAt,
    }));
    return {
      items,
      totalCount: resp.totalCount,
      totalPages: resp.totalPages,
      currentPage: resp.currentPage,
    };
  }

  /**
   * Перевод между кошельками одного бух.счёта (operation `o.adj.walmove`).
   *
   * Backend проверяет связь wallet→account по реестру кошельков контракта
   * (`Ledger2.LEDGER2_WALLET_REGISTRY`, поле `account` через `getWalletAccount`).
   * Если у двух кошельков разные account_id (или счёт не определён) — отказ ДО
   * подписания: контракт связь не проверяет, эта проверка — только здесь.
   *
   * Revert (`o.adj.rev`) намеренно не имеет UI-вход: action `ledger2::revert`
   * принимает только подпись от whitelisted-контрактов (см. revert.cpp). Зеркальная
   * проводка председателем top-level рассинхронизирует состояние контрактов-инициаторов
   * (registrator/wallet/capital), их данные не трогаются. Если контракт-инициатор
   * хочет откатить свой flow — он сам инициирует ledger2::revert.
   */
  async walmove(input: WalmoveInputDTO): Promise<Ledger2AdjustmentResultDTO> {
    if (input.fromWallet === input.toWallet) {
      throw DomainError.badRequest('LEDGER2_WALMOVE_SAME_WALLET');
    }
    const fromAccountId = Ledger2.getWalletAccount(input.fromWallet);
    const toAccountId = Ledger2.getWalletAccount(input.toWallet);
    if (!fromAccountId || !toAccountId) {
      throw DomainError.badRequest('LEDGER2_WALMOVE_ACCOUNT_UNRESOLVED', { fromWallet: input.fromWallet, toWallet: input.toWallet });
    }
    if (fromAccountId !== toAccountId) {
      throw new BadRequestException(
        t('ledger2.ledger2Service.walmoveDifferentAccountsMessage', { fromAccountId, toAccountId }) +
          t('ledger2.ledger2Service.manualAdjustmentRequiredMessage'),
      );
    }

    const processHash = this.generateProcessHash();
    const result = await this.blockchainPort.walmove({
      coopname: input.coopname,
      initiator: input.coopname,
      username: input.username,
      fromWallet: input.fromWallet,
      toWallet: input.toWallet,
      quantity: input.quantity,
      processHash,
      memo: input.memo,
    });

    return {
      processHash,
      transactionId: TransactionUtils.extractTransactionId(result),
    };
  }

  /**
   * SHA-256 hex для process_hash. Используем 32 случайных байта (без block-pin'а),
   * этого достаточно для уникальности — в blockchain_actions.process_hash
   * хранится как hex ровно длиной 64.
   */
  private generateProcessHash(): string {
    return createHash('sha256').update(randomBytes(32)).digest('hex');
  }
}
