import type { Provider } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { KYSELY, TableStore } from '@coopenomics/extension-kit';
import {
  SberpollCredentialsRecord,
  SberpollSyncStateRecord,
  SberpollUnmatchedTransactionRecord,
} from '../../domain/entities/sberpoll.records';
import { SBERPOLL_TABLES } from '../../domain/enums/sberpoll.enums';

export const SBERPOLL_CREDENTIALS_STORE = Symbol('Sberpoll.CREDENTIALS_STORE');
export const SBERPOLL_SYNC_STATE_STORE = Symbol('Sberpoll.SYNC_STATE_STORE');
export const SBERPOLL_UNMATCHED_STORE = Symbol('Sberpoll.UNMATCHED_STORE');

export const sberpollStoreProviders: Provider[] = [
  {
    provide: SBERPOLL_CREDENTIALS_STORE,
    inject: [KYSELY],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    useFactory: (db: Kysely<any>) =>
      new TableStore<SberpollCredentialsRecord>(db, {
        table: SBERPOLL_TABLES.CREDENTIALS,
        primaryKey: ['id'],
        updatedAt: 'updated_at',
        sameNames: true,
        columns: [
          'id',
          'coopname',
          'sber_env',
          'sber_account_number',
          'sber_client_id_enc',
          'sber_client_secret_enc',
          'sber_client_secret_rotated_at',
          'sber_p12_enc',
          'sber_p12_passphrase_enc',
          'sber_p12_expires_at',
          'sber_p12_subject_cn',
          'sber_p12_sha256',
          'sber_access_token_enc',
          'sber_access_token_expires_at',
          'sber_refresh_token_enc',
          'sber_refresh_token_expires_at',
          'sber_token_scope',
          'sber_has_excessive_scopes',
          'poll_interval_minutes',
          'updated_at',
        ],
      }),
  },
  {
    provide: SBERPOLL_SYNC_STATE_STORE,
    inject: [KYSELY],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    useFactory: (db: Kysely<any>) =>
      new TableStore<SberpollSyncStateRecord>(db, {
        table: SBERPOLL_TABLES.SYNC_STATE,
        primaryKey: ['account_number'],
        sameNames: true,
        columns: [
          'account_number',
          'last_modify_date',
          'last_full_reconcile_date',
          'last_success_at',
          'last_error_code',
          'last_error_at',
          'consecutive_failures',
          'last_sync_mode',
          'last_sync_statement_date',
          'last_sync_pages_fetched',
          'last_sync_transactions_seen',
          'last_sync_credit_processed',
          'last_sync_debit_skipped',
          'last_sync_matched_count',
          'last_sync_unmatched_count',
          'last_sync_duplicate_count',
        ],
      }),
  },
  {
    provide: SBERPOLL_UNMATCHED_STORE,
    inject: [KYSELY],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    useFactory: (db: Kysely<any>) =>
      new TableStore<SberpollUnmatchedTransactionRecord>(db, {
        table: SBERPOLL_TABLES.UNMATCHED_TRANSACTIONS,
        primaryKey: ['id'],
        numbers: ['amount'],
        sameNames: true,
        columns: [
          'id',
          'operation_id',
          'account_number',
          'transaction_date',
          'amount',
          'currency',
          'payer_inn',
          'payer_name',
          'payment_purpose',
          'extracted_marker',
          'reason_code',
          'candidate_payment_id',
          'status',
          'resolved_by',
          'resolved_at',
          'created_at',
        ],
      }),
  },
];
