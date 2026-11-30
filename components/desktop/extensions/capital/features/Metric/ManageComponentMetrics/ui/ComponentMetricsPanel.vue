<template lang="pug">
.metrics-panel
  .metrics-panel__head
    .metrics-panel__title {{ $t('capital.componentMetricsPanel.title') }}

  .metrics-panel__list.row.q-col-gutter-md(v-if='!isLoading && metricList.length')
    .col-12.col-md-6(v-for='metric in metricList', :key='metric.metric_hash')
      .metric-item
        .metric-item__header
          .metric-item__title {{ metric.title }}
          .metric-item__marks
            BaseBadge(v-if='metric.status === archivedStatus', variant='neutral') {{ $t('capital.componentMetricsPanel.archiveTag') }}
            BaseBadge(:variant='seriesModeVariant(metric.series_mode)') {{ seriesModeLabel(metric.series_mode) }}

        .metric-item__progress
          .metric-item__values
            span.metric-item__fact {{ metric.fact }}
            span.metric-item__sep &nbsp;/&nbsp;
            span.metric-item__target {{ metric.target_value }} {{ metric.unit }}
          q-linear-progress(
            :value='progressValue(metric)',
            color='primary',
            track-color='grey-3',
            rounded
            size='6px'
          )

        MetricSeriesPanel(:metric-hash='metric.metric_hash')

  .metrics-panel__empty(v-else-if='!isLoading && !metricList.length')
    EmptyState(:title='$t("capital.componentMetricsPanel.emptyHint")')
      template(#icon)
        q-icon(name='bar_chart', size='32px')

  .metrics-panel__skel.row.q-col-gutter-md(v-if='isLoading')
    .col-12.col-md-6(v-for='i in 4', :key='i')
      .skel
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useLiveReload } from 'src/shared/lib/realtime';
import { CAPITAL_LIVE_TABLES } from 'app/extensions/capital/shared/lib/live';
import { Zeus } from '@coopenomics/sdk';
import { BaseBadge, EmptyState } from '@coopenomics/ui-kit';
import { MetricSeriesPanel } from '../../ViewMetricSeries';
import { useManageComponentMetrics } from '../model';
import { t } from '../../../../i18n';

const props = defineProps<{
  projectHash: string;
}>();

const {
  isLoading,
  metrics,
  loadMetrics,
} = useManageComponentMetrics(props.projectHash);

const archivedStatus = Zeus.MetricStatus.ARCHIVED;

const metricList = computed(() =>
  metrics().filter((m) => m.status !== archivedStatus),
);

/** Как в «Плане»: RATE — дельты, LEVEL — абсолютное значение. */
const seriesModeLabel = (mode: Zeus.ModelTypes['MetricSeriesMode']) =>
  mode === Zeus.MetricSeriesMode.LEVEL ? t('capital.componentMetricsPanel.levelLabel') : t('capital.componentMetricsPanel.changesLabel');

const seriesModeVariant = (
  mode: Zeus.ModelTypes['MetricSeriesMode'],
): 'info' | 'accent' =>
  mode === Zeus.MetricSeriesMode.LEVEL ? 'accent' : 'info';

const progressValue = (metric: { fact: number; target_value: number }) => {
  if (!metric.target_value) return 0;
  return Math.min(metric.fact / metric.target_value, 1);
};

// Метрики компонента живут по ленте изменений Благороста.
useLiveReload(CAPITAL_LIVE_TABLES, () => loadMetrics());

onMounted(async () => {
  await loadMetrics();
});
</script>

<style lang="scss" scoped>
.metrics-panel {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding: var(--p-3) var(--p-4);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  background: var(--p-surface);
}

.metrics-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.metrics-panel__title {
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink);
}

.metric-item {
  height: 100%;
  padding: var(--p-3) var(--p-4);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.metric-item__header {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

.metric-item__title {
  flex: 1;
  min-width: 0;
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  color: var(--p-ink);
}

.metric-item__marks {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  flex-shrink: 0;
  margin-left: auto;
}

.metric-item__progress {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.metric-item__values {
  display: flex;
  flex-wrap: wrap;
  font-size: var(--p-fs-caption);
  color: var(--p-ink-2);
}

.metric-item__fact {
  font-family: var(--p-mono);
  font-weight: 600;
  color: var(--p-ink);
}

.metric-item__sep {
  color: var(--p-line-2);
}

.metric-item__target {
  font-family: var(--p-mono);
  color: var(--p-ink-3);
}

.metrics-panel__empty {
  padding: var(--p-2) 0;
}
</style>
