<template lang="pug">
q-page.federation-page
  PageHint(storage-key='federation:links-page:banner-dismissed')
    | {{ $t('federation.linksPage.hint') }}

  //- Карточки показателей раздела связей
  .wallet-grid
    WalletCard(
      program='wallet',
      icon='link',
      :title='$t("federation.linksPage.metricTotal")',
      :balance='String(totalLinksCount)',
      symbol='',
      :loading='firstLoad'
    )
    WalletCard(
      program='blagorost',
      icon='check_circle',
      :title='$t("federation.linksPage.metricActive")',
      :balance='String(activeCount)',
      symbol='',
      :loading='firstLoad'
    )
    WalletCard(
      program='generator',
      icon='pause_circle',
      :title='$t("federation.linksPage.metricPaused")',
      :balance='String(pausedOrSuspendedCount)',
      symbol='',
      :loading='firstLoad'
    )
    WalletCard(
      program='wallet',
      icon='report_problem',
      :title='$t("federation.linksPage.metricIssues")',
      :balance='String(issuesCount)',
      symbol='',
      :loading='firstLoad'
    )

  PageTabs(
    :tabs='tabs',
    :active-key='activeTab',
    @select='(tab) => onTabChange(tab.key)'
  )
    template(#actions)
      .federation-links__search
        BaseInput(
          v-model='search',
          type='search',
          clearable,
          :placeholder='$t("federation.linksPage.searchPlaceholder")',
          @update:model-value='onSearchChange'
        )

  BaseTable(
    v-if='firstLoad || items.length',
    :columns='columns',
    :rows='items',
    :row-key='(row) => row.edgeKey',
    :loading='firstLoad',
    :skeleton-rows='6',
    min-width='820px',
    clickable-rows,
    @row-click='openDrawer'
  )
    template(#cell-peer='{ row }')
      .federation-cell__primary {{ row.peerOrgMeta?.shortName || row.peerAccount }}
      .federation-cell__meta.t-mono {{ row.peerAccount }} · {{ shortHash(row.peerChainId) }}
    template(#cell-status='{ row }')
      BaseBadge(:variant='linkStatusVariant(row.status)') {{ linkStatusLabel(row.status) }}
    template(#cell-protocol='{ row }')
      .federation-cell__primary.t-mono v{{ row.protocolMin }}–v{{ row.protocolMax }}
      .federation-cell__chips(v-if='row.enabledApps.length')
        BaseChip(v-for='app in row.enabledApps', :key='app', size='sm', variant='neutral') {{ app }}
    template(#cell-lag='{ row }')
      span.t-mono {{ formatLagSeconds(row.lagSeconds) }}
    template(#cell-balances='{ row }')
      .federation-cell__primary.t-mono {{ row.outboundBalance }}
      .federation-cell__meta.t-mono {{ row.inboundBalance }}
    template(#cell-holds='{ row }')
      span.t-mono {{ row.activeHoldsCount || $t('federation.common.none') }}
    template(#footer)
      .federation-table-foot
        span {{ $t('federation.common.rangeSummary', { shown: items.length, total: totalCount }) }}
        BaseButton(
          v-if='hasMore',
          variant='secondary',
          size='sm',
          :loading='loading',
          @click='loadMore'
        ) {{ $t('federation.common.loadMore') }}

  EmptyState(
    v-else,
    :title='$t("federation.linksPage.emptyTitle")',
    :body='$t("federation.linksPage.emptyBody")'
  )
    template(#icon)
      q-icon(name='link_off', size='48px')
    BaseButton(v-if='canManage', variant='primary', @click='wizardOpen = true')
      | {{ $t('federation.common.connectPeer') }}

  //- Правая панель подробностей связи и управления через Совет
  DetailsDrawer(
    v-model='drawerOpen',
    :title='$t("federation.linksPage.drawerTitle")'
  )
    template(v-if='selected')
      .federation-drawer__hero
        .row.items-center.justify-between.q-mb-xs
          BaseBadge(:variant='linkStatusVariant(selected.status)') {{ linkStatusLabel(selected.status) }}
          span.federation-drawer__meta.t-mono v{{ selected.protocolMin }}–v{{ selected.protocolMax }}
        .federation-drawer__amount.t-mono {{ selected.currentClearingWeight }}
        .federation-drawer__sub {{ $t('federation.linksPage.weightCaption') }}

      BaseBanner(v-if='selected.degradedReason', variant='warn')
        | {{ selected.degradedReason }}

      .federation-drawer__section
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.peerAccount")',
          :value='selected.peerOrgMeta?.shortName ? `${selected.peerOrgMeta.shortName} (${selected.peerAccount})` : selected.peerAccount'
        )
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.peerChain")',
          :value='shortHash(selected.peerChainId)',
          mono
        )
        DataRow(
          v-if='selected.endpointUrl',
          align='vertical',
          :label='$t("federation.linksPage.field.endpoint")',
          :value='selected.endpointUrl',
          mono,
          copyable
        )
        DataRow(
          v-if='selected.peerRpcUrl',
          align='vertical',
          :label='$t("federation.linksPage.field.rpcUrl")',
          :value='selected.peerRpcUrl',
          mono,
          copyable
        )
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.manifest")',
          :value='manifestModeLabel(selected.manifestMode)'
        )
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.manifestHash")',
          :value='shortHash(selected.manifestHash)',
          mono
        )
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.limit")',
          :value='selected.openBalanceLimit',
          mono
        )
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.ledgerSeq")',
          :value='selected.ledgerSeq',
          mono
        )
        DataRow(
          align='spread',
          :label='$t("federation.linksPage.field.lastAttested")',
          :value='formatFederationDateTime(selected.lastAttestedAt)'
        )

      .federation-drawer__section
        .federation-drawer__label {{ $t('federation.linksPage.field.enabledApps') }}
        .federation-cell__chips(v-if='selected.enabledApps.length')
          BaseChip(v-for='app in selected.enabledApps', :key='app', size='sm', variant='info') {{ app }}
        .federation-drawer__muted(v-else) {{ $t('federation.linksPage.noApps') }}

      LinkGovernancePanel(
        :link='selected',
        :can-manage='canManage',
        @changed='reload'
      )

  ConnectPeerWizard(v-model='wizardOpen', @connected='reload')
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseChip,
  BaseInput,
  BaseTable,
  EmptyState,
  PageTabs,
} from '@coopenomics/ui-kit';
import type { BaseTableColumn } from '@coopenomics/ui-kit';
import { DataRow, DetailsDrawer, PageHint, WalletCard } from 'src/shared/ui/domain';
import { FailAlert } from 'src/shared/api';
import { useHeaderActions } from 'src/shared/hooks';
import { useFirstLoad } from 'src/shared/lib/composables';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { federationApi } from '../../../entities/Federation/api';
import type { IFederationLink } from '../../../entities/Federation/model/types';
import { ConnectPeerHeaderButton, ConnectPeerWizard } from '../../../features/ConnectPeerWizard';
import { LinkGovernancePanel } from '../../../features/LinkGovernance';
import {
  formatFederationDateTime,
  formatLagSeconds,
  linkStatusLabel,
  linkStatusVariant,
  manifestModeLabel,
  shortHash,
} from '../../../shared/lib/format';
import { FEDERATION_LIVE_TABLES } from '../../../shared/lib/live';
import { t } from '../../../i18n';

type StatusTabKey = 'all' | Zeus.IntercoopLinkStatus;

const PAGE_LIMIT = 20;
const desktop = useDesktopStore();
const { registerAction } = useHeaderActions();

const canManage = computed(() => desktop.hasGrant('federation', 'Federation:manage'));

const activeTab = ref<StatusTabKey>('all');
const search = ref('');
const items = ref<IFederationLink[]>([]);
const graphCounts = ref<{
  total: number;
  active: number;
  pausedOrSuspended: number;
  issues: number;
} | null>(null);
const totalCount = ref(0);
const currentPage = ref(1);
const totalPages = ref(1);
const loading = ref(false);
const firstLoad = useFirstLoad(loading);
let requestSeq = 0;

const wizardOpen = ref(false);
const drawerOpen = ref(false);
const selected = ref<IFederationLink | null>(null);

const hasMore = computed(() => currentPage.value < totalPages.value);

const totalLinksCount = computed(() => graphCounts.value?.total ?? totalCount.value);

const activeCount = computed(
  () =>
    graphCounts.value?.active ??
    items.value.filter((i) => i.status === Zeus.IntercoopLinkStatus.ACTIVE).length,
);
const pausedOrSuspendedCount = computed(
  () =>
    graphCounts.value?.pausedOrSuspended ??
    items.value.filter(
      (i) =>
        i.status === Zeus.IntercoopLinkStatus.PAUSED ||
        i.status === Zeus.IntercoopLinkStatus.SUSPENDED,
    ).length,
);
const issuesCount = computed(
  () =>
    graphCounts.value?.issues ??
    items.value.filter(
      (i) => i.status === Zeus.IntercoopLinkStatus.DEGRADED || i.hasLedgerMismatch,
    ).length,
);

const tabs = computed(() => [
  { key: 'all', label: t('federation.linksPage.tabAll') },
  { key: Zeus.IntercoopLinkStatus.ACTIVE, label: t('federation.linksPage.tabActive') },
  { key: Zeus.IntercoopLinkStatus.DEGRADED, label: t('federation.linksPage.tabDegraded') },
  { key: Zeus.IntercoopLinkStatus.PAUSED, label: t('federation.linksPage.tabPaused') },
  { key: Zeus.IntercoopLinkStatus.SUSPENDED, label: t('federation.linksPage.tabSuspended') },
]);

const columns = computed<BaseTableColumn<IFederationLink>[]>(() => [
  { key: 'peer', label: t('federation.linksPage.colPeer') },
  { key: 'status', label: t('federation.linksPage.colStatus'), width: '150px', nowrap: true },
  { key: 'protocol', label: t('federation.linksPage.colProtocol') },
  { key: 'lag', label: t('federation.linksPage.colLag'), width: '110px', nowrap: true, numeric: true },
  { key: 'balances', label: t('federation.linksPage.colBalances'), width: '190px', numeric: true },
  { key: 'holds', label: t('federation.linksPage.colHolds'), width: '100px', numeric: true },
]);

async function fetchPage(page: number, append: boolean): Promise<void> {
  const seq = ++requestSeq;
  loading.value = true;
  try {
    const filter = {
      status: activeTab.value === 'all' ? undefined : activeTab.value,
      search: search.value.trim() || undefined,
    };
    const res = await federationApi.loadLinks({
      filter,
      options: { page, limit: PAGE_LIMIT, sortOrder: 'DESC' },
    });
    if (seq !== requestSeq) return;
    items.value = append ? [...items.value, ...res.items] : res.items;
    totalCount.value = res.totalCount;
    currentPage.value = res.currentPage;
    totalPages.value = res.totalPages;
    if (selected.value) {
      const updated = items.value.find((i) => i.edgeKey === selected.value?.edgeKey);
      if (updated) selected.value = updated;
    }
  } catch (err) {
    if (seq === requestSeq) FailAlert(err);
  } finally {
    if (seq === requestSeq) loading.value = false;
  }
}

async function loadGraphCounts(): Promise<void> {
  try {
    const graph = await federationApi.loadGraph();
    graphCounts.value = {
      total: graph.edges.filter((e) => e.isDirect).length,
      active: graph.activeLinksCount,
      pausedOrSuspended: graph.pausedLinksCount + graph.suspendedLinksCount,
      issues: graph.degradedLinksCount,
    };
  } catch {
    // Счётчики графа — вспомогательная сводка: сама таблица связей уже показала ошибку загрузки.
  }
}

async function reload(): Promise<void> {
  await Promise.all([fetchPage(1, false), loadGraphCounts()]);
}

async function loadMore(): Promise<void> {
  if (!hasMore.value || loading.value) return;
  await fetchPage(currentPage.value + 1, true);
}

function onTabChange(key: string): void {
  activeTab.value = key as StatusTabKey;
  void reload();
}

function onSearchChange(): void {
  void reload();
}

function openDrawer(row: IFederationLink): void {
  selected.value = row;
  drawerOpen.value = true;
}

onMounted(() => {
  if (canManage.value) {
    registerAction({
      id: 'federation-links-connect-peer',
      component: ConnectPeerHeaderButton,
      order: 1,
      props: {
        onClick: () => {
          wizardOpen.value = true;
        },
      },
    });
  }
  void reload();
});

useLiveReload(FEDERATION_LIVE_TABLES, reload);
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

.federation-links__search {
  min-width: 260px;
}

.federation-cell__primary {
  font-weight: 500;
  color: var(--p-ink);
}

.federation-cell__meta {
  font-size: var(--p-fs-xs);
  color: var(--p-ink-3);
}

.federation-cell__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-1);
  margin-top: var(--p-1);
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

.federation-drawer__label {
  font-size: var(--p-fs-sm);
  color: var(--p-ink-2);
  margin-bottom: var(--p-2);
}

.federation-drawer__muted {
  font-size: var(--p-fs-sm);
  color: var(--p-ink-3);
}
</style>
