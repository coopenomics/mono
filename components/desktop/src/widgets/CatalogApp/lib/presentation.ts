import { Zeus } from '@coopenomics/sdk';
import { t } from 'src/shared/i18n';
import { formatDateToLocalTimezone } from 'src/shared/lib/utils/dates/timezone';
import type { BaseBadgeVariant } from 'src/shared/ui/base/BaseBadge/BaseBadge.types';
import { type CatalogApp, awaitsFirstPayment, runsAfterCancel } from 'src/entities/CatalogApp';

/**
 * Подписи приложения каталога — одни на карточку витрины, страницу
 * приложения и список установленных: цена, пробный срок и состояние
 * подписки читаются везде одинаково.
 */

export const formatRub = (rub: number): string => new Intl.NumberFormat('ru-RU').format(rub);

export const formatDay = (iso?: string | null): string =>
  iso ? formatDateToLocalTimezone(iso, 'DD.MM.YYYY') : '—';

/** «360 ₽ в месяц» либо «Бесплатно» при нулевой цене. */
export function catalogAppPrice(app: Pick<CatalogApp, 'rubPerMonth'>): string {
  return app.rubPerMonth > 0
    ? t('catalogApp.price.perMonth', { amount: formatRub(app.rubPerMonth) })
    : t('catalogApp.price.free');
}

/** Действующая платная подписка: ждёт первого списания, подключена или выключена на узле. */
function activeState(app: CatalogApp): { label: string; variant: BaseBadgeVariant } {
  // Оплата вперёд: до первого списания приложение не ставится.
  if (awaitsFirstPayment(app.subscription)) return { label: t('catalogApp.state.awaitsPayment'), variant: 'warn' };
  return app.enabled
    ? { label: t('catalogApp.state.connected'), variant: 'pos' }
    : { label: t('catalogApp.state.disabled'), variant: 'warn' };
}

/** Отменённая подписка дорабатывает оплаченный период (29.11.2026): «Отменена · работает до …». */
function cancelledState(app: CatalogApp): { label: string; variant: BaseBadgeVariant } | null {
  const s = app.subscription;
  return s && runsAfterCancel(s)
    ? { label: t('catalogApp.state.cancelledUntil', { date: formatDay(s.expiresAt) }), variant: 'warn' }
    : null;
}

/**
 * Одна пометка состояния: ждёт согласия на права, пробный период до даты,
 * подключено, выключено, не оплачено. Без подписки пометки нет — витрина говорит ценой.
 */
export function catalogAppState(app: CatalogApp): { label: string; variant: BaseBadgeVariant } | null {
  const s = app.subscription;
  if (!s) return null;
  // Запрос новых прав ядра ждёт ответа председателя: это важнее срока подписки.
  if (app.rightsPending && s.status !== Zeus.ProviderAppSubscriptionStatus.EXPIRED) {
    return { label: t('catalogApp.state.awaitsConsent'), variant: 'warn' };
  }
  switch (s.status) {
    case Zeus.ProviderAppSubscriptionStatus.TRIAL:
      return app.enabled
        ? { label: t('catalogApp.state.trialUntil', { date: formatDay(s.trialEndsAt ?? s.expiresAt) }), variant: 'info' }
        : { label: t('catalogApp.state.disabled'), variant: 'warn' };
    case Zeus.ProviderAppSubscriptionStatus.ACTIVE:
      return activeState(app);
    case Zeus.ProviderAppSubscriptionStatus.EXPIRED:
      return { label: t('catalogApp.state.unpaid'), variant: 'neg' };
    case Zeus.ProviderAppSubscriptionStatus.CANCELLED:
      return cancelledState(app);
    default:
      return null;
  }
}
