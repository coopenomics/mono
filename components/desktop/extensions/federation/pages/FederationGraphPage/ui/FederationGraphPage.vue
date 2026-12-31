<template lang="pug">
q-page.federation-page
  PageHint(storage-key='federation:graph-page:banner-dismissed')
    | {{ $t('federation.graphPage.hint') }}

  //- Зоны показателей: узлы, активные связи, проблемные, резервы
  .wallet-grid
    WalletCard(
      program='wallet',
      icon='hub',
      :title='$t("federation.graphPage.metricNodes")',
      :subtitle='$t("federation.graphPage.metricNodesSub")',
      :balance='String(graph?.totalNodes ?? 0)',
      symbol='',
      :loading='firstLoad'
    )
    WalletCard(
      program='blagorost',
      icon='check_circle',
      :title='$t("federation.graphPage.metricActive")',
      :subtitle='$t("federation.graphPage.metricActiveSub")',
      :balance='String(graph?.activeLinksCount ?? 0)',
      symbol='',
      :loading='firstLoad'
    )
    WalletCard(
      program='generator',
      icon='warning_amber',
      :title='$t("federation.graphPage.metricAttention")',
      :subtitle='$t("federation.graphPage.metricAttentionSub")',
      :balance='String(attentionCount)',
      symbol='',
      :loading='firstLoad'
    )
    WalletCard(
      program='wallet',
      icon='lock_clock',
      :title='$t("federation.graphPage.metricHolds")',
      :subtitle='$t("federation.graphPage.metricHoldsSub")',
      :balance='String(graph?.totalActiveHolds ?? 0)',
      symbol='',
      :loading='firstLoad'
    )

  //- Интерактивная карта графа федерации на @vue-flow/core
  .federation-graph-canvas(v-if='firstLoad || hasEdges')
    VueFlow(
      :nodes='flowNodes',
      :edges='flowEdges',
      fit-view-on-init,
      :nodes-draggable='true',
      :zoom-on-scroll='true',
      @edge-click='onFlowEdgeClick'
    )
      Background(:gap='20', :size='1')
      Controls(:show-interactive='false')
      template(#node-federation='{ data }')
        .federation-flow-node(:class='{ "federation-flow-node--local": data.isLocal }')
          Handle.federation-flow-handle(type='target', :position='Position.Top')
          .federation-flow-node__head
            span.federation-flow-node__title {{ data.shortName || data.account }}
            BaseBadge(v-if='data.isLocal', variant='info') {{ $t('federation.graphPage.localNodeBadge') }}
          .federation-flow-node__meta.t-mono {{ data.account }}
          .federation-flow-node__foot {{ $t('federation.graphPage.neighborsCount', { count: data.neighborsCount }) }}
          Handle.federation-flow-handle(type='source', :position='Position.Bottom')

  EmptyState(
    v-else,
    :title='$t("federation.graphPage.emptyTitle")',
    :body='$t("federation.graphPage.emptyBody")'
  )
    template(#icon)
      q-icon(name='hub', size='48px')
    BaseButton(v-if='canManage', variant='primary', @click='wizardOpen = true')
      | {{ $t('federation.common.connectPeer') }}

  //- Таблица прямых рёбер для быстрого обзора и перехода к управлению
  template(v-if='directEdges.length')
    .federation-section-title {{ $t('federation.graphPage.directEdgesTitle') }}
    BaseTable(
      :columns='edgeColumns',
      :rows='directEdges',
      :row-key='(row) => row.id',
      :loading='firstLoad',
      min-width='760px',
      clickable-rows,
      @row-click='openEdgeDrawer'
    )
      template(#cell-peer='{ row }')
        .federation-cell__primary {{ nodeLabel(row.targetNodeId) }}
        .federation-cell__meta.t-mono {{ row.targetNodeId }}
      template(#cell-status='{ row }')
        BaseBadge(:variant='linkStatusVariant(row.status)') {{ linkStatusLabel(row.status) }}
      template(#cell-protocol='{ row }')
        .federation-cell__primary.t-mono {{ row.protocolRange || $t('federation.common.none') }}
        .federation-cell__chips(v-if='row.enabledApps.length')
          BaseChip(v-for='app in row.enabledApps', :key='app', size='sm', variant='neutral') {{ app }}
      template(#cell-lag='{ row }')
        span.t-mono {{ formatLagSeconds(row.lagSeconds) }}
      template(#cell-weight='{ row }')
        span.t-mono {{ row.clearingWeight || $t('federation.common.none') }}

  //- Правая панель управления выбранным ребром
  DetailsDrawer(
    v-model='drawerOpen',
    :title='$t("federation.graphPage.drawerTitle")'
  )
    template(v-if='selectedEdge')
      .federation-drawer__hero
        .row.items-center.justify-between.q-mb-xs
          BaseBadge(:variant='linkStatusVariant(selectedEdge.status)') {{ linkStatusLabel(selectedEdge.status) }}
          span.federation-drawer__kind
            | {{ selectedEdge.isDirect ? $t('federation.graphPage.directEdgeLabel') : $t('federation.graphPage.transitiveEdgeLabel') }}
        .federation-drawer__title {{ nodeLabel(selectedEdge.targetNodeId) }}
        .federation-drawer__sub.t-mono {{ selectedEdge.targetNodeId }}

      BaseBanner(v-if='selectedEdge.degradedReason', variant='warn')
        | {{ selectedEdge.degradedReason }}

      .federation-drawer__section
        DataRow(
          v-if='selectedEdge.edgeKey',
          align='vertical',
          :label='$t("federation.graphPage.field.edgeKey")',
          :value='selectedEdge.edgeKey',
          mono,
          copyable
        )
        DataRow(
          align='spread',
          :label='$t("federation.graphPage.field.protocol")',
          :value='selectedEdge.protocolRange || $t("federation.common.none")',
          mono
        )
        DataRow(
          align='spread',
          :label='$t("federation.graphPage.field.lag")',
          :value='formatLagSeconds(selectedEdge.lagSeconds)',
          mono
        )
        DataRow(
          v-if='selectedEdge.openBalanceLimit',
          align='spread',
          :label='$t("federation.graphPage.field.limit")',
          :value='selectedEdge.openBalanceLimit',
          mono
        )
        DataRow(
          v-if='selectedEdge.outboundBalance',
          align='spread',
          :label='$t("federation.graphPage.field.outbound")',
          :value='selectedEdge.outboundBalance',
          mono
        )
        DataRow(
          v-if='selectedEdge.inboundBalance',
          align='spread',
          :label='$t("federation.graphPage.field.inbound")',
          :value='selectedEdge.inboundBalance',
          mono
        )
        DataRow(
          v-if='selectedEdge.clearingWeight',
          align='spread',
          :label='$t("federation.graphPage.field.weight")',
          :value='selectedEdge.clearingWeight',
          mono
        )

      .federation-drawer__section
        .federation-drawer__label {{ $t('federation.graphPage.field.apps') }}
        .federation-cell__chips(v-if='selectedEdge.enabledApps.length')
          BaseChip(v-for='app in selectedEdge.enabledApps', :key='app', size='sm', variant='info') {{ app }}
        .federation-drawer__muted(v-else) {{ $t('federation.linksPage.noApps') }}

      LinkGovernancePanel(
        v-if='selectedLink',
        :link='selectedLink',
        :can-manage='canManage',
        @changed='onEdgeChanged'
      )

  ConnectPeerWizard(v-model='wizardOpen', @connected='onPeerConnected')
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Handle, Position, VueFlow, type Edge, type EdgeMouseEvent, type Node } from '@vue-flow/core';
import { Background } from '@vue-flow/background';
import { Controls } from '@vue-flow/controls';
import '@vue-flow/core/dist/style.css';
import '@vue-flow/controls/dist/style.css';
import { Zeus } from '@coopenomics/sdk';
import { BaseBadge, BaseBanner, BaseButton, BaseChip, BaseTable, EmptyState } from '@coopenomics/ui-kit';
import type { BaseTableColumn } from '@coopenomics/ui-kit';
import { DataRow, DetailsDrawer, PageHint, WalletCard } from 'src/shared/ui/domain';
import { FailAlert } from 'src/shared/api';
import { useHeaderActions } from 'src/shared/hooks';
import { useFirstLoad } from 'src/shared/lib/composables';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useDesktopStore } from 'src/entities/Desktop/model';
import { federationApi } from '../../../entities/Federation/api';
import type {
  IFederationGraph,
  IFederationGraphEdge,
  IFederationLink,
} from '../../../entities/Federation/model/types';
import { ConnectPeerHeaderButton, ConnectPeerWizard } from '../../../features/ConnectPeerWizard';
import { LinkGovernancePanel } from '../../../features/LinkGovernance';
import {
  formatLagSeconds,
  linkStatusLabel,
  linkStatusVariant,
} from '../../../shared/lib/format';
import { FEDERATION_LIVE_TABLES } from '../../../shared/lib/live';
import { t } from '../../../i18n';

const desktop = useDesktopStore();
const { registerAction } = useHeaderActions();

const canManage = computed(() => desktop.hasGrant('federation', 'Federation:manage'));
const canReadLinks = computed(() => desktop.hasGrant('federation', 'Federation:read'));

const graph = ref<IFederationGraph | null>(null);
const loading = ref(false);
const firstLoad = useFirstLoad(loading);
const wizardOpen = ref(false);

const drawerOpen = ref(false);
const selectedEdge = ref<IFederationGraphEdge | null>(null);
const selectedLink = ref<IFederationLink | null>(null);

const hasEdges = computed(() => (graph.value?.edges.length ?? 0) > 0);
const directEdges = computed(() => (graph.value?.edges ?? []).filter((e) => e.isDirect));

const attentionCount = computed(
  () =>
    (graph.value?.degradedLinksCount ?? 0) +
    (graph.value?.pausedLinksCount ?? 0) +
    (graph.value?.suspendedLinksCount ?? 0),
);

const edgeColumns = computed<BaseTableColumn<IFederationGraphEdge>[]>(() => [
  { key: 'peer', label: t('federation.linksPage.colPeer') },
  { key: 'status', label: t('federation.linksPage.colStatus'), width: '150px', nowrap: true },
  { key: 'protocol', label: t('federation.linksPage.colProtocol') },
  { key: 'lag', label: t('federation.linksPage.colLag'), width: '120px', nowrap: true, numeric: true },
  { key: 'weight', label: t('federation.graphPage.field.weight'), width: '180px', nowrap: true, numeric: true },
]);

const nodesById = computed(() => {
  const map = new Map<string, { shortName?: string | null; account: string }>();
  for (const node of graph.value?.nodes ?? []) {
    map.set(node.nodeId, { shortName: node.shortName, account: node.account });
  }
  return map;
});

function nodeLabel(nodeId: string): string {
  const item = nodesById.value.get(nodeId);
  if (!item) return nodeId;
  return item.shortName || item.account;
}

function edgeStrokeColor(status: Zeus.IntercoopLinkStatus): string {
  switch (status) {
    case Zeus.IntercoopLinkStatus.ACTIVE:
      return 'var(--p-pos)';
    case Zeus.IntercoopLinkStatus.DEGRADED:
      return 'var(--p-warn)';
    case Zeus.IntercoopLinkStatus.SUSPENDED:
      return 'var(--p-neg)';
    case Zeus.IntercoopLinkStatus.PROPOSED:
      return 'var(--p-info)';
    default:
      return 'var(--p-ink-3)';
  }
}

const flowNodes = computed<Node[]>(() => {
  const list = graph.value?.nodes ?? [];
  if (!list.length) return [];

  const localId = graph.value?.localNodeId ?? '';
  const directPeerIds = new Set(directEdges.value.map((e) => e.targetNodeId));
  const ring1 = list.filter((n) => n.nodeId !== localId && directPeerIds.has(n.nodeId));
  const ring2 = list.filter((n) => n.nodeId !== localId && !directPeerIds.has(n.nodeId));

  const centerX = 360;
  const centerY = 200;
  const result: Node[] = [];

  const localNode = list.find((n) => n.nodeId === localId);
  if (localNode) {
    result.push({
      id: localNode.nodeId,
      type: 'federation',
      position: { x: centerX, y: centerY },
      data: {
        shortName: localNode.shortName,
        account: localNode.account,
        isLocal: true,
        neighborsCount: localNode.neighbors.length,
      },
    });
  }

  ring1.forEach((node, idx) => {
    const angle = (2 * Math.PI * idx) / Math.max(1, ring1.length) - Math.PI / 2;
    result.push({
      id: node.nodeId,
      type: 'federation',
      position: {
        x: Math.round(centerX + 270 * Math.cos(angle)),
        y: Math.round(centerY + 180 * Math.sin(angle)),
      },
      data: {
        shortName: node.shortName,
        account: node.account,
        isLocal: false,
        neighborsCount: node.neighbors.length,
      },
    });
  });

  ring2.forEach((node, idx) => {
    const angle = (2 * Math.PI * idx) / Math.max(1, ring2.length);
    result.push({
      id: node.nodeId,
      type: 'federation',
      position: {
        x: Math.round(centerX + 460 * Math.cos(angle)),
        y: Math.round(centerY + 300 * Math.sin(angle)),
      },
      data: {
        shortName: node.shortName,
        account: node.account,
        isLocal: false,
        neighborsCount: node.neighbors.length,
      },
    });
  });

  return result;
});

const flowEdges = computed<Edge[]>(() =>
  (graph.value?.edges ?? []).map((edge) => ({
    id: edge.id,
    source: edge.sourceNodeId,
    target: edge.targetNodeId,
    label: edge.lagSeconds !== null && edge.lagSeconds !== undefined
      ? `${linkStatusLabel(edge.status)} · ${formatLagSeconds(edge.lagSeconds)}`
      : linkStatusLabel(edge.status),
    animated: edge.isDirect && edge.status === Zeus.IntercoopLinkStatus.ACTIVE,
    style: {
      stroke: edgeStrokeColor(edge.status),
      strokeWidth: edge.isDirect ? 2 : 1.5,
      strokeDasharray: edge.isDirect ? undefined : '6 4',
    },
    data: edge,
  })),
);

async function loadGraph(): Promise<void> {
  loading.value = true;
  try {
    graph.value = await federationApi.loadGraph();
    if (selectedEdge.value) {
      const refreshed = graph.value.edges.find((e) => e.id === selectedEdge.value?.id);
      if (refreshed) {
        selectedEdge.value = refreshed;
        if (refreshed.edgeKey && canReadLinks.value) {
          selectedLink.value = (await federationApi.loadLink(refreshed.edgeKey)) ?? null;
        }
      }
    }
  } catch (err) {
    FailAlert(err);
  } finally {
    loading.value = false;
  }
}

async function openEdgeDrawer(edge: IFederationGraphEdge): Promise<void> {
  selectedEdge.value = edge;
  selectedLink.value = null;
  drawerOpen.value = true;
  if (edge.edgeKey && canReadLinks.value) {
    try {
      selectedLink.value = (await federationApi.loadLink(edge.edgeKey)) ?? null;
    } catch (err) {
      FailAlert(err);
    }
  }
}

function onFlowEdgeClick(event: EdgeMouseEvent): void {
  const edge = event.edge.data as IFederationGraphEdge | undefined;
  if (edge) void openEdgeDrawer(edge);
}

async function onEdgeChanged(): Promise<void> {
  await loadGraph();
}

async function onPeerConnected(): Promise<void> {
  await loadGraph();
}

onMounted(() => {
  if (canManage.value) {
    registerAction({
      id: 'federation-graph-connect-peer',
      component: ConnectPeerHeaderButton,
      order: 1,
      props: {
        onClick: () => {
          wizardOpen.value = true;
        },
      },
    });
  }
  void loadGraph();
});

useLiveReload(FEDERATION_LIVE_TABLES, loadGraph);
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

.federation-graph-canvas {
  height: 440px;
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  overflow: hidden;
}

.federation-flow-node {
  min-width: 176px;
  padding: var(--p-3);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-sm);
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.federation-flow-node--local {
  border-color: var(--p-primary);
}

.federation-flow-handle {
  width: 8px;
  height: 8px;
  background: var(--p-primary);
  border: 1px solid var(--p-surface);
}

.federation-flow-node__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
}

.federation-flow-node__title {
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}

.federation-flow-node__meta {
  font-size: var(--p-fs-xs);
  color: var(--p-ink-2);
}

.federation-flow-node__foot {
  font-size: var(--p-fs-xs);
  color: var(--p-ink-3);
}

.federation-section-title {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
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

.federation-drawer__hero {
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.federation-drawer__kind {
  font-size: var(--p-fs-xs);
  color: var(--p-ink-3);
}

.federation-drawer__title {
  font-size: var(--p-fs-h2);
  font-weight: 600;
  color: var(--p-ink);
}

.federation-drawer__sub {
  font-size: var(--p-fs-xs);
  color: var(--p-ink-2);
  word-break: break-all;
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
