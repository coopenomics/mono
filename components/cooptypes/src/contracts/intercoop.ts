import * as contractNames from '../common/names'
import * as Permissions from '../common/permissions'
import { Actors } from '../common'
import type * as Intercoop from '../interfaces/intercoop'

export { LinkStatus, ManifestMode, ObligationDirection } from '../interfaces/intercoop'
export * as Interfaces from '../interfaces/intercoop'

export const contractName = contractNames._intercoop

/**
 * Извлекает 64-битный первичный ключ строки `intercoop::links` из первых 8 байт
 * `edge_key` (little-endian) — совпадает с `Intercoop::edge_id_of` в C++ контракте.
 * Используется для O(1)-чтения строки через `get_table_rows` по первичному индексу.
 */
export function edgeIdOf(edgeKeyHex: string): string {
  const clean = edgeKeyHex.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(clean)) {
    throw new Error(`Invalid edge_key hex: expected 64 hex chars, got "${edgeKeyHex}"`)
  }
  let id = 0n
  for (let i = 0; i < 8; i++) {
    const byte = BigInt(Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16))
    id |= byte << BigInt(8 * i)
  }
  return id.toString()
}

export namespace Tables {
  export namespace Links {
    export const tableName = 'links' as const
    export const scope = Actors._coopname
    export type ILink = Intercoop.ILink
  }
}

export namespace Actions {
  export namespace ProposeLink {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'proposelink' as const
    export type IProposeLink = Intercoop.IProposeLink
  }

  export namespace CfmLink {
    export const authorizations = [{ permissions: [Permissions.active], actor: contractNames._soviet.production }] as const
    export const actionName = 'cfmlink' as const
    export type ICfmLink = Intercoop.ICfmLink
  }

  export namespace DecLink {
    export const authorizations = [{ permissions: [Permissions.active], actor: contractNames._soviet.production }] as const
    export const actionName = 'declink' as const
    export type IDecLink = Intercoop.IDecLink
  }

  export namespace EnableApp {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'enableapp' as const
    export type IEnableApp = Intercoop.IEnableApp
  }

  export namespace ProposePause {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'proposepause' as const
    export type IProposePause = Intercoop.IProposePause
  }

  export namespace CfmPause {
    export const authorizations = [{ permissions: [Permissions.active], actor: contractNames._soviet.production }] as const
    export const actionName = 'cfmpause' as const
    export type ICfmPause = Intercoop.ICfmPause
  }

  export namespace ProposeResume {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'proposeresume' as const
    export type IProposeResume = Intercoop.IProposeResume
  }

  export namespace CfmResume {
    export const authorizations = [{ permissions: [Permissions.active], actor: contractNames._soviet.production }] as const
    export const actionName = 'cfmresume' as const
    export type ICfmResume = Intercoop.ICfmResume
  }

  export namespace ProposeSusp {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'proposesusp' as const
    export type IProposeSusp = Intercoop.IProposeSusp
  }

  export namespace CfmSusp {
    export const authorizations = [{ permissions: [Permissions.active], actor: contractNames._soviet.production }] as const
    export const actionName = 'cfmsusp' as const
    export type ICfmSusp = Intercoop.ICfmSusp
  }

  export namespace DeclGov {
    export const authorizations = [{ permissions: [Permissions.active], actor: contractNames._soviet.production }] as const
    export const actionName = 'declgov' as const
    export type IDeclGov = Intercoop.IDeclGov
  }

  export namespace SetDegraded {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'setdegraded' as const
    export type ISetDegraded = Intercoop.ISetDegraded
  }

  export namespace CloseLink {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'closelink' as const
    export type ICloseLink = Intercoop.ICloseLink
  }

  export namespace RecordOblg {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'recordoblg' as const
    export type IRecordOblg = Intercoop.IRecordOblg
  }

  export namespace FundClearing {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'fundclearing' as const
    export type IFundClearing = Intercoop.IFundClearing
  }

  export namespace TickDecay {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'tickdecay' as const
    export type ITickDecay = Intercoop.ITickDecay
  }

  export namespace Reconcile {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'reconcile' as const
    export type IReconcile = Intercoop.IReconcile
  }

  export namespace Settle {
    export const authorizations = [{ permissions: [Permissions.active], actor: Actors._coopname }] as const
    export const actionName = 'settle' as const
    export type ISettle = Intercoop.ISettle
  }

  export namespace Cleanup {
    export const authorizations = [{ permissions: [Permissions.active], actor: contractNames._intercoop.production }] as const
    export const actionName = 'cleanup' as const
    export type ICleanup = Intercoop.ICleanup
  }
}
