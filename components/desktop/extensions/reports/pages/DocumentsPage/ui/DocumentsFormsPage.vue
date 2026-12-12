<template lang="pug">
//- Список форм отчётности.
//- Строка открывает редактор формы (если реквизиты заполнены) либо ведёт к
//- незаполненным реквизитам.
.documents-forms
  BaseTable(
    v-if='firstLoad || visibleReports.length'
    :columns='columns'
    :rows='visibleReports'
    row-key='type'
    :loading='firstLoad'
    :skeleton-rows='5'
    min-width='760px'
    clickable-rows
    @row-click='onRowClick'
  )
    template(#cell-name='{ row }')
      span.documents-forms__name {{ row.name }}

    template(#cell-period='{ row }')
      BaseBadge(variant='neutral') {{ periodLabel(row.period) }}

    template(#cell-deadline='{ row }')
      span.documents-forms__deadline {{ row.deadline }}

    template(#cell-ready='{ row }')
      BaseBadge(v-if='row.readyToGenerate' variant='pos')
        | {{ $t('reports.documentsFormsPage.requisitesFilledLabel') }}
      BaseBadge(v-else variant='warn')
        | {{ $t('reports.documentsFormsPage.requisitesIncompleteLabel') }}
        q-tooltip {{ missingTooltip(row) }}

    template(#cell-actions='{ row }')
      BaseButton(
        v-if='row.readyToGenerate'
        variant='secondary'
        size='sm'
        @click.stop='openEditor(row)'
      ) {{ canDraft ? $t('reports.documentsFormsPage.openEditorLabel') : $t('reports.documentsFormsPage.viewReportLabel') }}
      BaseButton(
        v-else-if='canDraft'
        variant='secondary'
        size='sm'
        @click.stop='goToRequisites(row)'
      ) {{ $t('reports.documentsFormsPage.fillRequisitesLabel') }}

  EmptyState(
    v-else
    :title='$t("reports.documentsFormsPage.title")'
  )
    template(#icon)
      q-icon(name='assignment' size='22px')

  ReportEditorDialog(
    :readonly='!canDraft'
    v-if='showEditor'
    v-model='showEditor'
    :report-type='editorReportType'
    :year='editorYear'
    :period='editorPeriod'
    @generated='onGenerated'
    @marked='onMarked'
  )
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useLiveReload } from 'src/shared/lib/realtime'
import { REPORT_DOCS_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live'
import { useReportsRights } from 'app/extensions/reports/shared/lib/rights'
import { useFirstLoad } from 'src/shared/lib/composables'
import { storeToRefs } from 'pinia'
import { FailAlert } from 'src/shared/api'
import {
  useReportStore,
  type IAvailableReport,
  type IReportType,
} from 'src/entities/Report'
import { BaseBadge, BaseButton, BaseTable, EmptyState } from '@coopenomics/ui-kit'
import type { BaseTableColumn } from '@coopenomics/ui-kit'
import ReportEditorDialog from './ReportEditorDialog.vue'
import { t } from '../../../i18n'

const MVP_REPORT_TYPES = ['BUHOTCH', 'NDFL6', 'RSV', 'PSV', 'FSS4'] as IReportType[]

const router = useRouter()
const reportStore = useReportStore()
const { reports, loading } = storeToRefs(reportStore)
const firstLoad = useFirstLoad(loading)
const { canDraft } = useReportsRights()

const showEditor = ref(false)
const editorReportType = ref<IReportType | null>(null)
const editorYear = ref(new Date().getFullYear() - 1)
const editorPeriod = ref<number | null>(null)

const visibleReports = computed(() =>
  reports.value.filter((r) => MVP_REPORT_TYPES.includes(r.type as IReportType)),
)

const columns: BaseTableColumn<IAvailableReport>[] = [
  { key: 'name', label: t('reports.documentsFormsPage.column.report'), field: 'name', sortable: true },
  { key: 'period', label: t('reports.documentsFormsPage.column.periodicity'), width: '140px', nowrap: true },
  { key: 'deadline', label: t('reports.documentsFormsPage.column.deadline') },
  { key: 'ready', label: t('reports.documentsFormsPage.column.readiness'), width: '230px', nowrap: true },
  { key: 'actions', label: '', align: 'right', width: '175px', nowrap: true },
]

function periodLabel(p: string): string {
  return (
    {
      yearly: t('reports.documentsFormsPage.periodicity.yearly'),
      quarterly: t('reports.documentsFormsPage.periodicity.quarterly'),
      monthly: t('reports.documentsFormsPage.periodicity.monthly'),
    }[p] ?? p
  )
}

function missingTooltip(r: IAvailableReport): string {
  if (!r.missingFields || r.missingFields.length === 0) return t('reports.documentsFormsPage.requisitesIncompleteLabel')
  return t('reports.documentsFormsPage.missingFieldsLabel', { fields: r.missingFields.join(', ') })
}

function firstMissing(r: IAvailableReport): string {
  return (r.missingFields && r.missingFields[0]) || ''
}

async function loadReports(): Promise<void> {
  try {
    await reportStore.loadReports()
  } catch (e) {
    FailAlert(e, t('reports.documentsFormsPage.loadError'))
  }
}

function defaultPeriodFor(p: string): number | null {
  if (p === 'yearly') return null
  return 1
}

function openEditor(r: IAvailableReport): void {
  editorReportType.value = r.type as IReportType
  editorYear.value = r.period === 'yearly'
    ? new Date().getFullYear() - 1
    : new Date().getFullYear()
  editorPeriod.value = defaultPeriodFor(r.period)
  showEditor.value = true
}

function goToRequisites(r: IAvailableReport): void {
  void router.push({ name: 'reports-settings', query: { focus: firstMissing(r) } })
}

function onRowClick(r: IAvailableReport): void {
  if (r.readyToGenerate) {
    openEditor(r)
  } else if (canDraft.value) {
    goToRequisites(r)
  }
}

async function onGenerated(): Promise<void> {
  await loadReports()
}

function onMarked(): void {
  showEditor.value = false
}

onMounted(() => void loadReports())
useLiveReload(REPORT_DOCS_LIVE_TABLES, loadReports)
</script>

<style scoped lang="scss">
.documents-forms {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.documents-forms__name {
  font-weight: 500;
  color: var(--p-ink);
}

.documents-forms__deadline {
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
}
</style>
