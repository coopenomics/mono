import type {
  SberEnvironment,
  SberpollUnmatchedReasonCode,
  SberpollUnmatchedStatus,
} from '../enums/sberpoll.enums';

/** Запись зашифрованных учётных данных подключения к Sber API (1 запись на кооператив). */
export class SberpollCredentialsRecord {
  id!: string;
  coopname!: string;
  sber_env!: SberEnvironment;
  sber_account_number!: string;
  sber_client_id_enc!: string | null;
  sber_client_secret_enc!: string | null;
  sber_client_secret_rotated_at!: Date | null;
  sber_p12_enc!: string | null;
  sber_p12_passphrase_enc!: string | null;
  sber_p12_expires_at!: Date | null;
  sber_p12_subject_cn!: string | null;
  sber_p12_sha256!: string | null;
  sber_access_token_enc!: string | null;
  sber_access_token_expires_at!: Date | null;
  sber_refresh_token_enc!: string | null;
  sber_refresh_token_expires_at!: Date | null;
  sber_token_scope!: string | null;
  sber_has_excessive_scopes!: boolean;
  poll_interval_minutes!: number;
  updated_at!: Date;
}

/** Проверить, завершена ли настройка подключения к выписке Сбера (счёт, .p12 и токены). */
export function isSberpollCredentialsConfigured(
  creds: Pick<
    SberpollCredentialsRecord,
    | 'sber_account_number'
    | 'sber_client_id_enc'
    | 'sber_client_secret_enc'
    | 'sber_p12_enc'
    | 'sber_p12_passphrase_enc'
    | 'sber_access_token_enc'
    | 'sber_refresh_token_enc'
  > | null | undefined
): boolean {
  if (!creds?.sber_account_number) return false;
  const hasCertificate = Boolean(creds.sber_p12_enc && creds.sber_p12_passphrase_enc);
  if (!hasCertificate) return false;
  const hasAccessToken = Boolean(creds.sber_access_token_enc);
  const hasRefreshFlow = Boolean(
    creds.sber_refresh_token_enc && creds.sber_client_id_enc && creds.sber_client_secret_enc
  );
  return hasAccessToken || hasRefreshFlow;
}

/** Состояние курсора и диагностики опроса выписки по расчётному счёту. */
export class SberpollSyncStateRecord {
  account_number!: string;
  last_modify_date!: string | null;
  last_full_reconcile_date!: string | null;
  last_success_at!: Date | null;
  last_error_code!: string | null;
  last_error_at!: Date | null;
  consecutive_failures!: number;
  last_sync_mode!: string | null;
  last_sync_statement_date!: string | null;
  last_sync_pages_fetched!: number;
  last_sync_transactions_seen!: number;
  last_sync_credit_processed!: number;
  last_sync_debit_skipped!: number;
  last_sync_matched_count!: number;
  last_sync_unmatched_count!: number;
  last_sync_duplicate_count!: number;
}

/** Запись журнала несопоставленных входящих операций выписки Сбера. */
export class SberpollUnmatchedTransactionRecord {
  id!: string;
  operation_id!: string;
  account_number!: string;
  transaction_date!: Date;
  amount!: number;
  currency!: string;
  payer_inn!: string | null;
  payer_name!: string | null;
  payment_purpose!: string;
  extracted_marker!: string | null;
  reason_code!: SberpollUnmatchedReasonCode;
  candidate_payment_id!: string | null;
  status!: SberpollUnmatchedStatus;
  resolved_by!: string | null;
  resolved_at!: Date | null;
  created_at!: Date;
}
