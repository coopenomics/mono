<template lang="pug">
q-page.unmatched-page
  PageHint(storage-key='cashier:sberpoll-unmatched:banner-dismissed')
    | {{ $t('cashier.sberpollUnmatchedPage.hint') }}

  PageTabs(
    :tabs='tabs',
    :active-key='activeTab',
    @select='(tab) => onTabChange(tab.key)'
  )
    template(#actions)
      BaseButton(
        v-if='canSync',
        variant='secondary',
        size='sm',
        :loading='syncing',
        @click='onTriggerSync'
      )
        q-icon(name='sync', size='16px')
        span.q-ml-xs {{ $t('cashier.sberpollUnmatchedPage.syncAction') }}

  BaseTable(
    v-if='firstLoad || items.length',
    :columns='columns',
    :rows='items',
    :row-key='(row) => row.id',
    :loading='firstLoad',
    :skeleton-rows='6',
    min-width='780px',
    clickable-rows,
    @row-click='openDrawer'
  )
    template(#cell-payer='{ row }')
      .unmatched-page__primary {{ row.payerName || $t('cashier.sberpollUnmatchedPage.unknownPayer') }}
      .unmatched-page__meta {{ row.payerInn ? $t('cashier.sberpollUnmatchedPage.innMeta', { inn: row.payerInn, date: formatDate(row.transactionDate) }) : formatDate(row.transactionDate) }}
    template(#cell-purpose='{ row }')
      .unmatched-page__purpose {{ row.paymentPurpose || '—' }}
      .unmatched-page__meta(v-if='row.extractedMarker')
        | {{ $t('cashier.sberpollUnmatchedPage.markerMeta', { marker: row.extractedMarker }) }}
    template(#cell-amount='{ row }')
      span.t-mono {{ formatAmount(row.amount, row.currency) }}
    template(#cell-reason='{ row }')
      | {{ reasonLabel(row.reasonCode) }}
    template(#cell-status='{ row }')
      BaseBadge(:variant='statusVariant[row.status]') {{ statusLabel(row.status) }}
    template(#footer)
      .unmatched-page__foot
        span {{ $t('cashier.sberpollUnmatchedPage.rangeSummary', { shown: items.length, total: totalCount }) }}
        BaseButton(
          v-if='hasMore',
          variant='secondary',
          size='sm',
          :loading='loading',
          @click='loadMore'
        ) {{ $t('cashier.sberpollUnmatchedPage.loadMore') }}

  EmptyState(
    v-else,
    :title='$t("cashier.sberpollUnmatchedPage.emptyTitle")',
    :body='$t("cashier.sberpollUnmatchedPage.emptyBody")'
  )
    template(#icon)
      q-icon(name='account_balance', size='48px')

  //- Правая панель подробностей и разбора поступления
  DetailsDrawer(
    v-model='drawerOpen',
    :title='$t("cashier.sberpollUnmatchedPage.drawerTitle")'
  )
    template(v-if='selected')
      .unmatched-drawer__hero
        .row.items-center.justify-between.q-mb-sm
          BaseBadge(:variant='statusVariant[selected.status]') {{ statusLabel(selected.status) }}
          span.unmatched-drawer__date {{ formatDateTime(selected.transactionDate) }}
        .unmatched-drawer__amount.t-mono {{ formatAmount(selected.amount, selected.currency) }}
        .unmatched-drawer__sub {{ reasonLabel(selected.reasonCode) }}

      .unmatched-drawer__section
        DataRow(align='spread', :label='$t("cashier.sberpollUnmatchedPage.field.operationId")', :value='selected.operationId', mono)
        DataRow(align='spread', :label='$t("cashier.sberpollUnmatchedPage.field.payer")', :value='selected.payerName || "—"')
        DataRow(align='spread', :label='$t("cashier.sberpollUnmatchedPage.field.inn")', :value='selected.payerInn || "—"', mono)
        DataRow(align='spread', :label='$t("cashier.sberpollUnmatchedPage.field.account")', :value='selected.accountNumber', mono)
        DataRow(
          v-if='selected.extractedMarker',
          align='spread',
          :label='$t("cashier.sberpollUnmatchedPage.field.marker")',
          :value='selected.extractedMarker',
          mono
        )
        DataRow(
          v-if='selected.resolvedBy',
          align='spread',
          :label='$t("cashier.sberpollUnmatchedPage.field.resolvedBy")',
          :value='selected.resolvedBy'
        )
        DataRow(
          v-if='selected.resolvedAt',
          align='spread',
          :label='$t("cashier.sberpollUnmatchedPage.field.resolvedAt")',
          :value='formatDateTime(selected.resolvedAt)'
        )

      .unmatched-drawer__section
        .unmatched-drawer__label {{ $t('cashier.sberpollUnmatchedPage.field.purpose') }}
        .unmatched-drawer__purpose {{ selected.paymentPurpose || '—' }}

      .unmatched-drawer__actions(v-if='canResolve && selected.status === Zeus.SberpollUnmatchedStatus.OPEN')
        BaseInput(
          v-model='linkPaymentHash',
          mono,
          :label='$t("cashier.sberpollUnmatchedPage.linkPaymentHashLabel")',
          :placeholder='$t("cashier.sberpollUnmatchedPage.linkPaymentHashPlaceholder")'
        )
        .row.q-gutter-sm.q-mt-sm
          BaseButton(
            variant='primary',
            :loading='resolving',
            :disabled='!linkPaymentHash.trim()',
            @click='onLinkPayment'
          ) {{ $t('cashier.sberpollUnmatchedPage.linkAction') }}
          BaseButton(
            variant='secondary',
            :loading='resolving',
            @click='onIgnore'
          ) {{ $t('cashier.sberpollUnmatchedPage.ignoreAction') }}
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import {
  BaseBadge,
  BaseButton,
  BaseInput,
  BaseTable,
  EmptyState,
  PageTabs,
} from '@coopenomics/ui-kit';
import type { BaseBadgeVariant, BaseTableColumn } from '@coopenomics/ui-kit';
import { DataRow, DetailsDrawer, PageHint } from 'src/shared/ui/domain';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useConfirm, useFirstLoad } from 'src/shared/lib/composables';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useDesktopStore } from 'src/entities/Desktop/model';
import {
  api as sberpollApi,
  type ISberpollUnmatchedItem,
} from 'src/entities/Sberpoll';
import { t } from '../i18n';

type TabKey = 'all' | Zeus.SberpollUnmatchedStatus;

const PAGE_LIMIT = 30;
const desktop = useDesktopStore();
const { confirm } = useConfirm();

const canSync = computed(() => desktop.hasGrant('cashier', 'Sberpoll:sync'));
const canResolve = computed(() => desktop.hasGrant('cashier', 'Sberpoll:resolve'));

const activeTab = ref<TabKey>(Zeus.SberpollUnmatchedStatus.OPEN);
const items = ref<ISberpollUnmatchedItem[]>([]);
const totalCount = ref(0);
const currentPage = ref(1);
const totalPages = ref(1);
const loading = ref(false);
const firstLoad = useFirstLoad(loading);
const syncing = ref(false);
const resolving = ref(false);

const drawerOpen = ref(false);
const selected = ref<ISberpollUnmatchedItem | null>(null);
const linkPaymentHash = ref('');

const hasMore = computed(() => currentPage.value < totalPages.value);

const statusVariant: Record<Zeus.SberpollUnmatchedStatus, BaseBadgeVariant> = {
  [Zeus.SberpollUnmatchedStatus.OPEN]: 'warn',
  [Zeus.SberpollUnmatchedStatus.RESOLVED]: 'pos',
  [Zeus.SberpollUnmatchedStatus.IGNORED]: 'neutral',
};

function statusLabel(status: Zeus.SberpollUnmatchedStatus): string {
  const map: Record<Zeus.SberpollUnmatchedStatus, string> = {
    [Zeus.SberpollUnmatchedStatus.OPEN]: t('cashier.sberpollUnmatchedPage.status.open'),
    [Zeus.SberpollUnmatchedStatus.RESOLVED]: t('cashier.sberpollUnmatchedPage.status.resolved'),
    [Zeus.SberpollUnmatchedStatus.IGNORED]: t('cashier.sberpollUnmatchedPage.status.ignored'),
  };
  return map[status];
}

function reasonLabel(reason: Zeus.SberpollUnmatchedReasonCode): string {
  const map: Record<Zeus.SberpollUnmatchedReasonCode, string> = {
    [Zeus.SberpollUnmatchedReasonCode.NO_MARKER]: t('cashier.sberpollUnmatchedPage.reason.noMarker'),
    [Zeus.SberpollUnmatchedReasonCode.PAYMENT_NOT_FOUND]: t('cashier.sberpollUnmatchedPage.reason.paymentNotFound'),
    [Zeus.SberpollUnmatchedReasonCode.AMOUNT_MISMATCH]: t('cashier.sberpollUnmatchedPage.reason.amountMismatch'),
    [Zeus.SberpollUnmatchedReasonCode.CURRENCY_MISMATCH]: t('cashier.sberpollUnmatchedPage.reason.currencyMismatch'),
  };
  return map[reason];
}

const tabs = computed(() => [
  { key: Zeus.SberpollUnmatchedStatus.OPEN, label: t('cashier.sberpollUnmatchedPage.status.open') },
  { key: Zeus.SberpollUnmatchedStatus.RESOLVED, label: t('cashier.sberpollUnmatchedPage.status.resolved') },
  { key: Zeus.SberpollUnmatchedStatus.IGNORED, label: t('cashier.sberpollUnmatchedPage.status.ignored') },
  { key: 'all', label: t('cashier.sberpollUnmatchedPage.tab.all') },
]);

const columns = computed<BaseTableColumn<ISberpollUnmatchedItem>[]>(() => [
  { key: 'payer', label: t('cashier.sberpollUnmatchedPage.column.payer'), width: '210px' },
  { key: 'purpose', label: t('cashier.sberpollUnmatchedPage.column.purpose') },
  { key: 'amount', label: t('cashier.sberpollUnmatchedPage.column.amount'), width: '130px', numeric: true, nowrap: true },
  { key: 'reason', label: t('cashier.sberpollUnmatchedPage.column.reason'), width: '180px' },
  { key: 'status', label: t('cashier.sberpollUnmatchedPage.column.status'), width: '140px', nowrap: true },
]);

function formatDate(val?: string | Date | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

function formatDateTime(val?: string | Date | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(d)} ${hh}:${min}`;
}

function formatAmount(amount: number, currency: string): string {
  return `${Number(amount).toFixed(2)} ${currency}`;
}

async function fetchPage(page: number, append: boolean): Promise<void> {
  loading.value = true;
  try {
    const filter = activeTab.value === 'all' ? undefined : { status: activeTab.value };
    const res = await sberpollApi.loadUnmatchedTransactions({
      filter,
      options: { page, limit: PAGE_LIMIT, sortBy: 'created_at', sortOrder: 'DESC' },
    });
    items.value = append ? [...items.value, ...res.items] : res.items;
    totalCount.value = res.totalCount;
    currentPage.value = res.currentPage;
    totalPages.value = res.totalPages;
    if (selected.value) {
      const updated = items.value.find((i) => i.id === selected.value?.id);
      if (updated) selected.value = updated;
    }
  } catch (err) {
    FailAlert(err);
  } finally {
    loading.value = false;
  }
}

async function reload(): Promise<void> {
  await fetchPage(1, false);
}

async function loadMore(): Promise<void> {
  if (!hasMore.value || loading.value) return;
  await fetchPage(currentPage.value + 1, true);
}

useLiveReload([{ code: 'sberpoll', table: 'sberpoll_unmatched_transactions' }], reload);

function onTabChange(key: string): void {
  activeTab.value = key as TabKey;
  void reload();
}

function openDrawer(row: ISberpollUnmatchedItem): void {
  selected.value = row;
  linkPaymentHash.value = '';
  drawerOpen.value = true;
}

async function onTriggerSync(): Promise<void> {
  syncing.value = true;
  try {
    const res = await sberpollApi.triggerSync();
    SuccessAlert(
      t('cashier.sberpollUnmatchedPage.syncDone', {
        matched: res.matchedCount,
        unmatched: res.unmatchedCount,
      }),
    );
    await reload();
  } catch (err) {
    FailAlert(err);
  } finally {
    syncing.value = false;
  }
}

async function onLinkPayment(): Promise<void> {
  if (!selected.value || !linkPaymentHash.value.trim()) return;
  resolving.value = true;
  try {
    const updated = await sberpollApi.resolveUnmatchedTransaction({
      id: selected.value.id,
      action: Zeus.SberpollResolveUnmatchedAction.LINK_PAYMENT,
      paymentHash: linkPaymentHash.value.trim(),
    });
    selected.value = updated;
    linkPaymentHash.value = '';
    SuccessAlert(t('cashier.sberpollUnmatchedPage.linkedSuccess'));
    await reload();
  } catch (err) {
    FailAlert(err);
  } finally {
    resolving.value = false;
  }
}

async function onIgnore(): Promise<void> {
  if (!selected.value) return;
  const accepted = await confirm({
    title: t('cashier.sberpollUnmatchedPage.ignoreConfirmTitle'),
    message: t('cashier.sberpollUnmatchedPage.ignoreConfirmBody'),
    confirmLabel: t('cashier.sberpollUnmatchedPage.ignoreAction'),
  });
  if (!accepted) return;

  resolving.value = true;
  try {
    selected.value = await sberpollApi.resolveUnmatchedTransaction({
      id: selected.value.id,
      action: Zeus.SberpollResolveUnmatchedAction.IGNORE,
    });
    SuccessAlert(t('cashier.sberpollUnmatchedPage.ignoredSuccess'));
    await reload();
  } catch (err) {
    FailAlert(err);
  } finally {
    resolving.value = false;
  }
}
</script>

<style scoped lang="scss">
.unmatched-page {
  background: var(--p-canvas);
  padding: var(--p-6);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

@media (max-width: 768px) {
  .unmatched-page {
    padding: var(--p-4);
  }
}

.unmatched-page__primary {
  font-weight: 500;
  color: var(--p-ink);
}

.unmatched-page__purpose {
  overflow-wrap: break-word;
}

.unmatched-page__meta {
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.unmatched-page__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
}

.unmatched-drawer__hero {
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.unmatched-drawer__date {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.unmatched-drawer__amount {
  font-size: var(--p-fs-h1);
  font-weight: 700;
  color: var(--p-ink);
}

.unmatched-drawer__sub {
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.unmatched-drawer__section {
  padding: var(--p-4) 0;
  border-bottom: 1px solid var(--p-line);
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.unmatched-drawer__label {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.unmatched-drawer__purpose {
  font-size: var(--p-fs-body);
  color: var(--p-ink);
  overflow-wrap: break-word;
}

.unmatched-drawer__actions {
  padding-top: var(--p-4);
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}
</style>
