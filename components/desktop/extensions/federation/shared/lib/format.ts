import { Zeus } from '@coopenomics/sdk';
import type { BaseBadgeVariant } from '@coopenomics/ui-kit';
import { t } from '../../i18n';

const LINK_STATUS_VARIANT: Record<Zeus.IntercoopLinkStatus, BaseBadgeVariant> = {
  [Zeus.IntercoopLinkStatus.PROPOSED]: 'info',
  [Zeus.IntercoopLinkStatus.ACTIVE]: 'pos',
  [Zeus.IntercoopLinkStatus.DEGRADED]: 'warn',
  [Zeus.IntercoopLinkStatus.PAUSED]: 'neutral',
  [Zeus.IntercoopLinkStatus.SUSPENDED]: 'neg',
  [Zeus.IntercoopLinkStatus.CLOSED]: 'neutral',
};

const RECONCILIATION_STATUS_VARIANT: Record<Zeus.IntercoopReconciliationStatus, BaseBadgeVariant> = {
  [Zeus.IntercoopReconciliationStatus.OPEN]: 'info',
  [Zeus.IntercoopReconciliationStatus.PENDING_SIGN]: 'warn',
  [Zeus.IntercoopReconciliationStatus.RECONCILED]: 'pos',
  [Zeus.IntercoopReconciliationStatus.SETTLED]: 'pos',
  [Zeus.IntercoopReconciliationStatus.MISMATCH]: 'neg',
};

const DIRECTION_VARIANT: Record<Zeus.IntercoopObligationDirection, BaseBadgeVariant> = {
  [Zeus.IntercoopObligationDirection.OUTBOUND]: 'warn',
  [Zeus.IntercoopObligationDirection.INBOUND]: 'info',
};

export function linkStatusVariant(status: Zeus.IntercoopLinkStatus): BaseBadgeVariant {
  return LINK_STATUS_VARIANT[status] ?? 'neutral';
}

export function linkStatusLabel(status: Zeus.IntercoopLinkStatus): string {
  return t(`federation.status.link.${status}`);
}

export function reconciliationStatusVariant(
  status: Zeus.IntercoopReconciliationStatus,
): BaseBadgeVariant {
  return RECONCILIATION_STATUS_VARIANT[status] ?? 'neutral';
}

export function reconciliationStatusLabel(status: Zeus.IntercoopReconciliationStatus): string {
  return t(`federation.status.reconciliation.${status}`);
}

export function directionVariant(direction: Zeus.IntercoopObligationDirection): BaseBadgeVariant {
  return DIRECTION_VARIANT[direction] ?? 'neutral';
}

export function directionLabel(direction: Zeus.IntercoopObligationDirection): string {
  return t(`federation.status.direction.${direction}`);
}

export function manifestModeLabel(mode: Zeus.IntercoopManifestMode): string {
  return t(`federation.status.manifestMode.${mode}`);
}

export function limitModeLabel(mode: Zeus.IntercoopClearingLimitMode): string {
  return t(`federation.status.limitMode.${mode}`);
}

export function formatFederationDate(value?: unknown): string {
  if (value === null || value === undefined || value === '') return t('federation.common.none');
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

export function formatFederationDateTime(value?: unknown): string {
  if (value === null || value === undefined || value === '') return t('federation.common.none');
  const d = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${formatFederationDate(d)} ${hh}:${min}`;
}

export function formatLagSeconds(lag?: number | null): string {
  if (lag === null || lag === undefined) return t('federation.common.none');
  if (lag < 60) return t('federation.common.secondsShort', { n: lag });
  if (lag < 3600) return t('federation.common.minutesShort', { n: Math.round(lag / 60) });
  return t('federation.common.hoursShort', { n: Math.round(lag / 3600) });
}

export function shortHash(hash?: string | null): string {
  if (!hash) return t('federation.common.none');
  const trimmed = hash.trim();
  if (trimmed.length <= 16) return trimmed;
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-6)}`;
}

/**
 * Разбивает строковую сумму формата `"1200.5000 RUB"` на числовую часть и тикер
 * для отображения в `WalletCard`.
 */
export function splitAsset(asset?: string | null): { balance: string; symbol: string } {
  if (!asset) return { balance: '0.00', symbol: '' };
  const parts = asset.trim().split(/\s+/);
  if (parts.length === 1) return { balance: parts[0] || '0.00', symbol: '' };
  const amountNum = Number(parts[0]);
  const formatted = Number.isFinite(amountNum)
    ? amountNum.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
    : parts[0];
  return { balance: formatted, symbol: parts.slice(1).join(' ') };
}

export function currentPeriodId(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}
