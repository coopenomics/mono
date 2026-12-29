<template lang="pug">
q-page.sberpoll-payments-page
  PageHint(storage-key='sberpoll:payments-page:banner-dismissed')
    | {{ $t('sberpoll.paymentsPage.hint') }}

  BaseBanner(v-if='showOnboardingBanner', variant='info')
    .sberpoll-payments-page__banner
      span {{ $t('sberpoll.paymentsPage.notConfiguredBanner') }}
      BaseButton(variant='primary', size='sm', @click='openOnboarding')
        | {{ $t('sberpoll.paymentsPage.openOnboardingBtn') }}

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
        span.q-ml-xs {{ $t('sberpoll.paymentsPage.syncAction') }}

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
      .sberpoll-payments-page__primary {{ row.payerName || $t('sberpoll.paymentsPage.unknownPayer') }}
      .sberpoll-payments-page__meta {{ row.payerInn ? $t('sberpoll.paymentsPage.innMeta', { inn: row.payerInn, date: formatDate(row.transactionDate) }) : formatDate(row.transactionDate) }}
    template(#cell-purpose='{ row }')
      .sberpoll-payments-page__purpose {{ row.paymentPurpose || '—' }}
      .sberpoll-payments-page__meta(v-if='row.extractedMarker')
        | {{ $t('sberpoll.paymentsPage.markerMeta', { marker: row.extractedMarker }) }}
    template(#cell-amount='{ row }')
      span.t-mono {{ formatAmount(row.amount, row.currency) }}
    template(#cell-reason='{ row }')
      | {{ reasonLabel(row.reasonCode) }}
    template(#cell-status='{ row }')
      BaseBadge(:variant='statusVariant[row.status]') {{ statusLabel(row.status) }}
    template(#footer)
      .sberpoll-payments-page__foot
        span {{ $t('sberpoll.paymentsPage.rangeSummary', { shown: items.length, total: totalCount }) }}
        BaseButton(
          v-if='hasMore',
          variant='secondary',
          size='sm',
          :loading='loading',
          @click='loadMore'
        ) {{ $t('sberpoll.paymentsPage.loadMore') }}

  EmptyState(
    v-else,
    :title='$t("sberpoll.paymentsPage.emptyTitle")',
    :body='$t("sberpoll.paymentsPage.emptyBody")'
  )
    template(#icon)
      q-icon(name='account_balance', size='48px')

  //- Правая панель подробностей и разбора поступления
  DetailsDrawer(
    v-model='drawerOpen',
    :title='$t("sberpoll.paymentsPage.drawerTitle")'
  )
    template(v-if='selected')
      .sberpoll-drawer__hero
        .row.items-center.justify-between.q-mb-sm
          BaseBadge(:variant='statusVariant[selected.status]') {{ statusLabel(selected.status) }}
          span.sberpoll-drawer__date {{ formatDateTime(selected.transactionDate) }}
        .sberpoll-drawer__amount.t-mono {{ formatAmount(selected.amount, selected.currency) }}
        .sberpoll-drawer__sub {{ reasonLabel(selected.reasonCode) }}

      .sberpoll-drawer__section
        DataRow(align='spread', :label='$t("sberpoll.paymentsPage.field.operationId")', :value='selected.operationId', mono)
        DataRow(align='spread', :label='$t("sberpoll.paymentsPage.field.payer")', :value='selected.payerName || "—"')
        DataRow(align='spread', :label='$t("sberpoll.paymentsPage.field.inn")', :value='selected.payerInn || "—"', mono)
        DataRow(align='spread', :label='$t("sberpoll.paymentsPage.field.account")', :value='selected.accountNumber', mono)
        DataRow(
          v-if='selected.extractedMarker',
          align='spread',
          :label='$t("sberpoll.paymentsPage.field.marker")',
          :value='selected.extractedMarker',
          mono
        )
        DataRow(
          v-if='selected.resolvedBy',
          align='spread',
          :label='$t("sberpoll.paymentsPage.field.resolvedBy")',
          :value='selected.resolvedBy'
        )
        DataRow(
          v-if='selected.resolvedAt',
          align='spread',
          :label='$t("sberpoll.paymentsPage.field.resolvedAt")',
          :value='formatDateTime(selected.resolvedAt)'
        )

      .sberpoll-drawer__section
        .sberpoll-drawer__label {{ $t('sberpoll.paymentsPage.field.purpose') }}
        .sberpoll-drawer__purpose {{ selected.paymentPurpose || '—' }}

      .sberpoll-drawer__actions(v-if='canResolve && selected.status === Zeus.SberpollUnmatchedStatus.OPEN')
        BaseInput(
          v-model='linkPaymentHash',
          mono,
          :label='$t("sberpoll.paymentsPage.linkPaymentHashLabel")',
          :placeholder='$t("sberpoll.paymentsPage.linkPaymentHashPlaceholder")'
        )
        .row.q-gutter-sm.q-mt-sm
          BaseButton(
            variant='primary',
            :loading='resolving',
            :disabled='!linkPaymentHash.trim()',
            @click='onLinkPayment'
          ) {{ $t('sberpoll.paymentsPage.linkAction') }}
          BaseButton(
            variant='secondary',
            :loading='resolving',
            @click='onIgnore'
          ) {{ $t('sberpoll.paymentsPage.ignoreAction') }}
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Zeus } from '@coopenomics/sdk';
import {
  BaseBadge,
  BaseBanner,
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
import { useSystemStore } from 'src/entities/System/model';
import { sberpollApi } from '../api/sberpollApi';
import {
  formatSberpollDate as formatDate,
  formatSberpollDateTime as formatDateTime,
} from '../model/format';
import type { ISberpollUnmatchedItem } from '../model/types';
import { t } from '../i18n';

type TabKey = 'all' | Zeus.SberpollUnmatchedStatus;

const PAGE_LIMIT = 30;
const desktop = useDesktopStore();
const router = useRouter();
const route = useRoute();
const systemStore = useSystemStore();
const { confirm } = useConfirm();

const canManage = computed(() => desktop.hasGrant('sberpoll', 'Sberpoll:manage'));
const canSync = computed(() => desktop.hasGrant('sberpoll', 'Sberpoll:sync'));
const canResolve = computed(() => desktop.hasGrant('sberpoll', 'Sberpoll:resolve'));
const isConfigured = ref<boolean | null>(null);
const showOnboardingBanner = computed(() => canManage.value && isConfigured.value === false);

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
    [Zeus.SberpollUnmatchedStatus.OPEN]: t('sberpoll.paymentsPage.status.open'),
    [Zeus.SberpollUnmatchedStatus.RESOLVED]: t('sberpoll.paymentsPage.status.resolved'),
    [Zeus.SberpollUnmatchedStatus.IGNORED]: t('sberpoll.paymentsPage.status.ignored'),
  };
  return map[status];
}

function reasonLabel(reason: Zeus.SberpollUnmatchedReasonCode): string {
  const map: Record<Zeus.SberpollUnmatchedReasonCode, string> = {
    [Zeus.SberpollUnmatchedReasonCode.NO_MARKER]: t('sberpoll.paymentsPage.reason.noMarker'),
    [Zeus.SberpollUnmatchedReasonCode.PAYMENT_NOT_FOUND]: t('sberpoll.paymentsPage.reason.paymentNotFound'),
    [Zeus.SberpollUnmatchedReasonCode.AMOUNT_MISMATCH]: t('sberpoll.paymentsPage.reason.amountMismatch'),
    [Zeus.SberpollUnmatchedReasonCode.CURRENCY_MISMATCH]: t('sberpoll.paymentsPage.reason.currencyMismatch'),
  };
  return map[reason];
}

const tabs = computed(() => [
  { key: Zeus.SberpollUnmatchedStatus.OPEN, label: t('sberpoll.paymentsPage.status.open') },
  { key: Zeus.SberpollUnmatchedStatus.RESOLVED, label: t('sberpoll.paymentsPage.status.resolved') },
  { key: Zeus.SberpollUnmatchedStatus.IGNORED, label: t('sberpoll.paymentsPage.status.ignored') },
  { key: 'all', label: t('sberpoll.paymentsPage.tab.all') },
]);

const columns = computed<BaseTableColumn<ISberpollUnmatchedItem>[]>(() => [
  { key: 'payer', label: t('sberpoll.paymentsPage.column.payer'), width: '210px' },
  { key: 'purpose', label: t('sberpoll.paymentsPage.column.purpose') },
  { key: 'amount', label: t('sberpoll.paymentsPage.column.amount'), width: '130px', numeric: true, nowrap: true },
  { key: 'reason', label: t('sberpoll.paymentsPage.column.reason'), width: '180px' },
  { key: 'status', label: t('sberpoll.paymentsPage.column.status'), width: '140px', nowrap: true },
]);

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
  await Promise.all([fetchPage(1, false), refreshConfiguredStatus()]);
}

async function refreshConfiguredStatus(): Promise<void> {
  try {
    const st = await sberpollApi.loadStatus();
    isConfigured.value = st.configured;
  } catch {
    // Ошибка чтения статуса не блокирует отображение реестра
  }
}

function openOnboarding(): void {
  const coopname = String(route.params.coopname || systemStore.info?.coopname || '');
  void router.push(coopname ? { name: 'sberpoll-settings', params: { coopname } } : { name: 'sberpoll-settings' });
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
      t('sberpoll.paymentsPage.syncDone', {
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
    SuccessAlert(t('sberpoll.paymentsPage.linkedSuccess'));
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
    title: t('sberpoll.paymentsPage.ignoreConfirmTitle'),
    message: t('sberpoll.paymentsPage.ignoreConfirmBody'),
    confirmLabel: t('sberpoll.paymentsPage.ignoreAction'),
  });
  if (!accepted) return;

  resolving.value = true;
  try {
    selected.value = await sberpollApi.resolveUnmatchedTransaction({
      id: selected.value.id,
      action: Zeus.SberpollResolveUnmatchedAction.IGNORE,
    });
    SuccessAlert(t('sberpoll.paymentsPage.ignoredSuccess'));
    await reload();
  } catch (err) {
    FailAlert(err);
  } finally {
    resolving.value = false;
  }
}
</script>

<style scoped lang="scss">
.sberpoll-payments-page {
  background: var(--p-canvas);
  padding: var(--p-6);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.sberpoll-payments-page__banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
  flex-wrap: wrap;
}

@media (max-width: 768px) {
  .sberpoll-payments-page {
    padding: var(--p-4);
  }
}

.sberpoll-payments-page__primary {
  font-weight: 500;
  color: var(--p-ink);
}

.sberpoll-payments-page__purpose {
  overflow-wrap: break-word;
}

.sberpoll-payments-page__meta {
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.sberpoll-payments-page__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
}

.sberpoll-drawer__hero {
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.sberpoll-drawer__date {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.sberpoll-drawer__amount {
  font-size: var(--p-fs-h1);
  font-weight: 700;
  color: var(--p-ink);
}

.sberpoll-drawer__sub {
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.sberpoll-drawer__section {
  padding: var(--p-4) 0;
  border-bottom: 1px solid var(--p-line);
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.sberpoll-drawer__label {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.sberpoll-drawer__purpose {
  font-size: var(--p-fs-body);
  color: var(--p-ink);
  overflow-wrap: break-word;
}

.sberpoll-drawer__actions {
  padding-top: var(--p-4);
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}
</style>
