export {
  IntercoopChangeOp,
  IntercoopDocumentFormatVersion,
  IntercoopLinkStatus,
  IntercoopManifestMode,
  IntercoopObligationDirection,
} from '@coopenomics/intercoop';

/** Роль текущего узла в записи двухфазного каскадного резерва `intercoop_holds`. */
export enum IntercoopHoldRole {
  INITIATOR = 'initiator',
  TRANSIT = 'transit',
  TARGET = 'target',
}

/** Жизненный цикл записи двухфазного каскадного резерва `intercoop_holds`. */
export enum IntercoopHoldStatus {
  RESERVED = 'reserved',
  COMMITTED = 'committed',
  RELEASED = 'released',
  EXPIRED = 'expired',
  COMPENSATED = 'compensated',
}

/** Статус расчётного периода и Акта сверки в `intercoop_reconciliations`. */
export enum IntercoopReconciliationStatus {
  OPEN = 'open',
  PENDING_SIGN = 'pending_sign',
  RECONCILED = 'reconciled',
  SETTLED = 'settled',
  MISMATCH = 'mismatch',
}
