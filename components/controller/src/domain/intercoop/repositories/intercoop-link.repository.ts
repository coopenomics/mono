import type { IBlockchainSyncRepository } from '@coopenomics/extension-kit/sync';
import type { IntercoopLinkDomainEntity } from '../entities/intercoop-link.entity';
import type { IntercoopLinkStatus } from '../enums/intercoop.enums';
import type { IIntercoopLinkOffchainMeta } from '../interfaces/intercoop-link.interface';

export enum IntercoopLinkAbsentResult {
  UPDATED = 'updated',
  STALE = 'stale',
  NOT_FOUND = 'not_found',
}

export const INTERCOOP_LINK_REPOSITORY = Symbol('IntercoopLinkRepository');

/**
 * Доменный порт форкоустойчивого хранилища федеративных связей (`intercoop_links`).
 */
export interface IntercoopLinkRepository extends IBlockchainSyncRepository<IntercoopLinkDomainEntity> {
  findByEdgeKey(edgeKey: string): Promise<IntercoopLinkDomainEntity | null>;
  findByPeer(peerChainId: string, peerAccount: string): Promise<IntercoopLinkDomainEntity | null>;
  findAllByCoopname(coopname: string): Promise<IntercoopLinkDomainEntity[]>;
  findByStatuses(coopname: string, statuses: IntercoopLinkStatus[]): Promise<IntercoopLinkDomainEntity[]>;
  /** Обновляет только off-chain атрибуты ребра (URL, RPC, причина degraded, отметки аттестации). */
  updateOffchainMeta(edgeKey: string, meta: Partial<IIntercoopLinkOffchainMeta>): Promise<void>;
  /**
   * Помечает запись удалённой из цепи (`intercoop::closelink` / `declink` стирает строку):
   * дельта удаления не содержит `edge_key`, поэтому ищем по области кооператива и `link_id`.
   */
  markAbsentByLinkId(coopname: string, linkId: string, blockNum: number): Promise<IntercoopLinkAbsentResult>;
}
