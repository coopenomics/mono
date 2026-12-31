import type { Provider } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { KYSELY, TableStore } from '@coopenomics/extension-kit';
import { INTERCOOP_LINKS_TABLE, IntercoopLinkRecord } from './records/intercoop-link.record';

export const CORE_INTERCOOP_LINK_STORE = Symbol('Core.CORE_INTERCOOP_LINK_STORE');

export const intercoopStoreProviders: Provider[] = [
  {
    provide: CORE_INTERCOOP_LINK_STORE,
    inject: [KYSELY],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    useFactory: (db: Kysely<any>) =>
      new TableStore<IntercoopLinkRecord>(db, {
        table: INTERCOOP_LINKS_TABLE,
        primaryKey: ['_id'],
        json: ['enabled_apps', 'peer_org_meta'],
        updatedAt: '_updated_at',
        sameNames: true,
        columns: [
          '_id',
          'block_num',
          'present',
          'status',
          '_created_at',
          '_updated_at',
          'link_id',
          'coopname',
          'edge_key',
          'peer_chain_id',
          'peer_account',
          'blockchain_status',
          'manifest_mode',
          'manifest_hash',
          'protocol_min',
          'protocol_max',
          'outbound_balance',
          'inbound_balance',
          'open_balance_limit',
          'decayed_clearing_vol',
          'decay_updated_at',
          'ledger_chain_hash',
          'ledger_seq',
          'last_reconcile_hash',
          'last_reconcile_at',
          'enabled_apps',
          'endpoint_url',
          'peer_rpc_url',
          'degraded_reason',
          'peer_org_meta',
          'last_attested_at',
          'unreachable_since',
        ],
      }),
  },
];
