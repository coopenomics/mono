import { BaseDomainEntity, type IBlockchainSynchronizable } from '@coopenomics/extension-kit/sync';
import type { WellKnownOrganizationMeta } from '@coopenomics/intercoop';
import { IntercoopLinkStatus, IntercoopManifestMode } from '../enums/intercoop.enums';
import type {
  IIntercoopLinkBlockchainData,
  IIntercoopLinkDatabaseData,
} from '../interfaces/intercoop-link.interface';

/** Соответствие числового статуса контракта `intercoop::links` доменному enum. */
const BLOCKCHAIN_STATUS_TO_DOMAIN: Readonly<Record<number, IntercoopLinkStatus>> = {
  0: IntercoopLinkStatus.PROPOSED,
  1: IntercoopLinkStatus.ACTIVE,
  2: IntercoopLinkStatus.DEGRADED,
  3: IntercoopLinkStatus.PAUSED,
  4: IntercoopLinkStatus.SUSPENDED,
  5: IntercoopLinkStatus.CLOSED,
};

/** Преобразует числовой статус `intercoop::links.status` в `IntercoopLinkStatus`. */
export function mapBlockchainLinkStatus(status: number | undefined): IntercoopLinkStatus {
  if (status === undefined) return IntercoopLinkStatus.PROPOSED;
  return BLOCKCHAIN_STATUS_TO_DOMAIN[status] ?? IntercoopLinkStatus.PROPOSED;
}

/**
 * Доменная сущность федеративной связи (ребра) `intercoop_links`.
 *
 * Агрегирует форкоустойчивые данные таблицы `intercoop::links` в цепи COOPOS
 * и off-chain атрибуты (URL узла партнёра, read-only RPC, метаданные
 * организации и состояние аттестации/недоступности).
 */
export class IntercoopLinkDomainEntity
  extends BaseDomainEntity<IIntercoopLinkDatabaseData>
  implements IBlockchainSynchronizable, Partial<IIntercoopLinkBlockchainData>
{
  private static readonly primary_key = 'edge_key';
  private static readonly sync_key = 'edge_key';

  public status: IntercoopLinkStatus;
  public link_id?: string;
  public coopname?: string;
  public edge_key?: string;
  public peer_chain_id?: string;
  public peer_account?: string;
  public blockchain_status?: number;
  public manifest_mode?: IntercoopManifestMode;
  public manifest_hash?: string;
  public protocol_min?: number;
  public protocol_max?: number;
  public outbound_balance?: string;
  public inbound_balance?: string;
  public open_balance_limit?: string;
  public decayed_clearing_vol?: string;
  public decay_updated_at?: string | null;
  public ledger_chain_hash?: string;
  public ledger_seq?: string;
  public last_reconcile_hash?: string;
  public last_reconcile_at?: string | null;
  public enabled_apps?: string[];

  // Off-chain атрибуты ребра
  public endpoint_url?: string | null;
  public peer_rpc_url?: string | null;
  public degraded_reason?: string | null;
  public peer_org_meta?: WellKnownOrganizationMeta | null;
  public last_attested_at?: Date | null;
  public unreachable_since?: Date | null;

  constructor(databaseData: IIntercoopLinkDatabaseData, blockchainData?: IIntercoopLinkBlockchainData) {
    super(databaseData, IntercoopLinkStatus.PROPOSED);

    this.endpoint_url = databaseData.endpoint_url ?? null;
    this.peer_rpc_url = databaseData.peer_rpc_url ?? null;
    this.degraded_reason = databaseData.degraded_reason ?? null;
    this.peer_org_meta = databaseData.peer_org_meta ?? null;
    this.last_attested_at = databaseData.last_attested_at ?? null;
    this.unreachable_since = databaseData.unreachable_since ?? null;
    this.status = blockchainData ? mapBlockchainLinkStatus(blockchainData.blockchain_status) : databaseData.status;

    if (blockchainData) {
      this.applyBlockchainFields(blockchainData);
    }
  }

  public static getPrimaryKey(): string {
    return IntercoopLinkDomainEntity.primary_key;
  }

  public static getSyncKey(): string {
    return IntercoopLinkDomainEntity.sync_key;
  }

  getPrimaryKey(): string {
    return IntercoopLinkDomainEntity.primary_key;
  }

  getSyncKey(): string {
    return IntercoopLinkDomainEntity.sync_key;
  }

  getBlockNum(): number | undefined {
    return this.block_num;
  }

  updateFromBlockchain(blockchainData: IIntercoopLinkBlockchainData, blockNum: number, present = true): void {
    this.applyBlockchainFields(blockchainData);
    this.status = mapBlockchainLinkStatus(blockchainData.blockchain_status);
    this.block_num = blockNum;
    this.present = present;
  }

  private applyBlockchainFields(data: IIntercoopLinkBlockchainData): void {
    this.link_id = String(data.link_id);
    this.coopname = String(data.coopname);
    this.edge_key = String(data.edge_key).toLowerCase();
    this.peer_chain_id = String(data.peer_chain_id).toLowerCase();
    this.peer_account = String(data.peer_account).toLowerCase();
    this.blockchain_status = Number(data.blockchain_status);
    this.manifest_mode = data.manifest_mode ?? IntercoopManifestMode.ANO_SIGNED;
    this.manifest_hash = String(data.manifest_hash).toLowerCase();
    this.protocol_min = Number(data.protocol_min);
    this.protocol_max = Number(data.protocol_max);
    this.outbound_balance = String(data.outbound_balance);
    this.inbound_balance = String(data.inbound_balance);
    this.open_balance_limit = String(data.open_balance_limit);
    this.decayed_clearing_vol = String(data.decayed_clearing_vol);
    this.decay_updated_at = data.decay_updated_at ?? null;
    this.ledger_chain_hash = String(data.ledger_chain_hash).toLowerCase();
    this.ledger_seq = String(data.ledger_seq);
    this.last_reconcile_hash = String(data.last_reconcile_hash).toLowerCase();
    this.last_reconcile_at = data.last_reconcile_at ?? null;
    this.enabled_apps = Array.isArray(data.enabled_apps) ? data.enabled_apps.map((a) => String(a)) : [];
  }
}
