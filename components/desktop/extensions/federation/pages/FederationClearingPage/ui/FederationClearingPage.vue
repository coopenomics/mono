<template lang="pug">
q-page.federation-page
  PageHint(storage-key='federation:clearing-page:banner-dismissed')
    | {{ $t('federation.clearingPage.hint') }}

  //- Выбор федерального ребра
  .federation-clearing__selector(v-if='links.length')
    BaseSelect(
      v-model='selectedEdgeKey',
      :options='edgeOptions',
      :label='$t("federation.clearingPage.selectEdgeLabel")',
      :placeholder='$t("federation.clearingPage.selectEdgePlaceholder")',
      searchable,
      @update:model-value='onEdgeChange'
    )

  EmptyState(
    v-if='!firstLinksLoad && !links.length',
    :title='$t("federation.clearingPage.emptyLinksTitle")',
    :body='$t("federation.clearingPage.emptyLinksBody")'
  )
    template(#icon)
      q-icon(name='balance', size='48px')

  template(v-else-if='selectedEdgeKey')
    //- Статус совпадения контрольного хэша Hₙ
    BaseBanner(
      v-if='summary',
      :variant='summary.hasUnresolvedMismatch ? "neg" : "pos"'
    )
      | {{ summary.hasUnresolvedMismatch ? $t('federation.clearingPage.hashMismatch', { seq: summary.ledgerSeq }) : $t('federation.clearingPage.hashMatch', { seq: summary.ledgerSeq, hash: shortHash(summary.ledgerChainHash) }) }}

    //- Он-чейн остатки, доступный лимит и вес клиринга W_clear
    .wallet-grid
      WalletCard(
        program='wallet',
        icon='north_east',
        :title='$t("federation.clearingPage.metricOutbound")',
        :balance='outboundParts.balance',
        :symbol='outboundParts.symbol',
        :loading='firstSummaryLoad'
      )
      WalletCard(
        program='blagorost',
        icon='south_west',
        :title='$t("federation.clearingPage.metricInbound")',
        :balance='inboundParts.balance',
        :symbol='inboundParts.symbol',
        :loading='firstSummaryLoad'
      )
      WalletCard(
        program='generator',
        icon='account_balance',
        :title='$t("federation.clearingPage.metricAvailableLimit")',
        :subtitle='limitSubtitle',
        :balance='availableLimitParts.balance',
        :symbol='availableLimitParts.symbol',
        :loading='firstSummaryLoad'
      )
      WalletCard(
        program='blagorost',
        icon='scale',
        :title='$t("federation.clearingPage.metricWeight")',
        :subtitle='weightSubtitle',
        :balance='weightParts.balance',
        :symbol='weightParts.symbol',
        :loading='firstSummaryLoad'
      )

    PageTabs(
      :tabs='tabs',
      :active-key='activeTab',
      @select='(tab) => onTabSelect(tab.key)'
    )
      template(#actions)
        .federation-clearing__tab-actions(v-if='canManageClearing')
          BaseButton(
            variant='primary',
            size='sm',
            :disabled='Boolean(summary?.hasUnresolvedMismatch)',
            @click='periodDialogOpen = true'
          ) {{ $t('federation.clearingPage.closePeriodAction') }}
          BaseButton(
            variant='secondary',
            size='sm',
            @click='openSettlementDialog()'
          ) {{ $t('federation.clearingPage.recordSettlementAction') }}

    //- Вкладка 1: построчная расшифровка операций и ссылки на АПП
    template(v-if='activeTab === "entries"')
      BaseTable(
        v-if='firstEntriesLoad || entries.length',
        :columns='entryColumns',
        :rows='entries',
        :row-key='(row) => `${row.edgeKey}:${row.seq}`',
        :loading='firstEntriesLoad',
        :skeleton-rows='6',
        min-width='800px',
        clickable-rows,
        @row-click='openEntryDrawer'
      )
        template(#cell-seq='{ row }')
          span.t-mono {{ row.seq }}
        template(#cell-direction='{ row }')
          BaseBadge(:variant='directionVariant(row.direction)') {{ directionLabel(row.direction) }}
        template(#cell-app='{ row }')
          BaseChip(size='sm', variant='neutral') {{ row.app }}
        template(#cell-amount='{ row }')
          span.t-mono {{ row.amount }} {{ row.unit }}
        template(#cell-docHash='{ row }')
          span.t-mono {{ shortHash(row.docHash) }}
        template(#cell-period='{ row }')
          span.t-mono {{ row.reconcilePeriodId || $t('federation.common.none') }}
        template(#cell-date='{ row }')
          span {{ formatFederationDate(row.createdAt) }}
        template(#footer)
          .federation-table-foot
            span {{ $t('federation.common.rangeSummary', { shown: entries.length, total: entriesTotal }) }}
            BaseButton(
              v-if='entriesHasMore',
              variant='secondary',
              size='sm',
              :loading='entriesLoading',
              @click='loadMoreEntries'
            ) {{ $t('federation.common.loadMore') }}

      EmptyState(
        v-else,
        :title='$t("federation.clearingPage.emptyEntriesTitle")',
        :body='$t("federation.clearingPage.emptyEntriesBody")'
      )
        template(#icon)
          q-icon(name='receipt_long', size='48px')

    //- Вкладка 2: расчётные периоды, Акты сверки и банковские погашения
    template(v-else)
      BaseTable(
        v-if='firstReconciliationsLoad || reconciliations.length',
        :columns='reconciliationColumns',
        :rows='reconciliations',
        :row-key='(row) => row.id',
        :loading='firstReconciliationsLoad',
        :skeleton-rows='5',
        min-width='820px',
        clickable-rows,
        @row-click='openReconcileDrawer'
      )
        template(#cell-periodId='{ row }')
          span.t-mono {{ row.periodId }}
        template(#cell-status='{ row }')
          BaseBadge(:variant='reconciliationStatusVariant(row.status)') {{ reconciliationStatusLabel(row.status) }}
        template(#cell-seqRange='{ row }')
          span.t-mono {{ row.fromSeq }}–{{ row.toSeq }}
        template(#cell-outbound='{ row }')
          span.t-mono {{ row.outboundTotal }} {{ row.unit }}
        template(#cell-inbound='{ row }')
          span.t-mono {{ row.inboundTotal }} {{ row.unit }}
        template(#cell-net='{ row }')
          span.t-mono {{ row.netAmount }} {{ row.unit }}
        template(#cell-settlement='{ row }')
          span {{ row.settlementReference || $t('federation.common.none') }}
        template(#footer)
          .federation-table-foot
            span {{ $t('federation.common.rangeSummary', { shown: reconciliations.length, total: reconciliationsTotal }) }}
            BaseButton(
              v-if='reconciliationsHasMore',
              variant='secondary',
              size='sm',
              :loading='reconciliationsLoading',
              @click='loadMoreReconciliations'
            ) {{ $t('federation.common.loadMore') }}

      EmptyState(
        v-else,
        :title='$t("federation.clearingPage.emptyReconciliationsTitle")',
        :body='$t("federation.clearingPage.emptyReconciliationsBody")'
      )
        template(#icon)
          q-icon(name='fact_check', size='48px')

  //- Правая панель подробностей операции и ссылок на АПП
  DetailsDrawer(
    v-model='entryDrawerOpen',
    :title='$t("federation.clearingPage.entryDrawerTitle")'
  )
    template(v-if='selectedEntry')
      .federation-drawer__hero
        .row.items-center.justify-between.q-mb-xs
          BaseBadge(:variant='directionVariant(selectedEntry.direction)') {{ directionLabel(selectedEntry.direction) }}
          span.federation-drawer__meta {{ formatFederationDateTime(selectedEntry.createdAt) }}
        .federation-drawer__amount.t-mono {{ selectedEntry.amount }} {{ selectedEntry.unit }}
        .federation-drawer__sub {{ selectedEntry.app }}

      .federation-drawer__section
        DataRow(align='spread', :label='$t("federation.clearingPage.field.seq")', :value='selectedEntry.seq', mono)
        DataRow(align='spread', :label='$t("federation.clearingPage.field.app")', :value='selectedEntry.app', mono)
        DataRow(align='vertical', :label='$t("federation.clearingPage.field.opRef")', :value='selectedEntry.opRef', mono, copyable)
        DataRow(
          align='spread',
          :label='$t("federation.clearingPage.field.period")',
          :value='selectedEntry.reconcilePeriodId || $t("federation.common.none")',
          mono
        )
        DataRow(
          v-if='selectedEntry.blockNum',
          align='spread',
          :label='$t("federation.clearingPage.field.blockNum")',
          :value='String(selectedEntry.blockNum)',
          mono
        )

      .federation-drawer__codes
        CodeBlock(:label='$t("federation.clearingPage.field.docHash")', :value='selectedEntry.docHash')
        CodeBlock(:label='$t("federation.clearingPage.field.ledgerHash")', :value='selectedEntry.ledgerChainHash')
        CodeBlock(
          v-if='selectedEntry.trxId',
          :label='$t("federation.clearingPage.field.trxId")',
          :value='selectedEntry.trxId'
        )

  //- Правая панель расчётного периода и Акта сверки
  DetailsDrawer(
    v-model='reconcileDrawerOpen',
    :title='$t("federation.clearingPage.reconcileDrawerTitle")'
  )
    template(v-if='selectedReconcile')
      .federation-drawer__hero
        .row.items-center.justify-between.q-mb-xs
          BaseBadge(:variant='reconciliationStatusVariant(selectedReconcile.status)') {{ reconciliationStatusLabel(selectedReconcile.status) }}
          span.federation-drawer__meta.t-mono {{ selectedReconcile.periodId }}
        .federation-drawer__amount.t-mono {{ selectedReconcile.netAmount }} {{ selectedReconcile.unit }}
        .federation-drawer__sub {{ $t('federation.clearingPage.field.netAmount') }}

      .federation-drawer__section
        DataRow(
          align='spread',
          :label='$t("federation.clearingPage.field.seqRange")',
          :value='`${selectedReconcile.fromSeq}–${selectedReconcile.toSeq}`',
          mono
        )
        DataRow(
          align='spread',
          :label='$t("federation.clearingPage.field.outboundTotal")',
          :value='`${selectedReconcile.outboundTotal} ${selectedReconcile.unit}`',
          mono
        )
        DataRow(
          align='spread',
          :label='$t("federation.clearingPage.field.inboundTotal")',
          :value='`${selectedReconcile.inboundTotal} ${selectedReconcile.unit}`',
          mono
        )
        DataRow(
          v-if='selectedReconcile.settlementReference',
          align='vertical',
          :label='$t("federation.clearingPage.field.settlementRef")',
          :value='selectedReconcile.settlementReference'
        )
        DataRow(
          v-if='selectedReconcile.settledAt',
          align='spread',
          :label='$t("federation.clearingPage.field.settledAt")',
          :value='formatFederationDateTime(selectedReconcile.settledAt)'
        )

      .federation-drawer__codes
        CodeBlock(
          :label='$t("federation.clearingPage.field.expectedHash")',
          :value='selectedReconcile.expectedLedgerHash'
        )
        CodeBlock(
          v-if='selectedReconcile.reconcileActHash',
          :label='$t("federation.clearingPage.field.actHash")',
          :value='selectedReconcile.reconcileActHash'
        )

      .federation-drawer__actions(v-if='canManageClearing')
        BaseButton(
          v-if='canFinalizeSelected',
          variant='primary',
          :loading='finalizing',
          @click='onFinalizeSelected'
        ) {{ $t('federation.clearingPage.finalizeActAction') }}
        BaseButton(
          v-if='canSettleSelected',
          variant='secondary',
          @click='openSettlementDialog(selectedReconcile)'
        ) {{ $t('federation.clearingPage.markSettledAction') }}

  ReconciliationPeriodDialog(
    v-model='periodDialogOpen',
    :edge-key='selectedEdgeKey',
    @created='reloadEdgeData'
  )

  BankSettlementDialog(
    v-model='settlementDialogOpen',
    :edge-key='selectedEdgeKey',
    :initial-period-id='settlementDefaults.periodId',
    :initial-amount='settlementDefaults.amount',
    :initial-unit='settlementDefaults.unit',
    :initial-direction='settlementDefaults.direction',
    @saved='reloadEdgeData'
  )
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseChip,
  BaseSelect,
  BaseTable,
  EmptyState,
  PageTabs,
} from '@coopenomics/ui-kit';
import type { BaseSelectOption, BaseTableColumn } from '@coopenomics/ui-kit';
import { CodeBlock, DataRow, DetailsDrawer, PageHint, WalletCard } from 'src/shared/ui/domain';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useConfirm, useFirstLoad } from 'src/shared/lib/composables';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { federationApi } from '../../../entities/Federation/api';
import type {
  IFederationClearingSummary,
  IFederationLedgerEntry,
  IFederationLink,
  IFederationReconciliation,
} from '../../../entities/Federation/model/types';
import {
  BankSettlementDialog,
  ReconciliationPeriodDialog,
} from '../../../features/ReconciliationPeriod';
import {
  directionLabel,
  directionVariant,
  formatFederationDate,
  formatFederationDateTime,
  limitModeLabel,
  reconciliationStatusLabel,
  reconciliationStatusVariant,
  shortHash,
  splitAsset,
} from '../../../shared/lib/format';
import { FEDERATION_LIVE_TABLES } from '../../../shared/lib/live';
import { t } from '../../../i18n';

type ClearingTab = 'entries' | 'reconciliations';

const PAGE_LIMIT = 25;
const desktop = useDesktopStore();
const { confirm } = useConfirm();

const canManageClearing = computed(() =>
  desktop.hasGrant('federation', 'Federation:clearing:manage'),
);

const links = ref<IFederationLink[]>([]);
const linksLoading = ref(false);
const firstLinksLoad = useFirstLoad(linksLoading);
const selectedEdgeKey = ref('');

const summary = ref<IFederationClearingSummary | null>(null);
const summaryLoading = ref(false);
const firstSummaryLoad = useFirstLoad(summaryLoading);

const activeTab = ref<ClearingTab>('entries');

const entries = ref<IFederationLedgerEntry[]>([]);
const entriesTotal = ref(0);
const entriesPage = ref(1);
const entriesTotalPages = ref(1);
const entriesLoading = ref(false);
const firstEntriesLoad = useFirstLoad(entriesLoading);

const reconciliations = ref<IFederationReconciliation[]>([]);
const reconciliationsTotal = ref(0);
const reconciliationsPage = ref(1);
const reconciliationsTotalPages = ref(1);
const reconciliationsLoading = ref(false);
const firstReconciliationsLoad = useFirstLoad(reconciliationsLoading);

const entryDrawerOpen = ref(false);
const selectedEntry = ref<IFederationLedgerEntry | null>(null);

const reconcileDrawerOpen = ref(false);
const selectedReconcile = ref<IFederationReconciliation | null>(null);
const finalizing = ref(false);

const periodDialogOpen = ref(false);
const settlementDialogOpen = ref(false);
const settlementDefaults = ref<{
  periodId?: string;
  amount?: string;
  unit?: string;
  direction?: Zeus.IntercoopObligationDirection | null;
}>({});

const edgeOptions = computed<BaseSelectOption[]>(() =>
  links.value.map((link) => ({
    value: link.edgeKey,
    label: link.peerOrgMeta?.shortName
      ? `${link.peerOrgMeta.shortName} (${link.peerAccount})`
      : link.peerAccount,
    caption: shortHash(link.edgeKey),
  })),
);

const outboundParts = computed(() => splitAsset(summary.value?.outboundBalance));
const inboundParts = computed(() => splitAsset(summary.value?.inboundBalance));
const availableLimitParts = computed(() => splitAsset(summary.value?.availableOutboundLimit));
const weightParts = computed(() => splitAsset(summary.value?.clearingWeight));

const limitSubtitle = computed(() => {
  if (!summary.value) return '';
  return t('federation.clearingPage.metricLimitSub', {
    mode: limitModeLabel(summary.value.limitMode),
    limit: summary.value.openBalanceLimit,
  });
});

const weightSubtitle = computed(() => {
  if (!summary.value) return '';
  return t('federation.clearingPage.metricNetSub', {
    net: summary.value.netAmount,
  });
});

const tabs = computed(() => [
  { key: 'entries', label: t('federation.clearingPage.tabEntries') },
  { key: 'reconciliations', label: t('federation.clearingPage.tabReconciliations') },
]);

const entryColumns = computed<BaseTableColumn<IFederationLedgerEntry>[]>(() => [
  { key: 'seq', label: t('federation.clearingPage.colSeq'), width: '72px', nowrap: true, numeric: true },
  { key: 'direction', label: t('federation.clearingPage.colDirection'), width: '130px', nowrap: true },
  { key: 'app', label: t('federation.clearingPage.colApp'), width: '140px' },
  { key: 'amount', label: t('federation.clearingPage.colAmount'), width: '160px', nowrap: true, numeric: true },
  { key: 'docHash', label: t('federation.clearingPage.colDocHash'), width: '180px', nowrap: true },
  { key: 'period', label: t('federation.clearingPage.colPeriod'), width: '110px', nowrap: true },
  { key: 'date', label: t('federation.clearingPage.colDate'), width: '115px', nowrap: true },
]);

const reconciliationColumns = computed<BaseTableColumn<IFederationReconciliation>[]>(() => [
  { key: 'periodId', label: t('federation.clearingPage.colPeriod'), width: '110px', nowrap: true },
  { key: 'status', label: t('federation.clearingPage.colReconcileStatus'), width: '160px', nowrap: true },
  { key: 'seqRange', label: t('federation.clearingPage.colSeqRange'), width: '110px', nowrap: true, numeric: true },
  { key: 'outbound', label: t('federation.clearingPage.colOutbound'), width: '150px', numeric: true },
  { key: 'inbound', label: t('federation.clearingPage.colInbound'), width: '150px', numeric: true },
  { key: 'net', label: t('federation.clearingPage.colNet'), width: '150px', numeric: true },
  { key: 'settlement', label: t('federation.clearingPage.colSettlement') },
]);

const entriesHasMore = computed(() => entriesPage.value < entriesTotalPages.value);
const reconciliationsHasMore = computed(
  () => reconciliationsPage.value < reconciliationsTotalPages.value,
);

const canFinalizeSelected = computed(
  () => selectedReconcile.value?.status === Zeus.IntercoopReconciliationStatus.PENDING_SIGN,
);

const canSettleSelected = computed(
  () => selectedReconcile.value?.status === Zeus.IntercoopReconciliationStatus.RECONCILED,
);

async function loadLinks(): Promise<void> {
  linksLoading.value = true;
  try {
    const res = await federationApi.loadLinks({ options: { page: 1, limit: 100, sortOrder: 'DESC' } });
    links.value = res.items;
    if (!selectedEdgeKey.value && links.value.length > 0) {
      selectedEdgeKey.value = links.value[0].edgeKey;
    }
  } catch (err) {
    FailAlert(err);
  } finally {
    linksLoading.value = false;
  }
}

async function loadSummary(): Promise<void> {
  if (!selectedEdgeKey.value) return;
  summaryLoading.value = true;
  try {
    summary.value = await federationApi.loadClearingSummary(selectedEdgeKey.value);
  } catch (err) {
    FailAlert(err);
  } finally {
    summaryLoading.value = false;
  }
}

async function loadEntries(page: number, append: boolean): Promise<void> {
  if (!selectedEdgeKey.value) return;
  entriesLoading.value = true;
  try {
    const res = await federationApi.loadLedgerEntries({
      filter: { edgeKey: selectedEdgeKey.value },
      options: { page, limit: PAGE_LIMIT, sortOrder: 'DESC' },
    });
    entries.value = append ? [...entries.value, ...res.items] : res.items;
    entriesTotal.value = res.totalCount;
    entriesPage.value = res.currentPage;
    entriesTotalPages.value = res.totalPages;
  } catch (err) {
    FailAlert(err);
  } finally {
    entriesLoading.value = false;
  }
}

async function loadReconciliations(page: number, append: boolean): Promise<void> {
  if (!selectedEdgeKey.value) return;
  reconciliationsLoading.value = true;
  try {
    const res = await federationApi.loadReconciliations({
      filter: { edgeKey: selectedEdgeKey.value },
      options: { page, limit: PAGE_LIMIT, sortOrder: 'DESC' },
    });
    reconciliations.value = append ? [...reconciliations.value, ...res.items] : res.items;
    reconciliationsTotal.value = res.totalCount;
    reconciliationsPage.value = res.currentPage;
    reconciliationsTotalPages.value = res.totalPages;
    if (selectedReconcile.value) {
      const updated = reconciliations.value.find((r) => r.id === selectedReconcile.value?.id);
      if (updated) selectedReconcile.value = updated;
    }
  } catch (err) {
    FailAlert(err);
  } finally {
    reconciliationsLoading.value = false;
  }
}

async function reloadEdgeData(): Promise<void> {
  if (!selectedEdgeKey.value) return;
  await Promise.all([loadSummary(), loadEntries(1, false), loadReconciliations(1, false)]);
}

async function reloadAll(): Promise<void> {
  await loadLinks();
  if (selectedEdgeKey.value) {
    await reloadEdgeData();
  }
}

function onEdgeChange(): void {
  void reloadEdgeData();
}

function onTabSelect(key: string): void {
  activeTab.value = key as ClearingTab;
}

function loadMoreEntries(): void {
  if (!entriesHasMore.value || entriesLoading.value) return;
  void loadEntries(entriesPage.value + 1, true);
}

function loadMoreReconciliations(): void {
  if (!reconciliationsHasMore.value || reconciliationsLoading.value) return;
  void loadReconciliations(reconciliationsPage.value + 1, true);
}

function openEntryDrawer(row: IFederationLedgerEntry): void {
  selectedEntry.value = row;
  entryDrawerOpen.value = true;
}

function openReconcileDrawer(row: IFederationReconciliation): void {
  selectedReconcile.value = row;
  reconcileDrawerOpen.value = true;
}

function resolveSettlementDirection(
  reconcile?: IFederationReconciliation,
): Zeus.IntercoopObligationDirection {
  if (reconcile) {
    const inbound = Number(reconcile.inboundTotal);
    const outbound = Number(reconcile.outboundTotal);
    if (Number.isFinite(inbound) && Number.isFinite(outbound) && inbound > outbound) {
      return Zeus.IntercoopObligationDirection.INBOUND;
    }
    return Zeus.IntercoopObligationDirection.OUTBOUND;
  }
  return summary.value?.netDirection ?? Zeus.IntercoopObligationDirection.OUTBOUND;
}

function openSettlementDialog(reconcile?: IFederationReconciliation): void {
  settlementDefaults.value = {
    periodId: reconcile?.periodId,
    amount: reconcile?.netAmount ?? summary.value?.netAmount.split(' ')[0],
    unit: reconcile?.unit ?? summary.value?.unit ?? 'RUB',
    direction: resolveSettlementDirection(reconcile),
  };
  settlementDialogOpen.value = true;
}

async function onFinalizeSelected(): Promise<void> {
  if (!selectedReconcile.value || !selectedEdgeKey.value) return;
  const ok = await confirm({
    title: t('federation.clearingPage.finalizeConfirmTitle'),
    message: t('federation.clearingPage.finalizeConfirmMessage', {
      period: selectedReconcile.value.periodId,
    }),
    confirmLabel: t('federation.clearingPage.finalizeConfirmBtn'),
  });
  if (!ok) return;

  finalizing.value = true;
  try {
    await federationApi.finalizeReconciliation({
      edgeKey: selectedEdgeKey.value,
      periodId: selectedReconcile.value.periodId,
    });
    SuccessAlert(t('federation.clearingPage.finalizeSuccess'));
    await reloadEdgeData();
  } catch (err) {
    FailAlert(err);
  } finally {
    finalizing.value = false;
  }
}

onMounted(() => {
  void reloadAll();
});

useLiveReload(FEDERATION_LIVE_TABLES, reloadAll);
</script>

<style scoped lang="scss">
.federation-page {
  background: var(--p-canvas);
  min-height: 100%;
  padding: var(--p-5);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.federation-clearing__selector {
  max-width: 440px;
}

.federation-clearing__tab-actions {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

.federation-table-foot {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
  font-size: var(--p-fs-sm);
  color: var(--p-ink-2);
}

.federation-drawer__hero {
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.federation-drawer__meta {
  font-size: var(--p-fs-xs);
  color: var(--p-ink-3);
}

.federation-drawer__amount {
  font-size: var(--p-fs-h1);
  font-weight: 700;
  color: var(--p-ink);
}

.federation-drawer__sub {
  font-size: var(--p-fs-sm);
  color: var(--p-ink-2);
}

.federation-drawer__section {
  padding: var(--p-3) 0;
  border-bottom: 1px solid var(--p-line);
}

.federation-drawer__codes {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding: var(--p-3) 0;
}

.federation-drawer__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-2);
  padding-top: var(--p-3);
  border-top: 1px solid var(--p-line);
}
</style>
