<template lang="pug">
.reports-calendar
  //- Зона 1: сводка состояния сдачи за выбранный год (3 горизонтальных WalletCard).
  .wallet-grid.reports-calendar__metrics
    WalletCard(
      program='wallet'
      icon='warning_amber'
      :title='$t("reports.reportsCalendar.metric.overdueTitle")'
      :subtitle='summary.overdue > 0 ? $t("reports.reportsCalendar.metric.overdueSubtitle") : $t("reports.reportsCalendar.metric.overdueClearSubtitle")'
      :balance='String(summary.overdue)'
      symbol=''
      :loading='firstLoad'
    )
    WalletCard(
      program='generator'
      icon='event_note'
      :title='$t("reports.reportsCalendar.metric.dueNowTitle")'
      :subtitle='$t("reports.reportsCalendar.metric.dueNowSubtitle")'
      :balance='String(summary.dueNow)'
      symbol=''
      :loading='firstLoad'
    )
    WalletCard(
      program='blagorost'
      icon='task_alt'
      :title='$t("reports.reportsCalendar.metric.submittedTitle")'
      :subtitle='$t("reports.reportsCalendar.metric.submittedSubtitle", { year })'
      :balance='submittedValue'
      symbol=''
      :loading='firstLoad'
    )

  //- Зона 2: матрица 12 месяцев с выделением текущего месяца и легендой статусов.
  BaseCard.reports-calendar__card
    template(#head)
      .reports-calendar__head
        .reports-calendar__title {{ $t('reports.reportsCalendar.title', { year }) }}
        .reports-calendar__legend
          span.legend-item
            span.legend-dot.legend-dot--submitted
            span {{ $t('reports.reportsCalendar.legend.submitted') }}
          span.legend-item
            span.legend-dot.legend-dot--external
            span {{ $t('reports.reportsCalendar.legend.submittedExternally') }}
          span.legend-item
            span.legend-dot.legend-dot--draft
            span {{ $t('reports.reportsCalendar.legend.draft') }}
          span.legend-item
            span.legend-dot.legend-dot--overdue
            span {{ $t('reports.reportsCalendar.legend.overdue') }}
          span.legend-item
            span.legend-dot.legend-dot--empty
            span {{ $t('reports.reportsCalendar.legend.empty') }}
          span.legend-item
            span.legend-dot.legend-dot--nodata
            span {{ $t('reports.reportsCalendar.legend.noData') }}

    template(#actions)
      .calendar-controls
        .calendar-nav
          BaseButton(
            variant='secondary'
            size='sm'
            icon-only
            :aria-label='$t("reports.reportsCalendar.prevYearLabel")'
            @click='changeYear(-1)'
          )
            template(#icon-left)
              q-icon(name='chevron_left' size='18px')
            q-tooltip {{ $t('reports.reportsCalendar.prevYearLabel') }}
          span.calendar-nav__year {{ year }}
          BaseButton(
            variant='secondary'
            size='sm'
            icon-only
            :aria-label='$t("reports.reportsCalendar.nextYearLabel")'
            @click='changeYear(1)'
          )
            template(#icon-left)
              q-icon(name='chevron_right' size='18px')
            q-tooltip {{ $t('reports.reportsCalendar.nextYearLabel') }}
        BaseButton(
          v-if='year !== currentYear'
          variant='secondary'
          size='sm'
          @click='resetYear'
        ) {{ $t('reports.reportsCalendar.currentYearLabel') }}
        BaseButton(
          variant='secondary'
          size='sm'
          icon-only
          :loading='manualRefreshing'
          :aria-label='$t("reports.reportsCalendar.refreshLabel")'
          @click='reload()'
        )
          template(#icon-left)
            q-icon(name='refresh' size='18px')
          q-tooltip {{ $t('reports.reportsCalendar.refreshLabel') }}

    .calendar-skeleton(v-if='firstLoad && !rows.length')
      q-skeleton(v-for='n in 6' :key='n' type='rect' height='48px')

    .calendar-scroll(v-else-if='rows.length')
      .calendar-grid
        .ch-corner
        .ch-month(
          v-for='(m, i) in MONTH_LABELS'
          :key='i'
          :class='{ "ch-month--current": isCurrentMonth(i + 1) }'
        ) {{ m }}

        template(v-for='row in rows' :key='row.reportType')
          .cell-name
            .rt-short {{ row.shortName }}
            .rt-kind {{ kindLabel(row.periodKind) }}

          //- Одна ячейка на месяц у всех форм. У уведомления по НДФЛ в месяц
          //- попадает несколько сроков — выбор открывается по клику.
          CalendarCell(
            v-for='month in 12'
            :key='month'
            :row='row'
            :month='month'
            :current-month='isCurrentMonth(month)'
            :entries='cellsAtMonth(row, month)'
            @select='entry => onEntryClick(row, entry)'
          )

    EmptyState(
      v-else-if='!loading'
      :title='$t("reports.reportsCalendar.emptyState")'
    )
      template(#icon)
        q-icon(name='event_busy' size='24px')

  //- Зона 3: ближайшие сроки и просрочки — открытие формы в один клик.
  BaseCard.reports-calendar__upcoming(
    v-if='!firstLoad && upcomingItems.length'
    :title='$t("reports.reportsCalendar.upcoming.title")'
    :subtitle='$t("reports.reportsCalendar.upcoming.subtitle", { year })'
  )
    .upcoming-list
      .upcoming-row(
        v-for='item in upcomingItems'
        :key='`${item.row.reportType}-${item.entry.periodCode ?? item.entry.label}-${item.entry.dueDate}`'
        @click='onEntryClick(item.row, item.entry)'
      )
        .upcoming-row__main
          .upcoming-row__title {{ item.row.shortName }}
          .upcoming-row__meta
            span {{ item.entry.label }}
            span ·
            span.upcoming-row__due {{ $t('reports.reportsCalendar.upcoming.dueDatePrefix', { date: formatDueDate(item.entry.dueDate) }) }}
        .upcoming-row__side
          BaseBadge(:variant='upcomingBadgeVariant(item.entry.status)')
            | {{ upcomingBadgeLabel(item.entry.status) }}
          BaseButton(
            variant='secondary'
            size='sm'
            @click.stop='onEntryClick(item.row, item.entry)'
          ) {{ $t('reports.reportsCalendar.upcoming.openAction') }}
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Zeus } from '@coopenomics/sdk'
import { useLiveReload } from 'src/shared/lib/realtime'
import { REPORT_DOCS_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live'
import { useFirstLoad } from 'src/shared/lib/composables'
import { BaseBadge, BaseButton, BaseCard, EmptyState, type BaseBadgeVariant } from '@coopenomics/ui-kit'
import { WalletCard } from 'src/shared/ui/domain'
import { FailAlert } from 'src/shared/api'
import {
  useReportStore,
  type IReportCalendarRow,
  type IReportCalendarPeriodEntry,
  type IReportType,
} from 'src/entities/Report'
import CalendarCell from './CalendarCell.vue'
import { t } from '../../i18n'

const MONTH_LABELS = [
  t('reports.reportsCalendar.month.jan'), t('reports.reportsCalendar.month.feb'), t('reports.reportsCalendar.month.mar'), t('reports.reportsCalendar.month.apr'), t('reports.reportsCalendar.month.may'), t('reports.reportsCalendar.month.jun'),
  t('reports.reportsCalendar.month.jul'), t('reports.reportsCalendar.month.aug'), t('reports.reportsCalendar.month.sep'), t('reports.reportsCalendar.month.oct'), t('reports.reportsCalendar.month.nov'), t('reports.reportsCalendar.month.dec'),
]

const NON_REQUIRED_STATUSES = new Set<string>([
  Zeus.CalendarEntryStatus.BEFORE_REGISTRATION,
  Zeus.CalendarEntryStatus.NOT_REQUIRED,
  Zeus.CalendarEntryStatus.NO_DATA,
])

const SUBMITTED_STATUSES = new Set<string>([
  Zeus.CalendarEntryStatus.SUBMITTED,
  Zeus.CalendarEntryStatus.SUBMITTED_EXTERNALLY,
])

const reportStore = useReportStore()

const emit = defineEmits<{
  (e: 'select', payload: { reportType: IReportType; year: number; period: number | null }): void
}>()

const now = new Date()
const currentYear = now.getFullYear()
const currentMonth = now.getMonth() + 1

const year = ref(currentYear)
const rows = ref<IReportCalendarRow[]>([])
const loading = ref(true)
const firstLoad = useFirstLoad(loading)
const manualRefreshing = ref(false)

function isCurrentMonth(month: number): boolean {
  return year.value === currentYear && month === currentMonth
}

const allEntries = computed(() =>
  rows.value.flatMap((row) => row.periods.map((entry) => ({ row, entry }))),
)

const summary = computed(() => {
  let overdue = 0
  let dueNow = 0
  let submitted = 0
  let required = 0

  for (const { entry } of allEntries.value) {
    if (NON_REQUIRED_STATUSES.has(entry.status)) continue
    required += 1
    if (SUBMITTED_STATUSES.has(entry.status)) {
      submitted += 1
    } else if (entry.status === Zeus.CalendarEntryStatus.OVERDUE) {
      overdue += 1
    } else if (
      entry.status === Zeus.CalendarEntryStatus.DRAFT ||
      (year.value === currentYear && entry.dueMonth === currentMonth && entry.status === Zeus.CalendarEntryStatus.EMPTY)
    ) {
      dueNow += 1
    }
  }

  return { overdue, dueNow, submitted, required }
})

const submittedValue = computed(() => {
  if (summary.value.required === 0) return '—'
  return t('reports.reportsCalendar.metric.submittedValue', {
    done: summary.value.submitted,
    total: summary.value.required,
  })
})

function dueDateSortKey(raw: string): number {
  const iso = Date.parse(raw)
  if (!Number.isNaN(iso)) return iso
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw.trim())
  if (match) return Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]))
  return Number.MAX_SAFE_INTEGER
}

function formatDueDate(raw: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim())
  if (match) return `${match[3]}.${match[2]}.${match[1]}`
  return raw
}

const ACTIONABLE_PRIORITY: Record<string, number> = {
  [Zeus.CalendarEntryStatus.OVERDUE]: 0,
  [Zeus.CalendarEntryStatus.DRAFT]: 1,
  [Zeus.CalendarEntryStatus.EMPTY]: 2,
}

const upcomingItems = computed(() =>
  allEntries.value
    .filter(({ entry }) => entry.status in ACTIONABLE_PRIORITY)
    .sort((a, b) => {
      const pa = ACTIONABLE_PRIORITY[a.entry.status] ?? 9
      const pb = ACTIONABLE_PRIORITY[b.entry.status] ?? 9
      if (pa !== pb) return pa - pb
      return dueDateSortKey(a.entry.dueDate) - dueDateSortKey(b.entry.dueDate)
    })
    .slice(0, 5),
)

function upcomingBadgeVariant(status: string): BaseBadgeVariant {
  if (status === Zeus.CalendarEntryStatus.OVERDUE) return 'neg'
  if (status === Zeus.CalendarEntryStatus.DRAFT) return 'warn'
  return 'neutral'
}

function upcomingBadgeLabel(status: string): string {
  if (status === Zeus.CalendarEntryStatus.OVERDUE) return t('reports.calendarCell.status.overdue')
  if (status === Zeus.CalendarEntryStatus.DRAFT) return t('reports.calendarCell.status.draft')
  return t('reports.reportsCalendar.upcoming.statusDue')
}

async function reload(silent = false): Promise<void> {
  if (!silent) {
    if (rows.value.length) manualRefreshing.value = true
    loading.value = true
  }
  try {
    rows.value = await reportStore.loadCalendar(year.value)
  } catch (e) {
    if (!silent) FailAlert(e, t('reports.reportsCalendar.loadError'))
  } finally {
    loading.value = false
    manualRefreshing.value = false
  }
}

function changeYear(delta: number): void {
  year.value += delta
}

function resetYear(): void {
  year.value = currentYear
}

watch(year, () => void reload())
onMounted(() => void reload())

/** Сроки, приходящиеся на месяц: пусто, один или несколько. */
function cellsAtMonth(row: IReportCalendarRow, month: number): IReportCalendarPeriodEntry[] {
  return row.periods.filter((p) => p.dueMonth === month)
}

function kindLabel(kind: string): string {
  return (
    {
      yearly: t('reports.reportsCalendar.periodKind.yearly'),
      quarterly: t('reports.reportsCalendar.periodKind.quarterly'),
      monthly: t('reports.reportsCalendar.periodKind.monthly'),
      'semi-monthly': t('reports.reportsCalendar.periodKind.semiMonthly'),
    }[kind] ?? kind
  )
}

function onEntryClick(row: IReportCalendarRow, entry: IReportCalendarPeriodEntry): void {
  emit('select', {
    reportType: row.reportType as IReportType,
    year: entry.reportYear,
    period: entry.periodCode ?? null,
  })
}

defineExpose({ reload })
useLiveReload(REPORT_DOCS_LIVE_TABLES, () => reload(true))
</script>

<style scoped lang="scss">
.reports-calendar {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  font-size: var(--p-fs-body-sm);
}

.reports-calendar__metrics {
  grid-template-columns: repeat(3, minmax(0, 1fr));

  @media (max-width: 1024px) {
    grid-template-columns: 1fr;
  }
}

.reports-calendar__head {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.reports-calendar__title {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
}

.reports-calendar__legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-2) var(--p-4);
  font-size: var(--p-fs-meta);
  color: var(--p-ink-3);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: var(--p-r-pill);
  flex-shrink: 0;

  &--submitted {
    background: var(--p-pos);
  }

  &--external {
    background: transparent;
    border: 2px solid var(--p-pos);
  }

  &--draft {
    background: var(--p-warn);
  }

  &--overdue {
    background: var(--p-neg);
  }

  &--empty {
    background: transparent;
    border: 1.5px solid var(--p-ink-3);
  }

  &--nodata {
    background: var(--p-line-2);
  }
}

.calendar-controls {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
}

.calendar-nav {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
}

.calendar-nav__year {
  min-width: 48px;
  text-align: center;
  font-size: var(--p-fs-body);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.calendar-skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.calendar-scroll {
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

.calendar-grid {
  display: grid;
  grid-template-columns: 184px repeat(12, minmax(56px, 1fr));
  gap: 1px;
  background: var(--p-line);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  min-width: 900px;
  overflow: hidden;
}

.ch-corner {
  background: var(--p-surface-2);
}

.ch-month {
  background: var(--p-surface-2);
  padding: 10px 4px;
  text-align: center;
  font-weight: 600;
  font-size: var(--p-fs-eyebrow);
  text-transform: uppercase;
  letter-spacing: var(--p-ls-eyebrow);
  color: var(--p-ink-3);

  &--current {
    background: var(--p-primary-soft);
    color: var(--p-primary);
    box-shadow: inset 0 2px 0 var(--p-primary);
  }
}

.cell-name {
  background: var(--p-surface);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;

  .rt-short {
    font-weight: 600;
    color: var(--p-ink);
  }

  .rt-kind {
    font-size: var(--p-fs-meta);
    color: var(--p-ink-3);
  }
}

.upcoming-list {
  display: flex;
  flex-direction: column;
}

.upcoming-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-4);
  padding: var(--p-3) 0;
  border-top: 1px solid var(--p-line);
  cursor: pointer;

  &:first-child {
    border-top: 0;
    padding-top: 0;
  }

  &:last-child {
    padding-bottom: 0;
  }

  @media (max-width: 600px) {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--p-2);
  }
}

.upcoming-row__main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.upcoming-row__title {
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}

.upcoming-row__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.upcoming-row__due {
  font-variant-numeric: tabular-nums;
}

.upcoming-row__side {
  display: inline-flex;
  align-items: center;
  gap: var(--p-3);
  flex-shrink: 0;
}
</style>
