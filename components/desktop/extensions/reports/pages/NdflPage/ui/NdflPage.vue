<template lang="pug">
.ndfl-page
  PageHint(storage-key='reports:ndfl:banner-dismissed')
    | {{ $t('reports.ndflPage.bannerLine1') }}
    | {{ $t('reports.ndflPage.bannerLine2') }}
    | {{ $t('reports.ndflPage.bannerLine3') }}
    | {{ $t('reports.ndflPage.bannerLine4') }}
    | {{ $t('reports.ndflPage.bannerLine5') }}
    | {{ $t('reports.ndflPage.bannerLine6') }}

  .ndfl-page__stats
    WalletCard(
      program='wallet'
      icon='account_balance'
      :title='$t("reports.ndflPage.toPayTitle")'
      :subtitle='$t("reports.ndflPage.toPaySubtitle")'
      :balance='availableParts.amount'
      :symbol='availableParts.symbol'
      :loading='stateFirstLoad'
    )
      template(#actions v-if='canPayTax')
        span.ndfl-page__pay-wrap
          BaseButton(
            :variant='availableAmount > 0 ? "primary" : "secondary"'
            size='sm'
            :disabled='stateLoading || availableAmount <= 0'
            @click='openPayDialog'
          ) {{ $t('reports.ndflPage.sendToPayLabel') }}
          q-tooltip(v-if='!stateLoading && availableAmount <= 0')
            | {{ $t('reports.ndflPage.noTaxToPayHint') }}

    WalletCard(
      program='wallet'
      icon='schedule'
      :title='$t("reports.ndflPage.inPaymentTitle")'
      :subtitle='$t("reports.ndflPage.inPaymentSubtitle")'
      :balance='inPaymentParts.amount'
      :symbol='inPaymentParts.symbol'
      :loading='stateFirstLoad'
    )

    WalletCard(
      program='wallet'
      icon='receipt_long'
      :title='$t("reports.ndflPage.totalWithheldTitle")'
      :subtitle='$t("reports.ndflPage.totalWithheldSubtitle")'
      :balance='withheldParts.amount'
      :symbol='withheldParts.symbol'
      :loading='stateFirstLoad'
    )

  BaseTable(
    v-if='paymentsFirstLoad || payments.length'
    :columns='columns'
    :rows='payments'
    row-key='hash'
    :loading='paymentsFirstLoad'
    :skeleton-rows='4'
    min-width='700px'
    clickable-rows
    @row-click='openPayment'
  )
    template(#cell-created_at='{ row }')
      span.ndfl-page__date {{ formatDateTime(row.created_at) }}
    template(#cell-period='{ row }')
      span.ndfl-page__period {{ periodLabel(row) }}
    template(#cell-status='{ row }')
      BaseBadge(:variant='statusVariant(row.status)') {{ statusLabel(row.status) }}
    template(#cell-completed_at='{ row }')
      span.ndfl-page__date {{ formatDateTime(row.completed_at) }}
    template(#cell-amount='{ row }')
      span.ndfl-page__amount {{ formatAmount(row.amount) }}

  .ndfl-page__more(v-if='hasMore')
    BaseButton(
      variant='secondary'
      size='sm'
      :loading='paymentsLoading'
      @click='loadMore'
    ) {{ $t('reports.ndflPage.loadMoreLabel') }}

  EmptyState(
    v-if='!paymentsFirstLoad && !payments.length',
    :title='$t("reports.ndflPage.emptyTitle")',
    :body='$t("reports.ndflPage.emptyBody")'
  )
    template(#icon)
      q-icon(name='account_balance', size='22px')

  //- Подробности перечисления НДФЛ в правой панели.
  DetailsDrawer(
    :model-value='!!selectedPayment'
    :title='selectedPayment ? periodLabel(selectedPayment) : ""'
    :width='640'
    @update:model-value='(open) => { if (!open) selectedHash = null }'
  )
    template(v-if='selectedPayment')
      BaseCard(variant='flat')
        .ndfl-drawer__hero
          .ndfl-drawer__hero-info
            BaseBadge(:variant='statusVariant(selectedPayment.status)') {{ statusLabel(selectedPayment.status) }}
            .ndfl-drawer__hero-meta
              span {{ $t('reports.ndflPage.column.sentAt') }}: {{ formatDateTime(selectedPayment.created_at) }}
              template(v-if='selectedPayment.completed_at')
                span ·
                span {{ $t('reports.ndflPage.column.paidAt') }}: {{ formatDateTime(selectedPayment.completed_at) }}
          .ndfl-drawer__hero-money
            .ndfl-drawer__eyebrow {{ $t('reports.ndflPage.column.amount') }}
            .ndfl-drawer__amount {{ formatAmount(selectedPayment.amount) }}

      .banner.banner--neg.q-mt-md(v-if='selectedPayment.message')
        .banner__icon
          q-icon(name='block', size='sm')
        .banner__body
          .t-sm.t-muted {{ $t('reports.ndflPage.cashierFailedLabel') }}
          div {{ selectedPayment.message }}

      section.ndfl-drawer__section
        DataRow(
          align='vertical'
          :label='$t("reports.ndflPage.paymentPurposeLabel")'
          :value='selectedPayment.memo'
          copyable
        )
        DataRow(
          v-if='selectedPayment.recipient_name'
          align='spread'
          :label='$t("reports.ndflPage.recipientLabel")'
          :value='selectedPayment.recipient_name'
          copyable
        )
        DataRow(
          v-for='requisite in selectedPayment.requisite_rows || []'
          :key='requisite.label'
          align='spread'
          :label='requisite.label'
          :value='requisite.value'
          copyable
          mono
        )

      section.ndfl-drawer__section
        AttachPaymentProofPanel(:payment-hash='selectedPayment.hash', readonly)

  BaseDialog(v-model='payDialogOpen', :title='$t("reports.ndflPage.payDialogTitle")', size='sm')
    p.ndfl-page__dialog-hint
      | {{ $t('reports.ndflPage.payDialogHintLine1') }}
      | {{ $t('reports.ndflPage.payDialogHintLine2') }}
      | {{ $t('reports.ndflPage.payDialogHintLine3', { available: availableDisplay }) }}
    AmountInput(
      v-model='draftAmount',
      :label='$t("reports.ndflPage.amountLabel")',
      symbol='₽',
      :precision='2',
      :min='0',
      :max='availableAmount',
      :disabled='paying'
    )
    template(#footer)
      BaseButton(variant='ghost', :disabled='paying', @click='payDialogOpen = false') {{ $t('common.action.cancel') }}
      BaseButton(
        variant='primary',
        :loading='paying',
        :disabled='!canPay',
        @click='onPay'
      ) {{ $t('common.action.submit') }}
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { NDFL_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live';
import { useReportsRights } from 'app/extensions/reports/shared/lib/rights';
import { uiLocale } from 'src/shared/i18n';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { BaseBadge, BaseButton, BaseCard, BaseDialog, BaseTable, EmptyState } from '@coopenomics/ui-kit';
import type { BaseTableColumn } from '@coopenomics/ui-kit';
import { AmountInput, DataRow, DetailsDrawer, PageHint, WalletCard } from 'src/shared/ui/domain';
import { useFirstLoad } from 'src/shared/lib/composables';
import { AttachPaymentProofPanel } from 'src/features/Payment/AttachPaymentProof';
import { formatAsset2Digits, splitAsset2Digits } from 'src/shared/lib/utils';
import { paymentStatusLabel, paymentStatusVariant } from 'src/shared/lib/payment';
import {
  getWithheldTaxPayments,
  getWithheldTaxState,
  payWithheldTax,
  type IWithheldTaxPayment,
} from './ndfl-api';
import { t } from '../../../i18n';

/**
 * Стол бухгалтера → «НДФЛ»: долг перед бюджетом и история его погашения.
 *
 * Раздел отдельный, потому что перечисление налога не принадлежит ни одному
 * реестру стола: это не проводка, не кошелёк и не форма отчётности, а
 * обязанность налогового агента, у которой свой жизненный цикл — удержали,
 * отправили кассиру, он заплатил и приложил чек. Расчётный период у платежа
 * тот же, что у уведомления об исчисленных суммах, поэтому связь с календарём
 * читается прямо из строки.
 */

const PAGE_LIMIT = 20;

const stateLoading = ref(true);
const stateFirstLoad = useFirstLoad(stateLoading);
const paymentsLoading = ref(true);
const paymentsFirstLoad = useFirstLoad(paymentsLoading);
const paying = ref(false);
const payDialogOpen = ref(false);

const withheld = ref('');
const inPayment = ref('');
const available = ref('');
const draftAmount = ref(0);

const payments = ref<IWithheldTaxPayment[]>([]);
const currentPage = ref(1);
const totalPages = ref(1);
const selectedHash = ref<string | null>(null);
const selectedPayment = computed(() =>
  payments.value.find((p) => p.hash === selectedHash.value) ?? null,
);

const columns: BaseTableColumn<IWithheldTaxPayment>[] = [
  { key: 'created_at', label: t('reports.ndflPage.column.sentAt'), width: '155px', nowrap: true },
  { key: 'period', label: t('reports.ndflPage.column.period') },
  { key: 'status', label: t('reports.ndflPage.column.status'), width: '140px', nowrap: true },
  { key: 'completed_at', label: t('reports.ndflPage.column.paidAt'), width: '155px', nowrap: true },
  { key: 'amount', label: t('reports.ndflPage.column.amount'), align: 'right', numeric: true, nowrap: true, width: '150px' },
];

function assetToNumber(asset: string): number {
  const parsed = Number.parseFloat((asset || '').split(' ')[0] ?? '0');
  return Number.isFinite(parsed) ? parsed : 0;
}

const availableDisplay = computed(() => formatAsset2Digits(available.value || '0.0000 RUB'));
const availableParts = computed(() => splitAsset2Digits(available.value || '0.0000 RUB'));
const inPaymentParts = computed(() => splitAsset2Digits(inPayment.value || '0.0000 RUB'));
const withheldParts = computed(() => splitAsset2Digits(withheld.value || '0.0000 RUB'));
const availableAmount = computed(() => assetToNumber(available.value));
const canPay = computed(
  () => draftAmount.value > 0 && draftAmount.value <= availableAmount.value,
);

const hasMore = computed(() => currentPage.value < totalPages.value);

function formatAmount(asset?: string | null): string {
  if (!asset) return '—';
  return formatAsset2Digits(asset);
}

// Даты приходят скаляром DateTime — в типах SDK это unknown, нормализуем здесь
function formatDateTime(value?: unknown): string {
  if (!value) return '—';
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(uiLocale(), { dateStyle: 'short', timeStyle: 'short' });
}

/** «Август · 1–22» плюс год: два периода одного месяца иначе не различить. */
function periodLabel(row: IWithheldTaxPayment): string {
  return `${row.report_period_label} · ${row.report_year}`;
}

function statusLabel(status: string): string {
  return paymentStatusLabel(status);
}

function statusVariant(status: string) {
  return paymentStatusVariant(status);
}

function openPayment(row: IWithheldTaxPayment): void {
  selectedHash.value = row.hash;
}

async function loadState(): Promise<void> {
  stateLoading.value = true;
  try {
    const state = await getWithheldTaxState();
    withheld.value = state.withheld;
    inPayment.value = state.in_payment;
    available.value = state.available;
  } catch (e) {
    FailAlert(e, t('reports.ndflPage.loadWithheldError'));
  } finally {
    stateLoading.value = false;
  }
}

async function loadPayments(page = 1): Promise<void> {
  paymentsLoading.value = true;
  try {
    const result = await getWithheldTaxPayments(page, PAGE_LIMIT);
    const incoming = result.items ?? [];
    payments.value = page === 1 ? incoming : [...payments.value, ...incoming];
    currentPage.value = result.currentPage ?? page;
    totalPages.value = result.totalPages ?? 1;
  } catch (e) {
    FailAlert(e, t('reports.ndflPage.loadPaymentsError'));
  } finally {
    paymentsLoading.value = false;
  }
}

function loadMore(): void {
  if (paymentsLoading.value || !hasMore.value) return;
  void loadPayments(currentPage.value + 1);
}

const { canPayTax } = useReportsRights();

function openPayDialog(): void {
  // Платят обычно всё накопленное — предзаполняем, но оставляем правку:
  // часть суммы может относиться к следующему сроку перечисления.
  draftAmount.value = availableAmount.value;
  payDialogOpen.value = true;
}

async function onPay(): Promise<void> {
  paying.value = true;
  try {
    const paid = await payWithheldTax({ amount: Number(draftAmount.value) });
    payDialogOpen.value = false;
    SuccessAlert(t('reports.ndflPage.sendSuccess', { amount: formatAsset2Digits(paid) }));
    await Promise.all([loadState(), loadPayments(1)]);
  } catch (e) {
    FailAlert(e, t('reports.ndflPage.sendError'));
  } finally {
    paying.value = false;
  }
}

onMounted(() => {
  void loadState();
  void loadPayments(1);
});

// Удержанный НДФЛ живёт по ленте: заявка на перечисление, остаток кошелька и
// оплата кассиром; новые заявки встают сверху первой страницы.
useLiveReload(NDFL_LIVE_TABLES, () => Promise.all([loadState(), loadPayments(1)]));
</script>

<style lang="scss" scoped>
.ndfl-page {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}

.ndfl-page__stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--p-4);

  @media (max-width: 1024px) {
    grid-template-columns: 1fr;
  }
}

.ndfl-page__pay-wrap {
  display: inline-flex;
}

.ndfl-page__section-title {
  margin: var(--p-2) 0 0;
  font-size: var(--p-fs-h3, 15px);
  line-height: var(--p-lh-h3, 1.3);
  font-weight: 600;
  color: var(--p-ink);
}

.ndfl-page__date {
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.ndfl-page__period {
  font-weight: 500;
  color: var(--p-ink);
}

.ndfl-page__amount {
  font-weight: 600;
  color: var(--p-ink);
}

.ndfl-page__more {
  display: flex;
  justify-content: center;
}

.ndfl-drawer__hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-5);
  flex-wrap: wrap;
}

.ndfl-drawer__hero-info {
  flex: 1 1 220px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--p-2);
}

.ndfl-drawer__hero-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-2);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.ndfl-drawer__hero-money {
  text-align: right;
  flex: none;
}

.ndfl-drawer__eyebrow {
  font-size: var(--p-fs-eyebrow);
  color: var(--p-ink-3);
  margin-bottom: var(--p-1);
}

.ndfl-drawer__amount {
  font-size: var(--p-fs-h1);
  line-height: var(--p-lh-h1);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.ndfl-drawer__section {
  margin-top: var(--p-5);
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.ndfl-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-4);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md, 12px);
  background: var(--p-surface);
  padding: var(--p-5) var(--p-6);
}

.ndfl-card__label {
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
  margin-bottom: var(--p-1);
}

.ndfl-card__caption {
  margin-top: var(--p-1);
  color: var(--p-ink-3);
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body-sm, 1.5);
}

.ndfl-card__value {
  display: flex;
  align-items: baseline;
  gap: var(--p-1);
  color: var(--p-ink);
}

.ndfl-card__amount {
  font-size: var(--p-fs-h1, 24px);
  line-height: var(--p-lh-h1, 1.2);
  letter-spacing: var(--p-ls-h1, -0.018em);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum' 1;
}

.ndfl-card__action {
  flex-shrink: 0;
}

.ndfl-page__dialog-hint {
  margin: 0;
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body-sm, 1.5);
}

.ndfl-details {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding: var(--p-3) 0;
}

.table-scroll {
  overflow-x: auto;
}

/* Глобальный канон форсит .table{min-width:0!important} — без !important
   колонки схлопываются уже контента и текст рвётся посимвольно в столбик. */
.table {
  table-layout: fixed !important;
  min-width: 900px !important;
}

@media (max-width: 599px) {
  .ndfl-card {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
