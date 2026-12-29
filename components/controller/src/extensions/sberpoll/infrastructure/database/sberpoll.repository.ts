import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Kysely } from 'kysely';
import {
  KYSELY,
  PaginationUtils,
  TableStore,
  inTransaction,
  rawQuery,
  type PaginationInputDTO,
  type PaginationResult,
  type Where,
} from '@coopenomics/extension-kit';
import { CHAIN_CHANGES_PORT, type IChainChangesPort } from '@coopenomics/innercoop';
import {
  SberpollCredentialsRecord,
  SberpollSyncStateRecord,
  SberpollUnmatchedTransactionRecord,
} from '../../domain/entities/sberpoll.records';
import {
  SBERPOLL_TABLES,
  SberpollUnmatchedReasonCode,
  SberpollUnmatchedStatus,
} from '../../domain/enums/sberpoll.enums';
import {
  SBERPOLL_CREDENTIALS_STORE,
  SBERPOLL_SYNC_STATE_STORE,
  SBERPOLL_UNMATCHED_STORE,
} from './sberpoll-stores';

export interface SberpollUnmatchedFilter {
  status?: SberpollUnmatchedStatus;
  reasonCode?: SberpollUnmatchedReasonCode;
  payerInn?: string;
}

export interface CreateUnmatchedTransactionInput {
  operation_id: string;
  account_number: string;
  transaction_date: Date;
  amount: number;
  currency: string;
  payer_inn: string | null;
  payer_name: string | null;
  payment_purpose: string;
  extracted_marker: string | null;
  reason_code: SberpollUnmatchedReasonCode;
  candidate_payment_id: string | null;
}

@Injectable()
export class SberpollRepository {
  private readonly activePollLocks = new Set<string>();

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @Inject(KYSELY) private readonly db: Kysely<any>,
    @Inject(SBERPOLL_CREDENTIALS_STORE)
    private readonly credentialsStore: TableStore<SberpollCredentialsRecord>,
    @Inject(SBERPOLL_SYNC_STATE_STORE)
    private readonly syncStateStore: TableStore<SberpollSyncStateRecord>,
    @Inject(SBERPOLL_UNMATCHED_STORE)
    private readonly unmatchedStore: TableStore<SberpollUnmatchedTransactionRecord>,
    @Optional() @Inject(CHAIN_CHANGES_PORT) private readonly chainChanges: IChainChangesPort | null = null
  ) {}

  /** Загрузить учётные данные по имени кооператива. */
  async findCredentials(coopname: string): Promise<SberpollCredentialsRecord | null> {
    return this.credentialsStore.findOne({ coopname });
  }

  /** Сохранить (вставить или обновить) учётные данные кооператива. */
  async saveCredentials(record: Partial<SberpollCredentialsRecord>): Promise<SberpollCredentialsRecord> {
    const saved = await this.credentialsStore.save(record);
    this.notifyTable(SBERPOLL_TABLES.CREDENTIALS);
    return saved;
  }

  /** Выполнить операцию авторизации/ротации под транзакционной advisory-блокировкой PostgreSQL. */
  async withAuthLock<T>(
    coopname: string,
    work: (store: TableStore<SberpollCredentialsRecord>) => Promise<T>
  ): Promise<T> {
    const lockKey = `sberpoll:auth:${coopname}`;
    return inTransaction(this.db, async (trx) => {
      await rawQuery(trx, 'SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);
      return work(this.credentialsStore.on(trx));
    });
  }

  /**
   * Выполнить цикл опроса в режиме single-flight: если другой воркер уже держит
   * блокировку по этому счёту, возвращает `{ acquired: false }`.
   */
  async tryWithPollLock<T>(
    accountNumber: string,
    work: () => Promise<T>
  ): Promise<{ acquired: true; result: T } | { acquired: false }> {
    const lockKey = `sberpoll:poll:${accountNumber}`;
    if (this.activePollLocks.has(lockKey)) {
      return { acquired: false };
    }
    this.activePollLocks.add(lockKey);
    try {
      return await this.db.connection().execute(async (conn) => {
        const rows = await rawQuery<{ locked: boolean }>(
          conn,
          'SELECT pg_try_advisory_lock(hashtext($1)) AS locked',
          [lockKey]
        );
        if (!rows[0]?.locked) {
          return { acquired: false as const };
        }
        try {
          const result = await work();
          return { acquired: true as const, result };
        } finally {
          await rawQuery(conn, 'SELECT pg_advisory_unlock(hashtext($1))', [lockKey]).catch(() => undefined);
        }
      });
    } finally {
      this.activePollLocks.delete(lockKey);
    }
  }

  /** Загрузить состояние синхронизации по расчётному счёту. */
  async findSyncState(accountNumber: string): Promise<SberpollSyncStateRecord | null> {
    if (!accountNumber) return null;
    return this.syncStateStore.findOne({ account_number: accountNumber });
  }

  /** Сохранить состояние синхронизации по расчётному счёту. */
  async saveSyncState(record: Partial<SberpollSyncStateRecord>): Promise<SberpollSyncStateRecord> {
    const saved = await this.syncStateStore.save(record);
    this.notifyTable(SBERPOLL_TABLES.SYNC_STATE);
    return saved;
  }

  /**
   * Идемпотентно добавить несопоставленное поступление по `operation_id`.
   * Возвращает `true`, если запись создана впервые.
   */
  async insertUnmatchedIfAbsent(input: CreateUnmatchedTransactionInput): Promise<boolean> {
    const rows = await rawQuery<{ id: string }>(
      this.db,
      `INSERT INTO "${SBERPOLL_TABLES.UNMATCHED_TRANSACTIONS}" (
        "operation_id",
        "account_number",
        "transaction_date",
        "amount",
        "currency",
        "payer_inn",
        "payer_name",
        "payment_purpose",
        "extracted_marker",
        "reason_code",
        "candidate_payment_id",
        "status"
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
      ON CONFLICT ("operation_id") DO NOTHING
      RETURNING "id"`,
      [
        input.operation_id,
        input.account_number,
        input.transaction_date,
        input.amount,
        input.currency,
        input.payer_inn,
        input.payer_name,
        input.payment_purpose,
        input.extracted_marker,
        input.reason_code,
        input.candidate_payment_id,
        SberpollUnmatchedStatus.OPEN,
      ]
    );
    if (rows.length > 0) {
      this.notifyTable(SBERPOLL_TABLES.UNMATCHED_TRANSACTIONS);
      return true;
    }
    return false;
  }

  /** Найти несопоставленное поступление по идентификатору. */
  async findUnmatchedById(id: string): Promise<SberpollUnmatchedTransactionRecord | null> {
    return this.unmatchedStore.findOne({ id });
  }

  /** Обновить статус несопоставленного поступления. */
  async updateUnmatched(
    id: string,
    patch: Partial<SberpollUnmatchedTransactionRecord>
  ): Promise<SberpollUnmatchedTransactionRecord | null> {
    await this.unmatchedStore.update({ id }, patch);
    this.notifyTable(SBERPOLL_TABLES.UNMATCHED_TRANSACTIONS);
    return this.findUnmatchedById(id);
  }

  /** Число открытых несопоставленных поступлений. */
  async countOpenUnmatched(): Promise<number> {
    return this.unmatchedStore.count({ status: SberpollUnmatchedStatus.OPEN });
  }

  /** Пагинированный список несопоставленных поступлений. */
  async listUnmatched(
    filter?: SberpollUnmatchedFilter,
    options?: PaginationInputDTO
  ): Promise<PaginationResult<SberpollUnmatchedTransactionRecord>> {
    const validated = PaginationUtils.validatePaginationOptions(
      options ?? { page: 1, limit: 20, sortOrder: 'DESC', sortBy: 'created_at' }
    );
    const where: Where<SberpollUnmatchedTransactionRecord> = {};
    if (filter?.status) where.status = filter.status;
    if (filter?.reasonCode) where.reason_code = filter.reasonCode;
    if (filter?.payerInn?.trim()) where.payer_inn = filter.payerInn.trim();

    const sortField = this.unmatchedStore.sortField(validated.sortBy, 'created_at');
    const { limit, offset } = PaginationUtils.getSqlPaginationParams(validated);

    const [items, totalCount] = await this.unmatchedStore.findAndCount(where, {
      order: { [sortField]: validated.sortOrder },
      limit,
      offset,
    });

    return PaginationUtils.createPaginationResult(items, totalCount, validated);
  }

  private notifyTable(table: string): void {
    this.chainChanges?.publishLocal?.('sberpoll', table);
  }
}
