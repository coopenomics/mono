<template lang="pug">
//- Архив сгенерированных отчётов.
//- Единая панель фильтров → BaseTable (или EmptyState) → TablePager.
.documents-archive
  .documents-archive__filters
    .documents-archive__filter-row
      BaseSelect.documents-archive__type(
        :model-value='archiveFilter.reportType'
        :options='archiveTypeOptions'
        :label='$t("reports.documentsArchivePage.reportTypeFilterLabel")'
        clearable
        @update:model-value='onTypeChange'
      )
      BaseInput.documents-archive__year(
        :model-value='archiveFilter.year !== null ? String(archiveFilter.year) : ""'
        :placeholder='$t("reports.documentsArchivePage.yearFilterLabel")'
        type='number'
        clearable
        @update:model-value='onYearChange'
        @clear='onYearChange("")'
      )
      BaseButton(
        v-if='hasAnyFilter'
        variant='ghost'
        size='sm'
        @click='resetFilters'
      )
        template(#icon-left)
          q-icon(name='close' size='16px')
        | {{ $t('reports.operationsPage.resetLabel') }}

  BaseTable(
    v-if='firstLoad || reportStore.archive.items.length'
    :columns='archiveColumns'
    :rows='reportStore.archive.items'
    row-key='id'
    :loading='firstLoad'
    :skeleton-rows='6'
    min-width='760px'
  )
    template(#cell-reportType='{ row }')
      span.documents-archive__type-label {{ reportLabel(row.reportType) }}

    template(#cell-year='{ row }')
      span.t-mono {{ row.year }}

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

  EmptyState(
    v-else
    :title='$t("reports.documentsArchivePage.title")'
    :body='$t("reports.documentsArchivePage.emptyBody")'
  )
    template(#icon)
      q-icon(name='inventory_2' size='22px')

  TablePager(
    v-if='reportStore.archive.total > PAGE_SIZE'
    :page='page'
    :rows-per-page='PAGE_SIZE'
    :rows-number='reportStore.archive.total'
    :label='$t("reports.documentsArchivePage.column.archive")'
    @update:page='onPageChange'
  )
</template>

<script setup lang="ts">
import { ref, computed, onMounted, reactive } from 'vue'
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
import { BaseBadge, BaseButton, BaseInput, BaseSelect, BaseTable, EmptyState, TablePager } from '@coopenomics/ui-kit'
import type { BaseSelectOption, BaseTableColumn } from '@coopenomics/ui-kit'
import { t as i18nT } from '../../../i18n'

const PAGE_SIZE = 20
const MVP_REPORT_TYPES = ['BUHOTCH', 'NDFL6', 'RSV', 'PSV', 'FSS4'] as IReportType[]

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

const reportStore = useReportStore()
const { reports, archiveLoading } = storeToRefs(reportStore)
const firstLoad = useFirstLoad(archiveLoading)

const page = ref(1)
const archiveFilter = reactive<{ reportType: IReportType | null; year: number | null }>({
  reportType: null,
  year: null,
})

const hasAnyFilter = computed(() => archiveFilter.reportType !== null || archiveFilter.year !== null)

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
  const yr = archiveFilter.year
  if (yr !== null && (yr < 2000 || yr > 2100)) {
    reportStore.archive.items = []
    reportStore.archive.total = 0
    return
  }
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

function onTypeChange(val: string | number | null): void {
  archiveFilter.reportType = val ? (String(val) as IReportType) : null
  page.value = 1
  void loadArchive()
}

let yearTimer: ReturnType<typeof setTimeout> | null = null
function onYearChange(val: string | number | null): void {
  const str = val == null ? '' : String(val).trim()
  archiveFilter.year = str ? Number(str) : null
  if (yearTimer) clearTimeout(yearTimer)
  // timing: debounce — задержка фильтрации архива при вводе года
  yearTimer = setTimeout(() => {
    page.value = 1
    void loadArchive()
  }, 350)
}

function resetFilters(): void {
  archiveFilter.reportType = null
  archiveFilter.year = null
  page.value = 1
  void loadArchive()
}

function onPageChange(nextPage: number): void {
  page.value = nextPage
  void loadArchive()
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

.documents-archive__filters {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding: var(--p-3);
  background: var(--p-surface);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);

  :deep(.q-field--with-bottom) {
    padding-bottom: 0;
  }
  :deep(.q-field__bottom) {
    display: none;
  }
}

.documents-archive__filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-3);
}

.documents-archive__type {
  flex: 1 1 240px;
  max-width: 340px;
}

.documents-archive__year {
  flex: 0 1 140px;
  min-width: 120px;
}

.documents-archive__type-label {
  font-weight: 500;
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
