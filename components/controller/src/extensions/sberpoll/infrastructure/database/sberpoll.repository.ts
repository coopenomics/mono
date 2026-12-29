import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Kysely } from 'kysely';
import {
  KYSELY,
  PaginationUtils,
  TableStore,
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

export interface SberpollCredentialsStoreHandle {
  findOne(where: Partial<SberpollCredentialsRecord>): Promise<SberpollCredentialsRecord | null>;
  save(patch: Partial<SberpollCredentialsRecord>): Promise<SberpollCredentialsRecord>;
}

@Injectable()
export class SberpollRepository {
  private readonly activePollLocks = new Set<string>();
  private readonly asyncMutexQueues = new Map<string, Promise<void>>();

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

  /**
   * Выполнить операцию авторизации/ротации/сохранения сериализованно под
   * PostgreSQL advisory lock (на выделенном соединении без удержания открытой
   * DB-транзакции на время внешних HTTP-вызовов к банку).
   */
  async withAuthLock<T>(
    coopname: string,
    work: (store: SberpollCredentialsStoreHandle) => Promise<T>
  ): Promise<T> {
    const lockKey = `sberpoll:auth:${coopname}`;
    const storeHandle: SberpollCredentialsStoreHandle = {
      findOne: (where) => this.credentialsStore.findOne(where),
      save: (patch) => this.saveCredentials(patch),
    };
    return this.runWithMutex(lockKey, () =>
      this.db.connection().execute(async (conn) => {
        await rawQuery(conn, 'SELECT pg_advisory_lock(hashtext($1))', [lockKey]);
        try {
          return await work(storeHandle);
        } finally {
          await rawQuery(conn, 'SELECT pg_advisory_unlock(hashtext($1))', [lockKey]).catch(() => undefined);
        }
      })
    );
  }

  /** Сериализовать ручной разбор конкретного несопоставленного поступления. */
  async withUnmatchedLock<T>(id: string, work: () => Promise<T>): Promise<T> {
    return this.runWithMutex(`sberpoll:unmatched:${id}`, work);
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

  /** Найти несопоставленное поступление по банковскому идентификатору операции. */
  async findUnmatchedByOperationId(operationId: string): Promise<SberpollUnmatchedTransactionRecord | null> {
    return this.unmatchedStore.findOne({ operation_id: operationId });
  }

  /** Вернуть несопоставленное поступление в статус OPEN при откате неудавшейся привязки платежа. */
  async reopenUnmatched(id: string): Promise<void> {
    const rows = await rawQuery<{ id: string }>(
      this.db,
      `UPDATE "${SBERPOLL_TABLES.UNMATCHED_TRANSACTIONS}"
       SET "status" = $2,
           "resolved_by" = NULL,
           "resolved_at" = NULL
       WHERE "id" = $1 AND "status" = $3
       RETURNING "id"`,
      [id, SberpollUnmatchedStatus.OPEN, SberpollUnmatchedStatus.RESOLVED]
    );
    if (rows.length > 0) {
      this.notifyTable(SBERPOLL_TABLES.UNMATCHED_TRANSACTIONS);
    }
  }

  /** Атомарно обновить несопоставленное поступление только если оно ещё в статусе OPEN. */
  async updateUnmatchedIfOpen(
    id: string,
    patch: {
      status: SberpollUnmatchedStatus;
      candidate_payment_id?: string | null;
      resolved_by: string;
      resolved_at: Date;
    }
  ): Promise<SberpollUnmatchedTransactionRecord | null> {
    const rows = await rawQuery<SberpollUnmatchedTransactionRecord>(
      this.db,
      `UPDATE "${SBERPOLL_TABLES.UNMATCHED_TRANSACTIONS}"
       SET "status" = $2,
           "candidate_payment_id" = COALESCE($3, "candidate_payment_id"),
           "resolved_by" = $4,
           "resolved_at" = $5
       WHERE "id" = $1 AND "status" = $6
       RETURNING *`,
      [
        id,
        patch.status,
        patch.candidate_payment_id ?? null,
        patch.resolved_by,
        patch.resolved_at,
        SberpollUnmatchedStatus.OPEN,
      ]
    );
    if (rows.length > 0) {
      this.notifyTable(SBERPOLL_TABLES.UNMATCHED_TRANSACTIONS);
      return {
        ...rows[0],
        amount: Number(rows[0].amount),
      };
    }
    return null;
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

  private async runWithMutex<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.asyncMutexQueues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.asyncMutexQueues.set(key, chained);
    await previous;
    try {
      return await work();
    } finally {
      release();
      if (this.asyncMutexQueues.get(key) === chained) {
        this.asyncMutexQueues.delete(key);
      }
    }
  }

  private notifyTable(table: string): void {
    this.chainChanges?.publishLocal?.('sberpoll', table);
  }
}
