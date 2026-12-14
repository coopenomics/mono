<template lang="pug">
.ai-page
  .ai-page__content
    //- Каноничные карточки показателей WalletCard (без stacked на десктопе)
    .row.q-col-gutter-md(v-if='analytics || loading')
      .col-12.col-md-4
        WalletCard(
          program='wallet',
          icon='payments',
          :title='$t("aiAssistant.analytics.cardTotalTitle")',
          :subtitle='analytics ? $t("aiAssistant.analytics.cardTotalSub", { count: analytics.totalRequests.toLocaleString(locale) }) : ""',
          :balance='analytics ? analytics.totalCostRub.toFixed(2) : "0.00"',
          symbol='₽',
          :loading='loading && !analytics'
        )
      .col-12.col-md-4
        WalletCard(
          program='blagorost',
          icon='chat_bubble_outline',
          :title='$t("aiAssistant.analytics.cardTextTitle")',
          :subtitle='analytics ? $t("aiAssistant.analytics.cardTextSub", { input: analytics.totalInputTokens.toLocaleString(locale), output: analytics.totalOutputTokens.toLocaleString(locale) }) : ""',
          :balance='analytics ? analytics.totalTextCostRub.toFixed(2) : "0.00"',
          symbol='₽',
          :loading='loading && !analytics'
        )
      .col-12.col-md-4
        WalletCard(
          program='generator',
          icon='mic',
          :title='$t("aiAssistant.analytics.cardVoiceTitle")',
          :subtitle='analytics ? $t("aiAssistant.analytics.cardVoiceSub", { seconds: analytics.totalAudioSeconds.toFixed(1) }) : ""',
          :balance='analytics ? analytics.totalVoiceCostRub.toFixed(2) : "0.00"',
          symbol='₽',
          :loading='loading && !analytics'
        )

    //- Плоская таблица на --p-canvas; клик по строке открывает журнал пайщика в DetailsDrawer
    BaseTable(
      v-if='analytics && analytics.byUsers.length > 0',
      :rows='analytics.byUsers',
      :columns='analyticsColumns',
      :loading='loading',
      clickable-rows,
      :row-key='(r) => `${r.username}:${r.roleGroup}`',
      @row-click='openUserDrawer'
    )
      template(#cell-displayName='{ row }')
        span.ai-user-name {{ row.displayName }}
      template(#cell-roleGroup='{ row }')
        BaseBadge(:variant='roleBadgeVariant(row.roleGroup)') {{ roleGroupLabel(row.roleGroup) }}
      template(#cell-requestsCount='{ row }')
        span.t-mono {{ formatCount(row.requestsCount) }}
      template(#cell-inputTokens='{ row }')
        span.t-mono {{ formatCount(row.inputTokens) }}
      template(#cell-outputTokens='{ row }')
        span.t-mono {{ formatCount(row.outputTokens) }}
      template(#cell-audioSeconds='{ row }')
        span.t-mono {{ Number(row.audioSeconds) > 0 ? Number(row.audioSeconds).toFixed(1) : '—' }}
      template(#cell-textCostRub='{ row }')
        span.t-mono {{ formatRubCell(row.textCostRub) }}
      template(#cell-voiceCostRub='{ row }')
        span.t-mono {{ formatRubCell(row.voiceCostRub) }}
      template(#cell-costRub='{ row }')
        span.t-mono.ai-cost-total {{ formatRubCell(row.costRub) }}

    EmptyState(
      v-else-if='!loading',
      :title='$t("aiAssistant.analytics.emptyTitle")',
      :body='$t("aiAssistant.analytics.emptyBody")'
    )

  //- Правая панель с деталями пайщика и журналом его обращений (канон DetailsDrawer)
  DetailsDrawer(
    v-model='drawerOpen',
    :title='selectedUser?.displayName || ""'
  )
    template(v-if='selectedUser')
      .ai-drawer-section
        .ai-drawer-head-badge
          BaseBadge(:variant='roleBadgeVariant(selectedUser.roleGroup)') {{ roleGroupLabel(selectedUser.roleGroup) }}
          span.ai-drawer-period.t-mono {{ $t('aiAssistant.analytics.periodLabel', { period: periodLabel }) }}
        DataRow(:label='$t("aiAssistant.analytics.drawerCostTotal")', :value='`${Number(selectedUser.costRub).toFixed(4)} ₽`', align='spread', mono)
        DataRow(:label='$t("aiAssistant.analytics.drawerCostText")', :value='`${Number(selectedUser.textCostRub).toFixed(4)} ₽`', align='spread', mono)
        DataRow(
          :label='$t("aiAssistant.analytics.drawerCostVoice")',
          :value='$t("aiAssistant.analytics.drawerVoiceValue", { cost: Number(selectedUser.voiceCostRub).toFixed(4), seconds: Number(selectedUser.audioSeconds).toFixed(1) })',
          align='spread',
          mono
        )
        DataRow(:label='$t("aiAssistant.analytics.drawerRequests")', :value='String(selectedUser.requestsCount)', align='spread', mono)
        DataRow(
          :label='$t("aiAssistant.analytics.drawerTokens")',
          :value='`${selectedUser.inputTokens.toLocaleString(locale)} / ${selectedUser.outputTokens.toLocaleString(locale)}`',
          align='spread',
          mono
        )

      .ai-drawer-section
        .ai-drawer-section__title {{ $t('aiAssistant.analytics.drawerLogsTitle') }}
        .ai-drawer-loading(v-if='loadingLogs')
          q-spinner(size='18px', color='primary')
          span {{ $t('aiAssistant.analytics.drawerLoadingLogs') }}
        EmptyState(
          v-else-if='userMessages.length === 0',
          :title='$t("aiAssistant.analytics.drawerNoMessagesTitle")',
          :body='$t("aiAssistant.analytics.drawerNoMessagesBody")'
        )
        .ai-log-list(v-else)
          .ai-log-item(
            v-for='m in userMessages',
            :key='m.id',
            :class='m.role === "user" ? "ai-log-item--user" : "ai-log-item--assistant"'
          )
            .ai-log-item__meta
              span.ai-log-item__role {{ m.role === 'user' ? $t('aiAssistant.analytics.roleUser') : $t('aiAssistant.analytics.roleAssistant') }}
              span.ai-log-item__time.t-mono {{ formatTimestamp(m.createdAt) }}
            .ai-log-item__text(v-if='m.role === "user"') {{ m.content }}
            .ai-log-item__md(v-else, v-html='renderMarkdown(m.content)')
            .ai-log-item__foot.t-mono(v-if='m.role === "assistant" && (m.inputTokens > 0 || m.costRub > 0)')
              | {{ $t('aiAssistant.analytics.logFooter', { input: m.inputTokens.toLocaleString(locale), output: m.outputTokens.toLocaleString(locale), cost: Number(m.costRub).toFixed(4) }) }}
</template>

<script setup lang="ts">
import { computed, defineComponent, h, onMounted, ref } from 'vue';
import { QDate, QIcon, QMenu } from 'quasar';
import { useLiveReload } from 'src/shared/lib/realtime';
import {
  BaseBadge,
  BaseButton,
  BaseTable,
  DataRow,
  DetailsDrawer,
  EmptyState,
  type BaseTableColumn,
} from '@coopenomics/ui-kit';
import { WalletCard } from 'src/shared/ui/domain';
import { FailAlert } from 'src/shared/api';
import { useHeaderActions } from 'src/shared/hooks';
import { aiAssistantApi, type AiMessage, type AiUsageSummary } from '../api/aiAssistantApi';
import { t } from '../i18n';
import { uiLocale } from 'src/shared/i18n';
import { renderMarkdown } from '../lib/renderMarkdown';

type UserRow = AiUsageSummary['byUsers'][number];
type DateRangeModel = string | { from: string; to: string } | null;

const { registerAction } = useHeaderActions();
const locale = uiLocale();

const analyticsColumns = computed<BaseTableColumn<UserRow>[]>(() => [
  { key: 'displayName', label: t('aiAssistant.analytics.colMember'), field: 'displayName', sortable: true },
  { key: 'roleGroup', label: t('aiAssistant.analytics.colGroup'), field: 'roleGroup', nowrap: true },
  { key: 'requestsCount', label: t('aiAssistant.analytics.colRequests'), field: 'requestsCount', numeric: true, sortable: true },
  { key: 'inputTokens', label: t('aiAssistant.analytics.colInputTokens'), field: 'inputTokens', numeric: true },
  { key: 'outputTokens', label: t('aiAssistant.analytics.colOutputTokens'), field: 'outputTokens', numeric: true },
  { key: 'audioSeconds', label: t('aiAssistant.analytics.colAudioSec'), field: 'audioSeconds', numeric: true },
  { key: 'textCostRub', label: t('aiAssistant.analytics.colTextCost'), field: 'textCostRub', numeric: true },
  { key: 'voiceCostRub', label: t('aiAssistant.analytics.colVoiceCost'), field: 'voiceCostRub', numeric: true },
  { key: 'costRub', label: t('aiAssistant.analytics.colTotalCost'), field: 'costRub', numeric: true, sortable: true },
]);

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split('-');
  return y && m && d ? `${d}.${m}.${y}` : iso;
}

function currentMonthRange(): { from: string; to: string } {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  return { from: toIsoDate(from), to: toIsoDate(to) };
}

const dateRange = ref<DateRangeModel>(currentMonthRange());
const periodMenuOpen = ref(false);
const analytics = ref<AiUsageSummary | null>(null);
const loading = ref(false);

const drawerOpen = ref(false);
const selectedUser = ref<UserRow | null>(null);
const loadingLogs = ref(false);
const userMessages = ref<AiMessage[]>([]);

const normalizedRange = computed<{ from: string; to: string }>(() => {
  const val = dateRange.value;
  if (!val) return currentMonthRange();
  if (typeof val === 'string') return { from: val, to: val };
  return { from: val.from, to: val.to };
});

const periodLabel = computed(() => {
  const { from, to } = normalizedRange.value;
  if (from === to) return formatShortDate(from);
  return `${formatShortDate(from)} — ${formatShortDate(to)}`;
});

function formatCount(value: unknown): string {
  const n = Number(value ?? 0);
  return n > 0 ? n.toLocaleString(locale) : '—';
}

function formatRubCell(value: unknown): string {
  const n = Number(value ?? 0);
  return n > 0 ? `${n.toFixed(4)} ₽` : '—';
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function roleGroupLabel(group: string): string {
  if (group === 'chairman') return t('aiAssistant.analytics.groupChairman');
  if (group === 'council' || group === 'member') return t('aiAssistant.analytics.groupCouncil');
  return t('aiAssistant.analytics.groupParticipant');
}

function roleBadgeVariant(group: string): 'info' | 'pos' | 'neutral' {
  if (group === 'chairman') return 'info';
  if (group === 'council' || group === 'member') return 'pos';
  return 'neutral';
}

function applyPreset(preset: 'today' | '7d' | 'month' | '30d') {
  const now = new Date();
  const todayIso = toIsoDate(now);
  if (preset === 'today') {
    dateRange.value = { from: todayIso, to: todayIso };
  } else if (preset === '7d') {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 6);
    dateRange.value = { from: toIsoDate(start), to: todayIso };
  } else if (preset === '30d') {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 29);
    dateRange.value = { from: toIsoDate(start), to: todayIso };
  } else {
    dateRange.value = currentMonthRange();
  }
  periodMenuOpen.value = false;
  void loadAnalytics();
}

function onCalendarChange(val: DateRangeModel) {
  dateRange.value = val;
  if (val) {
    void loadAnalytics();
  }
}

let analyticsSeq = 0;
let drawerSeq = 0;

async function loadAnalytics() {
  const seq = ++analyticsSeq;
  loading.value = true;
  try {
    const { from, to } = normalizedRange.value;
    const res = await aiAssistantApi.getAnalytics({ dateFrom: from, dateTo: to });
    if (seq !== analyticsSeq) return;
    analytics.value = res;
  } catch (err: unknown) {
    if (seq !== analyticsSeq) return;
    FailAlert(err instanceof Error ? err.message : t('aiAssistant.analytics.loadError'));
  } finally {
    if (seq === analyticsSeq) {
      loading.value = false;
    }
  }
}

async function openUserDrawer(row: UserRow) {
  const seq = ++drawerSeq;
  selectedUser.value = row;
  drawerOpen.value = true;
  loadingLogs.value = true;
  userMessages.value = [];
  try {
    const { from, to } = normalizedRange.value;
    const msgs = await aiAssistantApi.getAdminUserMessages(row.username, {
      dateFrom: from,
      dateTo: to,
    });
    if (seq !== drawerSeq) return;
    userMessages.value = msgs;
  } catch (err: unknown) {
    if (seq !== drawerSeq) return;
    FailAlert(err instanceof Error ? err.message : t('aiAssistant.analytics.loadLogsError'));
  } finally {
    if (seq === drawerSeq) {
      loadingLogs.value = false;
    }
  }
}

const PeriodPickerHeaderButton = defineComponent({
  name: 'PeriodPickerHeaderButton',
  setup() {
    return () =>
      h(
        BaseButton,
        { variant: 'secondary', size: 'sm' },
        {
          default: () => [
            h(QIcon, { name: 'calendar_today', size: '15px' }),
            h('span', { class: 'q-ml-xs t-mono' }, periodLabel.value),
            h(QIcon, { name: 'expand_more', size: '16px', class: 'q-ml-xs' }),
          ],
          menu: () =>
            h(
              QMenu,
              {
                modelValue: periodMenuOpen.value,
                'onUpdate:modelValue': (v: boolean) => {
                  periodMenuOpen.value = v;
                },
                anchor: 'bottom right',
                self: 'top right',
                offset: [0, 6],
              },
              () =>
                h('div', { class: 'q-pa-sm', style: 'min-width: 290px' }, [
                  h('div', { class: 'row q-gutter-xs q-mb-sm' }, [
                    h(BaseButton, { variant: 'secondary', size: 'sm', onClick: () => applyPreset('today') }, () =>
                      t('aiAssistant.analytics.presetToday')
                    ),
                    h(BaseButton, { variant: 'secondary', size: 'sm', onClick: () => applyPreset('7d') }, () =>
                      t('aiAssistant.analytics.preset7d')
                    ),
                    h(BaseButton, { variant: 'secondary', size: 'sm', onClick: () => applyPreset('month') }, () =>
                      t('aiAssistant.analytics.presetMonth')
                    ),
                    h(BaseButton, { variant: 'secondary', size: 'sm', onClick: () => applyPreset('30d') }, () =>
                      t('aiAssistant.analytics.preset30d')
                    ),
                  ]),
                  h(QDate, {
                    modelValue: dateRange.value,
                    'onUpdate:modelValue': onCalendarChange,
                    range: true,
                    minimal: true,
                    flat: true,
                    mask: 'YYYY-MM-DD',
                  }),
                ])
            ),
        }
      );
  },
});

const RefreshAnalyticsButton = defineComponent({
  name: 'RefreshAnalyticsButton',
  setup() {
    return () =>
      h(
        BaseButton,
        { variant: 'secondary', size: 'sm', loading: loading.value, onClick: loadAnalytics },
        () => [h(QIcon, { name: 'refresh', size: '16px' }), h('span', { class: 'q-ml-xs' }, t('aiAssistant.analytics.refreshBtn'))]
      );
  },
});

useLiveReload([{ code: 'core', table: 'extensions' }], () => {
  void loadAnalytics();
});

onMounted(() => {
  registerAction({
    id: 'ai-analytics-period',
    component: PeriodPickerHeaderButton,
    order: 0,
  });
  registerAction({
    id: 'ai-analytics-refresh',
    component: RefreshAnalyticsButton,
    order: 1,
  });
  void loadAnalytics();
});
</script>

<style scoped>
.ai-page__content {
  width: 100%;
  padding: var(--p-5);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.ai-user-name {
  font-weight: 500;
  color: var(--p-ink);
}
.ai-cost-total {
  font-weight: 600;
  color: var(--p-ink);
}

.ai-drawer-section {
  padding-bottom: var(--p-4);
  margin-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}
.ai-drawer-section:last-child {
  border-bottom: none;
  margin-bottom: 0;
}
.ai-drawer-head-badge {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  margin-bottom: var(--p-3);
}
.ai-drawer-period {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
}
.ai-drawer-section__title {
  font-size: var(--p-fs-eyebrow);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--p-ink-2);
  margin-bottom: var(--p-3);
}
.ai-drawer-loading {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm, 13px);
}

.ai-log-list {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}
.ai-log-item {
  padding: var(--p-3);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-sm);
  background: var(--p-surface);
}
.ai-log-item--user {
  background: var(--p-surface-2);
}
.ai-log-item__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2);
  margin-bottom: var(--p-1);
}
.ai-log-item__role {
  font-size: var(--p-fs-meta);
  font-weight: 600;
  color: var(--p-ink);
}
.ai-log-item__time {
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
}
.ai-log-item__text {
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink);
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.45;
}
.ai-log-item__md {
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink);
  word-break: break-word;
  line-height: 1.5;
}
.ai-log-item__md :deep(.ai-md-p) {
  margin: 0 0 var(--p-2);
}
.ai-log-item__md :deep(.ai-md-p:last-child) {
  margin-bottom: 0;
}
.ai-log-item__md :deep(.ai-md-h) {
  margin: var(--p-2) 0 var(--p-1);
  font-weight: 600;
  color: var(--p-ink);
}
.ai-log-item__md :deep(.ai-md-list) {
  margin: var(--p-1) 0 var(--p-2);
  padding-left: var(--p-4);
}
.ai-log-item__md :deep(.ai-md-quote) {
  margin: var(--p-2) 0;
  padding: var(--p-2) var(--p-3);
  border-left: 3px solid var(--p-primary);
  background: var(--p-surface-2);
  border-radius: 0 var(--p-r-sm) var(--p-r-sm) 0;
}
.ai-log-item__md :deep(.ai-md-pre) {
  margin: var(--p-2) 0;
  padding: var(--p-2);
  border-radius: var(--p-r-sm);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  overflow-x: auto;
  font-size: var(--p-fs-meta);
}
.ai-log-item__md :deep(.ai-md-table-wrap) {
  width: 100%;
  overflow-x: auto;
  margin: var(--p-2) 0;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-sm);
}
.ai-log-item__md :deep(.ai-md-table) {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--p-fs-meta);
}
.ai-log-item__md :deep(.ai-md-table th),
.ai-log-item__md :deep(.ai-md-table td) {
  padding: var(--p-1) var(--p-2);
  border-bottom: 1px solid var(--p-line);
}
.ai-log-item__md :deep(.ai-md-table th) {
  background: var(--p-surface-2);
  color: var(--p-ink-2);
  font-weight: 600;
}
.ai-log-item__md :deep(.ai-md-table tbody tr:last-child td) {
  border-bottom: none;
}
.ai-log-item__foot {
  margin-top: var(--p-2);
  font-size: var(--p-fs-meta);
  color: var(--p-ink-2);
}
</style>
