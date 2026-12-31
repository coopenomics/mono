import { pickDefined } from '@coopenomics/extension-kit';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import type {
  IIntercoopLinkBlockchainData,
  IIntercoopLinkDatabaseData,
} from '~/domain/intercoop/interfaces/intercoop-link.interface';
import { IntercoopLinkRecord } from '../records/intercoop-link.record';

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function toDateOrNull(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Маппер между Kysely-записью `IntercoopLinkRecord` и доменной сущностью `IntercoopLinkDomainEntity`. */
export class IntercoopLinkMapper {
  static toDomain(record: IntercoopLinkRecord): IntercoopLinkDomainEntity {
    const databaseData: IIntercoopLinkDatabaseData = {
      _id: record._id,
      block_num: record.block_num,
      present: record.present,
      status: record.status,
      _created_at: record._created_at,
      _updated_at: record._updated_at,
      endpoint_url: record.endpoint_url ?? null,
      peer_rpc_url: record.peer_rpc_url ?? null,
      degraded_reason: record.degraded_reason ?? null,
      peer_org_meta: record.peer_org_meta ?? null,
      last_attested_at: toDateOrNull(record.last_attested_at),
      unreachable_since: toDateOrNull(record.unreachable_since),
    };

    const blockchainData: IIntercoopLinkBlockchainData = {
      link_id: String(record.link_id),
      coopname: record.coopname,
      edge_key: record.edge_key,
      peer_chain_id: record.peer_chain_id,
      peer_account: record.peer_account,
      blockchain_status: Number(record.blockchain_status),
      manifest_mode: record.manifest_mode,
      manifest_hash: record.manifest_hash,
      protocol_min: Number(record.protocol_min),
      protocol_max: Number(record.protocol_max),
      outbound_balance: record.outbound_balance,
      inbound_balance: record.inbound_balance,
      open_balance_limit: record.open_balance_limit,
      decayed_clearing_vol: String(record.decayed_clearing_vol),
      decay_updated_at: toIsoOrNull(record.decay_updated_at),
      ledger_chain_hash: record.ledger_chain_hash,
      ledger_seq: String(record.ledger_seq),
      last_reconcile_hash: record.last_reconcile_hash,
      last_reconcile_at: toIsoOrNull(record.last_reconcile_at),
      enabled_apps: Array.isArray(record.enabled_apps) ? record.enabled_apps : [],
    };

    return new IntercoopLinkDomainEntity(databaseData, blockchainData);
  }

  static toEntity(domain: Partial<IntercoopLinkDomainEntity>): Partial<IntercoopLinkRecord> {
    const entity: Partial<IntercoopLinkRecord> = {
      _id: domain._id,
      block_num: domain.block_num,
      present: domain.present,
      status: domain.status,
      _created_at: domain._created_at,
      _updated_at: domain._updated_at,
    };

    Object.assign(
      entity,
      pickDefined(domain, [
        'link_id',
        'coopname',
        'edge_key',
        'peer_chain_id',
        'peer_account',
        'manifest_mode',
        'manifest_hash',
        'outbound_balance',
        'inbound_balance',
        'open_balance_limit',
        'decayed_clearing_vol',
        'ledger_chain_hash',
        'ledger_seq',
        'last_reconcile_hash',
        'enabled_apps',
        'endpoint_url',
        'peer_rpc_url',
        'degraded_reason',
        'peer_org_meta',
      ]),
    );

    if (domain.blockchain_status !== undefined) entity.blockchain_status = Number(domain.blockchain_status);
    if (domain.protocol_min !== undefined) entity.protocol_min = Number(domain.protocol_min);
    if (domain.protocol_max !== undefined) entity.protocol_max = Number(domain.protocol_max);
    if (domain.decay_updated_at !== undefined) entity.decay_updated_at = toDateOrNull(domain.decay_updated_at);
    if (domain.last_reconcile_at !== undefined) entity.last_reconcile_at = toDateOrNull(domain.last_reconcile_at);
    if (domain.last_attested_at !== undefined) entity.last_attested_at = toDateOrNull(domain.last_attested_at);
    if (domain.unreachable_since !== undefined) entity.unreachable_since = toDateOrNull(domain.unreachable_since);

    return entity;
  }
}
