import type { IPermissionHistoryRecord } from '../interfaces/permission-history.interface';

export const PERMISSION_HISTORY_REPOSITORY = Symbol('PermissionHistoryRepository');

export interface IPermissionHistoryCounts {
  indexed_accounts_count: number;
  total_records_count: number;
}

export interface IPermissionHistoryLatestBlock {
  block_num: number;
  block_time: Date;
}

export interface PermissionHistoryRepository {
  /**
   * Идемпотентно вставляет запись истории разрешения по натуральному ключу
   * `(block_num, username, permission_name)`. Возвращает true, если строка вставлена.
   */
  upsert(record: IPermissionHistoryRecord): Promise<boolean>;

  /**
   * Идемпотентная пакетная вставка записей (`ON CONFLICT DO NOTHING`).
   * Возвращает число фактически вставленных строк.
   */
  upsertBatch(records: IPermissionHistoryRecord[]): Promise<number>;

  /**
   * Последняя запись разрешения аккаунта с `block_time <= at`
   * (сортировка `block_time DESC, block_num DESC`).
   */
  findAtTime(username: string, permissionName: string, at: Date): Promise<IPermissionHistoryRecord | null>;

  /** Проверяет наличие хотя бы одной записи истории по аккаунту. */
  hasAnyForUsername(username: string): Promise<boolean>;

  /** Возвращает подмножество аккаунтов из переданного списка без единой записи в индексе. */
  findUsernamesWithoutHistory(usernames: string[]): Promise<string[]>;

  /**
   * Удаляет записи отменённых при форке блоков (`block_num > blockNum`).
   * Начальные снимки с `block_num = 0` (`rpc_seed`) не затрагиваются.
   */
  deleteAfterBlock(blockNum: number): Promise<number>;

  /**
   * Удаляет временные снимки `rpc_seed` (`block_num = 0`) для аккаунтов,
   * по которым загружена подтверждённая история `backfill`.
   */
  deleteRpcSeedForUsernames(usernames: string[]): Promise<number>;

  /** Последний блок с записью в таблице (используется как запасная отметка прогресса). */
  getLatestBlock(): Promise<IPermissionHistoryLatestBlock | null>;

  /** Сводка объёма локального индекса: число уникальных аккаунтов и всего записей. */
  getCounts(): Promise<IPermissionHistoryCounts>;
}
