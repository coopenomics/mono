import { Injectable } from '@nestjs/common';
import { AbstractBlockchainDeltaMapper } from '@coopenomics/extension-kit/sync';
import { IntercoopManifestMode } from '@coopenomics/intercoop';
import { IntercoopContract } from 'cooptypes';
import { WinstonLoggerService } from '~/application/logger/logger-app.service';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import type { IIntercoopLinkBlockchainData } from '~/domain/intercoop/interfaces/intercoop-link.interface';
import type { IDelta } from '~/types/common';

function mapManifestMode(mode: number | string | undefined): IntercoopManifestMode {
  return Number(mode) === IntercoopContract.ManifestMode.PINNED_CUSTOM
    ? IntercoopManifestMode.PINNED_CUSTOM
    : IntercoopManifestMode.ANO_SIGNED;
}

function normalizeIsoTimestamp(value: string | undefined): string | null {
  if (!value || value.startsWith('1970-01-01T00:00:00')) return null;
  return value.endsWith('Z') ? value : `${value}Z`;
}

/**
 * Маппер дельт таблицы `intercoop::links` (COOPOS) в данные доменной сущности
 * `IntercoopLinkDomainEntity`.
 */
@Injectable()
export class IntercoopLinkDeltaMapper extends AbstractBlockchainDeltaMapper<
  IIntercoopLinkBlockchainData,
  IntercoopLinkDomainEntity
> {
  constructor(private readonly logger: WinstonLoggerService) {
    super();
    this.logger.setContext(IntercoopLinkDeltaMapper.name);
  }

  mapDeltaToBlockchainData(delta: IDelta): IIntercoopLinkBlockchainData | null {
    try {
      const value = delta.value as IntercoopContract.Tables.Links.ILink | undefined;
      if (!value || !value.edge_key) {
        this.logger.warn(`IntercoopLink delta has no value: table=${delta.table}, key=${delta.primary_key}`);
        return null;
      }

      return {
        link_id: String(value.id),
        coopname: String(delta.scope),
        edge_key: String(value.edge_key).toLowerCase(),
        peer_chain_id: String(value.peer_chain_id).toLowerCase(),
        peer_account: String(value.peer_account).toLowerCase(),
        blockchain_status: Number(value.status),
        manifest_mode: mapManifestMode(value.manifest_mode),
        manifest_hash: String(value.manifest_hash).toLowerCase(),
        protocol_min: Number(value.protocol_min),
        protocol_max: Number(value.protocol_max),
        outbound_balance: String(value.outbound_balance),
        inbound_balance: String(value.inbound_balance),
        open_balance_limit: String(value.open_balance_limit),
        decayed_clearing_vol: String(value.decayed_clearing_vol ?? '0'),
        decay_updated_at: normalizeIsoTimestamp(value.decay_updated_at),
        ledger_chain_hash: String(value.ledger_chain_hash).toLowerCase(),
        ledger_seq: String(value.ledger_seq ?? '0'),
        last_reconcile_hash: String(value.last_reconcile_hash).toLowerCase(),
        last_reconcile_at: normalizeIsoTimestamp(value.last_reconcile_at),
        enabled_apps: Array.isArray(value.enabled_apps) ? value.enabled_apps.map((app) => String(app)) : [],
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Error mapping intercoop::links delta: ${message}`);
      return null;
    }
  }

  extractSyncValue(delta: IDelta): string {
    const syncKey = this.extractSyncKey();
    const raw = (delta.value as Record<string, unknown> | undefined)?.[syncKey];
    if (!raw) {
      throw new Error(`Delta has no ${syncKey}: table=${delta.table}, key=${delta.primary_key}`);
    }
    return String(raw).toLowerCase();
  }

  extractSyncKey(): string {
    return IntercoopLinkDomainEntity.getSyncKey();
  }

  getSupportedContractNames(): string[] {
    return [IntercoopContract.contractName.production];
  }

  getSupportedTableNames(): string[] {
    return [IntercoopContract.Tables.Links.tableName];
  }
}
