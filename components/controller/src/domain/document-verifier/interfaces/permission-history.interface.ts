import type {
  PermissionHistorySource,
  PermissionIndexSyncStatus,
  PermissionKeyCheckStatus,
} from '../enums/permission-history.enum';

/** Запись публичного ключа с весом в разрешении аккаунта. */
export interface IPermissionKeyWeight {
  public_key: string;
  weight: number;
}

/** Историческая запись разрешения аккаунта кооператива. */
export interface IPermissionHistoryRecord {
  username: string;
  permission_name: string;
  parent: string;
  threshold: number;
  keys: IPermissionKeyWeight[];
  accounts: unknown[];
  waits: unknown[];
  block_num: number;
  block_time: Date;
  is_deleted: boolean;
  source: PermissionHistorySource;
  event_id: string | null;
}

/** Входные параметры проверки активности публичного ключа аккаунта на момент подписи (C6). */
export interface ICheckPermissionKeyInput {
  username: string;
  public_key: string;
  at: string;
  permission_name?: string;
}

/** Результат проверки активности публичного ключа аккаунта на момент подписи (C6). */
export interface ICheckPermissionKeyResult {
  status: PermissionKeyCheckStatus;
  active: boolean;
  username: string;
  public_key: string;
  at: string;
  last_known_block: number | null;
  last_known_block_time: string | null;
  synced_to_block: number | null;
  synced_to_time: string | null;
}

/** Состояние синхронизации локального индекса истории ключей кооператива. */
export interface IPermissionIndexStatus {
  status: PermissionIndexSyncStatus;
  head_block: number;
  current_block: number;
  current_block_time: string | null;
  stream_lag: number | null;
  indexed_accounts_count: number;
  total_records_count: number;
}
