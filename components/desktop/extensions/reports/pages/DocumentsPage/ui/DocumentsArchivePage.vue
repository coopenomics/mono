<template lang="pug">
//- Архив сгенерированных отчётов.
//- Единая панель фильтров FilterBar (поиск + тип отчёта + год) → BaseTable (или EmptyState).
.documents-archive
  FilterBar(
    :search='searchQuery'
    :search-placeholder='$t("reports.documentsArchivePage.searchPlaceholder")'
    :filters='filterDefinitions'
    :model-value='filterModel'
    @update:search='onSearchUpdate'
    @update:model-value='onFilterModelUpdate'
    @reset='resetFilters'
  )

  BaseTable(
    v-if='firstLoad || visibleItems.length'
    :columns='archiveColumns'
    :rows='visibleItems'
    row-key='id'
    :loading='firstLoad'
    :skeleton-rows='6'
    min-width='760px'
  )
    template(#cell-reportType='{ row }')
      span.documents-archive__type-label {{ reportLabel(row.reportType) }}

    template(#cell-year='{ row }')
      span.documents-archive__year {{ row.year }}

    template(#cell-fileName='{ row }')
      span.documents-archive__file {{ row.fileName }}

    template(#cell-valid='{ row }')
      BaseBadge(:variant='row.isValid ? "pos" : "neg"')
        | {{ row.isValid ? $t('reports.documentsArchivePage.validLabel') : $t('reports.documentsArchivePage.errorsLabel') }}

    template(#cell-createdAt='{ row }')
      span.documents-archive__date {{ formatDate(row.createdAt) }}

    template(#cell-actions='{ row }')
      BaseButton(
        variant='secondary'
        size='sm'
        @click='downloadArchive(row.id)'
      )
        template(#icon-left)
          q-icon(name='download' size='16px')
        | XML

    template(v-if='reportStore.archive.total > PAGE_SIZE' #footer)
      TablePager(
        :page='page'
        :rows-per-page='PAGE_SIZE'
        :rows-number='reportStore.archive.total'
        :label='$t("reports.documentsArchivePage.column.archive")'
        @update:page='onPageChange'
      )

  EmptyState(
    v-else
    :title='hasAnyFilter ? $t("reports.documentsArchivePage.emptyFilteredTitle") : $t("reports.documentsArchivePage.title")'
    :body='hasAnyFilter ? $t("reports.documentsArchivePage.emptyFilteredBody") : $t("reports.documentsArchivePage.emptyBody")'
  )
    template(#icon)
      q-icon(:name='hasAnyFilter ? "filter_alt_off" : "inventory_2"' size='22px')
    template(#action)
      BaseButton(
        v-if='hasAnyFilter'
        variant='secondary'
        size='sm'
        @click='resetFilters'
      ) {{ $t('reports.documentsArchivePage.resetFiltersAction') }}
      BaseButton(
        v-else
        variant='primary'
        size='sm'
        @click='goToCalendar'
      ) {{ $t('reports.documentsArchivePage.goToCalendarAction') }}
</template>

<script setup lang="ts">
import { ref, computed, onMounted, reactive } from 'vue'
import { useRouter } from 'vue-router'
import { useLiveReload } from 'src/shared/lib/realtime'
import { REPORT_DOCS_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live'
import { uiLocale } from 'src/shared/i18n'
import { storeToRefs } from 'pinia'
import { FailAlert } from 'src/shared/api'
import { useFirstLoad } from 'src/shared/lib/composables'
import {
  useReportStore,
  type IReportType,
} from 'src/entities/Report'
import { BaseBadge, BaseButton, BaseTable, EmptyState, TablePager } from '@coopenomics/ui-kit'
import type { BaseSelectOption, BaseTableColumn } from '@coopenomics/ui-kit'
import { FilterBar } from 'src/shared/ui/domain/FilterBar'
import type { FilterDefinition, FilterValues } from 'src/shared/ui/domain/FilterBar'
import { t as i18nT } from '../../../i18n'

const PAGE_SIZE = 20
const MVP_REPORT_TYPES = ['BUHOTCH', 'NDFL6', 'RSV', 'PSV', 'FSS4'] as IReportType[]
const CURRENT_YEAR = new Date().getFullYear()
const START_YEAR = 2023

const REPORT_TYPE_LABELS: Record<string, string> = {
  BUHOTCH: i18nT('reports.documentsArchivePage.reportType.buhotch'),
  NDFL6: i18nT('reports.documentsArchivePage.reportType.ndfl6'),
  RSV: i18nT('reports.documentsArchivePage.reportType.rsv'),
  DUSN: i18nT('reports.documentsArchivePage.reportType.dusn'),
  FSS4: i18nT('reports.documentsArchivePage.reportType.efs1'),
  PSV: i18nT('reports.documentsArchivePage.reportType.psv'),
  UV_VZNOSY: i18nT('reports.documentsArchivePage.reportType.uvVznosy'),
  UUSN: i18nT('reports.documentsArchivePage.reportType.usn'),
}

function reportLabel(type: string, fallbackName?: string): string {
  return REPORT_TYPE_LABELS[type] ?? fallbackName ?? type
}

const router = useRouter()
const reportStore = useReportStore()
const { reports, archiveLoading } = storeToRefs(reportStore)
const firstLoad = useFirstLoad(archiveLoading)

const page = ref(1)
const searchQuery = ref('')
const archiveFilter = reactive<{ reportType: IReportType | null; year: number | null }>({
  reportType: null,
  year: null,
})

const hasAnyFilter = computed(
  () =>
    archiveFilter.reportType !== null ||
    archiveFilter.year !== null ||
    searchQuery.value.trim().length > 0,
)

const archiveColumns: BaseTableColumn[] = [
  { key: 'reportType', label: i18nT('reports.documentsArchivePage.column.type'), width: '180px' },
  { key: 'year', label: i18nT('reports.documentsArchivePage.column.year'), align: 'center', width: '80px', nowrap: true },
  { key: 'period', label: i18nT('reports.documentsArchivePage.column.period'), align: 'center', width: '110px', nowrap: true },
  { key: 'fileName', label: i18nT('reports.documentsArchivePage.column.file') },
  { key: 'valid', label: i18nT('reports.documentsArchivePage.column.validation'), align: 'center', width: '120px', nowrap: true },
  { key: 'createdAt', label: i18nT('reports.documentsArchivePage.column.generatedAt'), width: '155px', nowrap: true },
  { key: 'actions', label: '', align: 'right', width: '110px', nowrap: true },
]

const archiveTypeOptions = computed<BaseSelectOption[]>(() =>
  MVP_REPORT_TYPES.map((type) => {
    const found = reports.value.find((r) => r.type === type)
    return { label: reportLabel(type, found?.name), value: type }
  }),
)

const yearOptions = computed<BaseSelectOption[]>(() => {
  const out: BaseSelectOption[] = []
  for (let y = CURRENT_YEAR; y >= START_YEAR; y -= 1) {
    out.push({ label: String(y), value: y })
  }
  return out
})

const filterDefinitions = computed<FilterDefinition[]>(() => [
  {
    key: 'reportType',
    label: i18nT('reports.documentsArchivePage.reportTypeFilterLabel'),
    options: archiveTypeOptions.value,
  },
  {
    key: 'year',
    label: i18nT('reports.documentsArchivePage.yearFilterLabel'),
    options: yearOptions.value,
  },
])

const filterModel = computed<FilterValues>(() => {
  const values: FilterValues = {}
  if (archiveFilter.reportType) values.reportType = archiveFilter.reportType
  if (archiveFilter.year !== null) values.year = archiveFilter.year
  return values
})

const visibleItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return reportStore.archive.items
  return reportStore.archive.items.filter((row) => {
    const label = reportLabel(row.reportType).toLowerCase()
    const file = (row.fileName ?? '').toLowerCase()
    const yearStr = String(row.year ?? '')
    const periodStr = String(row.period ?? '').toLowerCase()
    return label.includes(q) || file.includes(q) || yearStr.includes(q) || periodStr.includes(q)
  })
})

function formatDate(d: string | Date): string {
  return new Date(d).toLocaleString(uiLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

async function loadArchive(): Promise<void> {
  try {
    await reportStore.loadArchive({
      reportType: archiveFilter.reportType ?? undefined,
      year: archiveFilter.year ?? undefined,
      limit: PAGE_SIZE,
      offset: (page.value - 1) * PAGE_SIZE,
    })
  } catch (e) {
    FailAlert(e, i18nT('reports.documentsArchivePage.column.archive'))
  }
}

function onSearchUpdate(val: string): void {
  searchQuery.value = val
}

function onFilterModelUpdate(next: FilterValues): void {
  const nextType = typeof next.reportType === 'string' && next.reportType ? (next.reportType as IReportType) : null
  const nextYear = typeof next.year === 'number' ? next.year : typeof next.year === 'string' && next.year ? Number(next.year) : null
  const changed = nextType !== archiveFilter.reportType || nextYear !== archiveFilter.year
  archiveFilter.reportType = nextType
  archiveFilter.year = Number.isFinite(nextYear) ? nextYear : null
  if (changed) {
    page.value = 1
    void loadArchive()
  }
}

function resetFilters(): void {
  const needsReload = archiveFilter.reportType !== null || archiveFilter.year !== null
  archiveFilter.reportType = null
  archiveFilter.year = null
  searchQuery.value = ''
  if (needsReload) {
    page.value = 1
    void loadArchive()
  }
}

function onPageChange(nextPage: number): void {
  page.value = nextPage
  void loadArchive()
}

function goToCalendar(): void {
  void router.push({ name: 'reports-documents-calendar' })
}

async function downloadArchive(id: string): Promise<void> {
  try {
    const r = await reportStore.getReport(id)
    if (!r) throw new Error(i18nT('reports.error.fetchReportFailed'))
    reportStore.triggerDownload(r.xml, r.fileName)
  } catch (e) {
    FailAlert(e, i18nT('reports.documentsArchivePage.downloadError'))
  }
}

onMounted(async () => {
  if (reports.value.length === 0) {
    await reportStore.loadReports().catch(() => {})
  }
  await loadArchive()
})

useLiveReload(REPORT_DOCS_LIVE_TABLES, loadArchive)
</script>

<style scoped lang="scss">
.documents-archive {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.documents-archive__type-label {
  font-weight: 500;
  color: var(--p-ink);
}

.documents-archive__year {
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.documents-archive__file {
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-2);
}

.documents-archive__date {
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}
</style>
