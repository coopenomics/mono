import { ChainRecord } from '@coopenomics/extension-kit/sync';
import type { WellKnownOrganizationMeta } from '@coopenomics/intercoop';
import type { IntercoopLinkStatus, IntercoopManifestMode } from '~/domain/intercoop/enums/intercoop.enums';

export const INTERCOOP_LINKS_TABLE = 'intercoop_links';

/**
 * Kysely-запись форкоустойчивой проекции `intercoop::links` + off-chain поля.
 * Наследует `ChainRecord`, поэтому обслуживается `IntercoopLinkKyselyRepository`
 * (`extends BaseChainRepository`) с версионированием и архивом форков.
 */
export class IntercoopLinkRecord extends ChainRecord {
  static getTableName(): string {
    return INTERCOOP_LINKS_TABLE;
  }

  link_id!: string;
  coopname!: string;
  edge_key!: string;
  peer_chain_id!: string;
  peer_account!: string;
  blockchain_status!: number;
  manifest_mode!: IntercoopManifestMode;
  manifest_hash!: string;
  protocol_min!: number;
  protocol_max!: number;
  outbound_balance!: string;
  inbound_balance!: string;
  open_balance_limit!: string;
  decayed_clearing_vol!: string;
  decay_updated_at!: Date | null;
  ledger_chain_hash!: string;
  ledger_seq!: string;
  last_reconcile_hash!: string;
  last_reconcile_at!: Date | null;
  enabled_apps!: string[];
  status!: IntercoopLinkStatus;

  // Off-chain атрибуты ребра
  endpoint_url!: string | null;
  peer_rpc_url!: string | null;
  degraded_reason!: string | null;
  peer_org_meta!: WellKnownOrganizationMeta | null;
  last_attested_at!: Date | null;
  unreachable_since!: Date | null;
}
