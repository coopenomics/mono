import { Inject, Injectable } from '@nestjs/common';
import { oneOf, type TableStore } from '@coopenomics/extension-kit';
import {
  BaseChainRepository,
  ChainVersioningService,
  type IBlockchainSyncRepository,
} from '@coopenomics/extension-kit/sync';
import { IntercoopContract } from 'cooptypes';
import { IntercoopLinkDomainEntity } from '~/domain/intercoop/entities/intercoop-link.entity';
import { IntercoopLinkStatus } from '~/domain/intercoop/enums/intercoop.enums';
import type {
  IIntercoopLinkBlockchainData,
  IIntercoopLinkDatabaseData,
  IIntercoopLinkOffchainMeta,
} from '~/domain/intercoop/interfaces/intercoop-link.interface';
import {
  IntercoopLinkAbsentResult,
  type IntercoopLinkRepository,
} from '~/domain/intercoop/repositories/intercoop-link.repository';
import { CORE_INTERCOOP_LINK_STORE } from '../intercoop-stores';
import { IntercoopLinkMapper } from '../mappers/intercoop-link.mapper';
import { IntercoopLinkRecord } from '../records/intercoop-link.record';

/**
 * Форкоустойчивое Kysely-хранилище проекции `intercoop_links`.
 * Наследует `BaseChainRepository` — автоматически ведёт `entity_versions`
 * и архив форков `invalidated_entities`.
 */
@Injectable()
export class IntercoopLinkKyselyRepository
  extends BaseChainRepository<IntercoopLinkDomainEntity, IntercoopLinkRecord>
  implements IntercoopLinkRepository, IBlockchainSyncRepository<IntercoopLinkDomainEntity>
{
  constructor(
    @Inject(CORE_INTERCOOP_LINK_STORE) repository: TableStore<IntercoopLinkRecord>,
    @Inject(ChainVersioningService) versioning: ChainVersioningService,
  ) {
    super(repository, versioning);
  }

  protected getMapper() {
    return {
      toDomain: IntercoopLinkMapper.toDomain,
      toEntity: IntercoopLinkMapper.toEntity,
    };
  }

  protected createDomainEntity(
    databaseData: IIntercoopLinkDatabaseData,
    blockchainData: IIntercoopLinkBlockchainData,
  ): IntercoopLinkDomainEntity {
    return new IntercoopLinkDomainEntity(databaseData, blockchainData);
  }

  protected getSyncKey(): string {
    return IntercoopLinkDomainEntity.getSyncKey();
  }

  async findByEdgeKey(edgeKey: string): Promise<IntercoopLinkDomainEntity | null> {
    const record = await this.repository.findOne({ edge_key: edgeKey.toLowerCase() });
    return record ? IntercoopLinkMapper.toDomain(record) : null;
  }

  async findByPeer(peerChainId: string, peerAccount: string): Promise<IntercoopLinkDomainEntity | null> {
    const record = await this.repository.findOne({
      peer_chain_id: peerChainId.toLowerCase(),
      peer_account: peerAccount.toLowerCase(),
    });
    return record ? IntercoopLinkMapper.toDomain(record) : null;
  }

  async findAllByCoopname(coopname: string): Promise<IntercoopLinkDomainEntity[]> {
    const records = await this.repository.find({ coopname });
    return records.map(IntercoopLinkMapper.toDomain);
  }

  async findByStatuses(coopname: string, statuses: IntercoopLinkStatus[]): Promise<IntercoopLinkDomainEntity[]> {
    if (statuses.length === 0) return [];
    const records = await this.repository.find({
      coopname,
      status: oneOf(statuses),
    });
    return records.map(IntercoopLinkMapper.toDomain);
  }

  async updateOffchainMeta(edgeKey: string, meta: Partial<IIntercoopLinkOffchainMeta>): Promise<void> {
    const patch: Partial<IntercoopLinkRecord> = {};
    if (meta.endpoint_url !== undefined) patch.endpoint_url = meta.endpoint_url;
    if (meta.peer_rpc_url !== undefined) patch.peer_rpc_url = meta.peer_rpc_url;
    if (meta.degraded_reason !== undefined) patch.degraded_reason = meta.degraded_reason;
    if (meta.peer_org_meta !== undefined) patch.peer_org_meta = meta.peer_org_meta;
    if (meta.last_attested_at !== undefined) patch.last_attested_at = meta.last_attested_at;
    if (meta.unreachable_since !== undefined) patch.unreachable_since = meta.unreachable_since;
    if (Object.keys(patch).length === 0) return;

    await this.repository.update({ edge_key: edgeKey.toLowerCase() }, patch);
  }

  async markAbsentByLinkId(
    coopname: string,
    linkId: string,
    blockNum: number,
  ): Promise<IntercoopLinkAbsentResult> {
    const record = await this.repository.findOne({ coopname, link_id: linkId });
    if (!record) return IntercoopLinkAbsentResult.NOT_FOUND;

    const entity = IntercoopLinkMapper.toDomain(record);
    const currentBlockNum = entity.getBlockNum();
    if (currentBlockNum != null && blockNum < currentBlockNum) {
      return IntercoopLinkAbsentResult.STALE;
    }

    entity.present = false;
    entity.block_num = blockNum;
    entity.status = IntercoopLinkStatus.CLOSED;
    entity.blockchain_status = IntercoopContract.LinkStatus.CLOSED;
    await this.update(entity);
    return IntercoopLinkAbsentResult.UPDATED;
  }
}
