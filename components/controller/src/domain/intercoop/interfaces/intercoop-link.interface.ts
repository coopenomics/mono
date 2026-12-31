import type { IBaseDatabaseData } from '@coopenomics/extension-kit/sync';
import type { WellKnownOrganizationMeta } from '@coopenomics/intercoop';
import type { IntercoopLinkStatus, IntercoopManifestMode } from '../enums/intercoop.enums';

/** Внецепочечные атрибуты ребра федерации, хранимые в PostgreSQL (`intercoop_links`). */
export interface IIntercoopLinkOffchainMeta {
  endpoint_url?: string | null;
  peer_rpc_url?: string | null;
  degraded_reason?: string | null;
  peer_org_meta?: WellKnownOrganizationMeta | null;
  last_attested_at?: Date | null;
  unreachable_since?: Date | null;
}

/** Поля базы данных для проекции `intercoop_links`. */
export interface IIntercoopLinkDatabaseData extends IBaseDatabaseData, IIntercoopLinkOffchainMeta {
  status: IntercoopLinkStatus;
}

/** Поля блокчейн-таблицы `intercoop::links` (COOPOS), синхронизируемые через parser2. */
export interface IIntercoopLinkBlockchainData {
  /** 64-битный первичный ключ строки `intercoop::links` (`edgeIdOf(edge_key)`), строкой для bigint-безопасности. */
  link_id: string;
  coopname: string;
  edge_key: string;
  peer_chain_id: string;
  peer_account: string;
  /** Числовой код статуса в контракте `intercoop` (0..5). */
  blockchain_status: number;
  manifest_mode: IntercoopManifestMode;
  manifest_hash: string;
  protocol_min: number;
  protocol_max: number;
  outbound_balance: string;
  inbound_balance: string;
  open_balance_limit: string;
  /** Затухающий вес клиринга W_clear (uint64 строкой). */
  decayed_clearing_vol: string;
  decay_updated_at: string | null;
  ledger_chain_hash: string;
  /** Текущий порядковый номер записи книги обязательств (uint64 строкой). */
  ledger_seq: string;
  last_reconcile_hash: string;
  last_reconcile_at: string | null;
  enabled_apps: string[];
}
