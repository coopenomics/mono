<template lang="pug">
.cell-month(:class='classes' @click='onClick')
  .cell-inner(v-if='primary')
    .ci-label {{ label }}
    span.ci-dot(v-if='isSubmittedLike(primary.status)')
    q-icon.ci-icon(v-else :name='statusIcon(primary.status)')
    q-tooltip {{ tooltip }}

    q-menu(v-if='entries.length > 1' anchor='top left' self='bottom left')
      q-list.calendar-cell__menu-list(dense)
        q-item-label(header) {{ $t('reports.calendarCell.monthMenuHeader') }}
        q-item(
          v-for='entry in entries'
          :key='entry.periodCode ?? entry.label'
          clickable
          v-close-popup
          @click='emit("select", entry)'
        )
          q-item-section
            q-item-label {{ entry.label }}
            q-item-label(caption) {{ $t('reports.calendarCell.entryCaption', { dueDate: entry.dueDate, status: statusLabel(entry.status) }) }}
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Zeus } from '@coopenomics/sdk'
import type { IReportCalendarPeriodEntry, IReportCalendarRow } from 'src/entities/Report'
import { t } from '../../i18n'

const props = defineProps<{
  row: IReportCalendarRow
  month: number
  currentMonth?: boolean
  /** Сроки, приходящиеся на этот месяц: пусто, один или несколько. */
  entries: IReportCalendarPeriodEntry[]
}>()

const emit = defineEmits<(e: 'select', entry: IReportCalendarPeriodEntry) => void>()

const STATUS_PRIORITY: string[] = [
  Zeus.CalendarEntryStatus.OVERDUE,
  Zeus.CalendarEntryStatus.DRAFT,
  Zeus.CalendarEntryStatus.EMPTY,
  Zeus.CalendarEntryStatus.SUBMITTED,
  Zeus.CalendarEntryStatus.SUBMITTED_EXTERNALLY,
  Zeus.CalendarEntryStatus.NOT_REQUIRED,
  Zeus.CalendarEntryStatus.NO_DATA,
  Zeus.CalendarEntryStatus.BEFORE_REGISTRATION,
]

const primary = computed<IReportCalendarPeriodEntry | undefined>(() => {
  if (!props.entries.length) return undefined
  return [...props.entries].sort(
    (a, b) => STATUS_PRIORITY.indexOf(a.status) - STATUS_PRIORITY.indexOf(b.status),
  )[0]
})

const hasMultiplePerMonth = computed(() => props.row.periodKind === 'semi-monthly')

const label = computed(() => {
  if (!props.entries.length) return ''
  if (!hasMultiplePerMonth.value) return primary.value?.label ?? ''
  const count = props.entries.length
  return `${count} ${count === 1 ? t('reports.calendarCell.reportCount.one') : t('reports.calendarCell.reportCount.other')}`
})

function isBeforeRegistration(status: string): boolean {
  return status === Zeus.CalendarEntryStatus.BEFORE_REGISTRATION
}

const classes = computed<Record<string, boolean>>(() => ({
  active: !!primary.value && !isBeforeRegistration(primary.value.status),
  'cell-month--current': Boolean(props.currentMonth),
  [`status-${primary.value?.status ?? 'EMPTY'}`]: !!primary.value,
}))

const STATUS_RU: Record<string, string> = {
  [Zeus.CalendarEntryStatus.SUBMITTED]: t('reports.calendarCell.status.submitted'),
  [Zeus.CalendarEntryStatus.SUBMITTED_EXTERNALLY]: t('reports.calendarCell.status.submittedExternally'),
  [Zeus.CalendarEntryStatus.DRAFT]: t('reports.calendarCell.status.draft'),
  [Zeus.CalendarEntryStatus.OVERDUE]: t('reports.calendarCell.status.overdue'),
  [Zeus.CalendarEntryStatus.NOT_REQUIRED]: t('reports.calendarCell.status.notRequired'),
  [Zeus.CalendarEntryStatus.EMPTY]: t('reports.calendarCell.status.empty'),
  [Zeus.CalendarEntryStatus.BEFORE_REGISTRATION]: t('reports.calendarCell.status.beforeRegistration'),
  [Zeus.CalendarEntryStatus.NO_DATA]: t('reports.calendarCell.status.noData'),
}

function statusLabel(status: string): string {
  return STATUS_RU[status] ?? status
}

const tooltip = computed(() => {
  if (!primary.value) return ''
  if (props.entries.length > 1) {
    const lines = props.entries.map(
      (e) => t('reports.calendarCell.tooltipLine', { label: e.label, dueDate: e.dueDate, status: statusLabel(e.status) }),
    )
    return `${props.row.shortName}\n${lines.join('\n')}`
  }
  return (
    `${props.row.shortName}: ${primary.value.label}\n` +
    t('reports.calendarCell.tooltipSingle', { dueDate: primary.value.dueDate, status: statusLabel(primary.value.status) })
  )
})

function isSubmittedLike(status: string): boolean {
  return (
    status === Zeus.CalendarEntryStatus.SUBMITTED ||
    status === Zeus.CalendarEntryStatus.SUBMITTED_EXTERNALLY
  )
}

function statusIcon(status: string): string {
  switch (status) {
    case Zeus.CalendarEntryStatus.DRAFT: return 'edit'
    case Zeus.CalendarEntryStatus.OVERDUE: return 'warning'
    case Zeus.CalendarEntryStatus.NOT_REQUIRED: return 'cancel'
    case Zeus.CalendarEntryStatus.BEFORE_REGISTRATION: return 'remove'
    case Zeus.CalendarEntryStatus.NO_DATA: return 'do_not_disturb_alt'
    default: return 'radio_button_unchecked'
  }
}

function onClick() {
  const entry = primary.value
  if (!entry) return
  if (isBeforeRegistration(entry.status)) return
  if (props.entries.length > 1) return
  emit('select', entry)
}
</script>

<style scoped lang="scss">
.calendar-cell__menu-list {
  min-width: 220px;
}

.cell-month {
  background: var(--p-surface);
  min-height: 52px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: default;
  transition: background var(--p-dur-fast, 150ms);

  &--current {
    background: var(--p-surface-2);
  }

  .cell-inner {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 5px 8px;
    border-radius: var(--p-r-xs, 6px);
    min-width: 50px;
  }

  .ci-label {
    font-size: 11px;
    font-weight: 500;
    line-height: 1.1;
    text-align: center;
  }

  .ci-icon {
    font-size: 14px;
  }

  .ci-dot {
    width: 10px;
    height: 10px;
    border-radius: var(--p-r-pill);
    background: var(--p-pos);
    box-shadow: 0 0 0 2px var(--p-pos-soft);
  }

  &.active {
    cursor: pointer;

    &:hover {
      background: var(--p-primary-soft);
    }
  }

  &.status-SUBMITTED .cell-inner {
    color: var(--p-pos);
    background: transparent;
  }

  &.status-SUBMITTED_EXTERNALLY .cell-inner {
    color: var(--p-pos);
    background: transparent;
    opacity: 0.85;
  }

  &.status-SUBMITTED_EXTERNALLY .ci-dot {
    background: transparent;
    border: 2px solid var(--p-pos);
    box-shadow: 0 0 0 2px var(--p-pos-soft);
  }

  &.status-DRAFT .cell-inner {
    color: var(--p-warn);
    background: var(--p-warn-soft);
  }

  &.status-OVERDUE .cell-inner {
    color: var(--p-surface);
    background: var(--p-neg);
    font-weight: 600;
  }

  &.status-OVERDUE .ci-icon {
    color: var(--p-surface);
  }

  &.status-NOT_REQUIRED .cell-inner {
    color: var(--p-ink-2);
    background: var(--p-surface-2);
    opacity: 0.85;
  }

  &.status-NO_DATA .cell-inner {
    color: var(--p-ink-3);
    background: transparent;
    opacity: 0.75;
  }

  &.status-EMPTY .cell-inner {
    color: var(--p-ink-2);
    background: var(--p-surface-2);
    border: 1px solid var(--p-line);
  }

  &.cell-month--current.status-EMPTY .cell-inner {
    background: var(--p-surface);
    border-color: var(--p-primary-line);
    color: var(--p-ink);
  }

  &.status-BEFORE_REGISTRATION {
    cursor: default;

    .cell-inner {
      color: var(--p-ink-3);
      background: transparent;
    }

    &:hover {
      background: inherit;
    }
  }
}
</style>
