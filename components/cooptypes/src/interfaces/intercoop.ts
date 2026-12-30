// Соответствует contracts/cpp/intercoop/intercoop.hpp и
// contracts/cpp/lib/domain/table_intercoop_links.hpp (Федерация v4.0, задача 99D-3).
import type { IChainDocument2 } from '../cooperative/document'

export type IName = string
export type IAsset = string
export type IChecksum256 = string
export type ITimePointSec = string

/** Статус федеративной связи (ребра) в таблице intercoop::links. */
export enum LinkStatus {
  PROPOSED = 0,
  ACTIVE = 1,
  DEGRADED = 2,
  PAUSED = 3,
  SUSPENDED = 4,
  CLOSED = 5,
}

/** Режим проверки манифеста совместимости контрактов на ребре. */
export enum ManifestMode {
  ANO_SIGNED = 0,
  PINNED_CUSTOM = 1,
}

/** Направление обязательства / банковского погашения по ребру. */
export enum ObligationDirection {
  OUTBOUND = 0,
  INBOUND = 1,
}

// ── Таблицы ────────────────────────────────────────────────────────────────

/**
 * Агрегатная запись активного ребра федерации (таблица `intercoop::links`,
 * scope = `coopname`, бюджет ≤ 500 байт RAM на ребро).
 */
export interface ILink {
  id: number | string
  edge_key: IChecksum256
  peer_chain_id: IChecksum256
  peer_account: IName
  status: LinkStatus | number
  manifest_mode: ManifestMode | number
  manifest_hash: IChecksum256
  protocol_min: number
  protocol_max: number
  outbound_balance: IAsset
  inbound_balance: IAsset
  open_balance_limit: IAsset
  decayed_clearing_vol: number | string
  decay_updated_at: ITimePointSec
  ledger_chain_hash: IChecksum256
  ledger_seq: number | string
  last_reconcile_hash: IChecksum256
  last_reconcile_at: ITimePointSec
  enabled_apps: IName[]
}

// ── Действия управления связью (p.ico.link) ────────────────────────────────

export interface IProposeLink {
  coopname: IName
  username: IName
  peer_chain_id: IChecksum256
  peer_account: IName
  manifest_mode: ManifestMode | number
  manifest_hash: IChecksum256
  protocol_min: number
  protocol_max: number
  open_balance_limit: IAsset
  statement: IChainDocument2
  endpoint_url: string
  peer_rpc_url: string
}

export interface ICfmLink {
  coopname: IName
  hash: IChecksum256
  authorization: IChainDocument2
}

export interface IDecLink {
  coopname: IName
  hash: IChecksum256
  reason: string
}

export interface IEnableApp {
  coopname: IName
  edge_key: IChecksum256
  app: IName
}

export interface IProposePause {
  coopname: IName
  username: IName
  edge_key: IChecksum256
  statement: IChainDocument2
}

export interface ICfmPause {
  coopname: IName
  hash: IChecksum256
  authorization: IChainDocument2
}

export interface IProposeResume {
  coopname: IName
  username: IName
  edge_key: IChecksum256
  statement: IChainDocument2
}

export interface ICfmResume {
  coopname: IName
  hash: IChecksum256
  authorization: IChainDocument2
}

export interface IProposeSusp {
  coopname: IName
  username: IName
  edge_key: IChecksum256
  statement: IChainDocument2
}

export interface ICfmSusp {
  coopname: IName
  hash: IChecksum256
  authorization: IChainDocument2
}

export interface IDeclGov {
  coopname: IName
  hash: IChecksum256
  reason: string
}

export interface ISetDegraded {
  coopname: IName
  edge_key: IChecksum256
  degraded: boolean
  reason_code: string
}

export interface ICloseLink {
  coopname: IName
  edge_key: IChecksum256
}

// ── Действия клиринга и взаимозачёта (p.ico.clear) ─────────────────────────

export interface IRecordOblg {
  coopname: IName
  edge_key: IChecksum256
  direction: ObligationDirection | number
  app: IName
  amount: IAsset
  op_ref: IChecksum256
  doc_hash: IChecksum256
  seq: number | string
  self_chain_id: IChecksum256
  expected_chain_hash: IChecksum256
}

export interface IFundClearing {
  coopname: IName
  edge_key: IChecksum256
  amount: IAsset
  process_hash: IChecksum256
}

export interface ITickDecay {
  coopname: IName
  edge_key: IChecksum256
}

export interface IReconcile {
  coopname: IName
  edge_key: IChecksum256
  expected_ledger_hash: IChecksum256
  reconcile_act_hash: IChecksum256
  reconcile_act: IChainDocument2
}

export interface ISettle {
  coopname: IName
  edge_key: IChecksum256
  direction: ObligationDirection | number
  amount: IAsset
  settlement_hash: IChecksum256
}

export interface ICleanup {}
