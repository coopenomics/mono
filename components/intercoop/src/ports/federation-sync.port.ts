import type { IntercoopChangeOp, IntercoopLinkStatus, IntercoopNodeRef } from '../protocol/envelopes';

/**
 * Исходящий порт `FEDERATION_SYNC_PORT` (`federation.sync`, FR38).
 *
 * Позволяет приложению публиковать изменения публичных каталогов и статусов в
 * локальный журнал репликации `intercoop_changelog` (transactional outbox) и
 * узнавать перечень активных соседей с подключённым приложением.
 */

export interface PublishFederationChangeInput {
  /** Имя федеративного приложения (`eosio::name`). */
  app: string;
  entity_type: string;
  entity_key: string;
  op: IntercoopChangeOp;
  dto_version: string;
  /** Предметно-нейтральный полезный объект без анкетных ПДн пайщиков-физлиц. */
  payload: Record<string, unknown>;
  /** Необязательное он-чейн доказательство (блок, tx_id, хэш документа). */
  proof?: Record<string, unknown> | null;
}

export interface PublishFederationChangeResult {
  /** Присвоенный локальный `seq` (decimal bigint string). */
  seq: string;
  /** Хэш канонического `payload` (`sha256(JCS(payload))`). */
  payload_hash: string;
  created_at: string;
}

export interface ListFederationPeersInput {
  /** Фильтр по имени приложения; не задан — все прямые рёбра. */
  app?: string;
  /** Фильтр по статусам ребра; не задан — все статусы. */
  statuses?: IntercoopLinkStatus[];
}

export interface FederationPeerInfo {
  edge_key: string;
  peer: IntercoopNodeRef;
  status: IntercoopLinkStatus;
  enabled_apps: string[];
  protocol_min: number;
  protocol_max: number;
  /** Задержка синхронизации по этому ребру в секундах (если известна). */
  lag_seconds?: number;
}

export interface IFederationSyncPort {
  /** Опубликовать изменение в локальный `intercoop_changelog` для равной репликации по графу. */
  publishChange(input: PublishFederationChangeInput): Promise<PublishFederationChangeResult>;

  /** Получить список известных соседей федерации (опционально с фильтром по приложению/статусу). */
  listPeers(input?: ListFederationPeersInput): Promise<FederationPeerInfo[]>;
}

/** Имя удалённого порта в `REMOTE_PORTS` и `coopenomics.ports`. */
export const FEDERATION_SYNC_REMOTE_PORT = 'federation.sync' as const;

/** Методы удалённого порта `federation.sync`. */
export const FEDERATION_SYNC_PORT_METHODS = ['publishChange', 'listPeers'] as const;

/** DI-токен исходящего порта репликации и списка соседей федерации. */
export const FEDERATION_SYNC_PORT = Symbol.for('Intercoop.Port.Sync');
