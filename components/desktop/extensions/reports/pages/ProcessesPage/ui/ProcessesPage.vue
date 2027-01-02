<template lang="pug">
//- Реестр процессов стола бухгалтера.
//- Зоны страницы: панель фильтров (поиск по участнику + тип процесса) → таблица
//- процессов (дата · процесс и хэш · участник · сумма) → пагинация → правая
//- панель с полным составом процесса (документы, операции, проводки).
.processes-page
  ParticipantContextBar(
    v-if='fromOrigin && filters.username'
    :username='filters.username'
    :from='fromOrigin'
    :show-reset='false'
  )
  FilterBar(
    :search='filters.username ?? ""'
    :search-placeholder='$t("reports.processesPage.searchLabel")'
    :filters='filterDefinitions'
    :model-value='filterModel'
    @update:search='onSearchUpdate'
    @update:model-value='onFilterModelUpdate'
    @reset='resetFilters'
  )

  //- Точечный фильтр по хэшу (deep-link из операций/проводок).
  .processes-page__hash-filter(v-if='filters.processHash')
    BaseChip(variant='accent' size='sm')
      span.t-mono {{ $t('reports.processesPage.chip.process', { hash: shortHash(filters.processHash) }) }}
      button.processes-page__chip-remove(
        type='button'
        :aria-label='$t("reports.processesPage.resetLabel")'
        @click='clearProcessHashFilter'
      )
        q-icon(name='close' size='14px')

  BaseTable(
    v-if='firstLoad || items.length'
    :columns='columns'
    :rows='items'
    row-key='processHash'
    :loading='firstLoad'
    :skeleton-rows='8'
    min-width='760px'
    clickable-rows
    @row-click='(row) => processOverlay.open(row.processHash)'
  )
    template(#cell-firstSeenAt='{ row }')
      .processes-page__date {{ formatDate(row.firstSeenAt) }}
      .processes-page__date-sub(v-if='hasLaterUpdate(row)')
        | {{ $t('reports.processesPage.updatedPrefix') }} {{ formatDate(row.lastSeenAt) }}

    template(#cell-processType='{ row }')
      .processes-page__title {{ processTypeLabel(row.processType) }}
      .processes-page__hash {{ shortHash(row.processHash) }}

    template(#cell-username='{ row }')
      .processes-page__subject
        span.processes-page__subject-name {{ subjectName(row.username) }}
        BaseBadge(v-if='isBranch(row.username)' variant='neutral')
          | {{ $t('reports.processesPage.kuLabel') }}
          q-tooltip {{ $t('reports.processesPage.kuTooltip') }}

    template(#cell-amount='{ row }')
      span.processes-page__amount(:class='{ "processes-page__amount--empty": !row.amount }')
        | {{ formatProcessAmount(row.amount) }}

    template(v-if='total > PAGE_SIZE' #footer)
      TablePager(
        :page='page'
        :rows-per-page='PAGE_SIZE'
        :rows-number='total'
        :label='$t("reports.processesPage.pagerLabel")'
        @update:page='onPageChange'
      )

  EmptyState(
    v-else
    :title='$t("reports.processesPage.emptyLabel")'
    :body='hasAnyFilter ? $t("reports.processesPage.emptyBody") : undefined'
  )
    template(#icon)
      q-icon(name='account_tree' size='22px')
    template(#action v-if='hasAnyFilter')
      BaseButton(variant='secondary' size='sm' @click='resetFilters')
        | {{ $t('reports.processesPage.resetLabel') }}

  //- Процесс в правой панели (?process=<хэш>): ссылку с открытым процессом
  //- можно переслать, «назад» закрывает панель. В шапке панели — копирование
  //- полного хэша и переход на страницу процесса во весь экран.
  DetailsDrawer(
    :model-value='processOverlay.isOpen.value'
    :width='1040'
    :title='openedTitle'
    @update:model-value='(open) => !open && processOverlay.close()'
  )
    template(#actions)
      BaseButton(
        v-if='processOverlay.value.value'
        variant='ghost'
        size='sm'
        @click='copyText(processOverlay.value.value)'
      )
        template(#icon-left)
          q-icon(name='content_copy' size='16px')
        span.t-mono {{ shortHash(processOverlay.value.value) }}
        q-tooltip {{ $t('reports.processesPage.copyFullHashHintLabel') }}
      BaseButton(variant='secondary' size='sm' @click='openFullPage')
        template(#icon-left)
          q-icon(name='open_in_full' size='16px')
        | {{ $t('reports.processesPage.openFullPageButton') }}
    DeskProcessView(
      v-if='processOverlay.value.value'
      :key='processOverlay.value.value'
      :coopname='info.coopname'
      :process-hash='processOverlay.value.value'
      :process-type='openedRowType'
      @resolved='(type) => (openedType = type)'
    )
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useLiveReload } from 'src/shared/lib/realtime'
import { PROCESSES_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live'
import { uiLocale } from 'src/shared/i18n'
import { useRoute, useRouter } from 'vue-router'
import { useSystemStore } from 'src/entities/System/model'
import { FailAlert, SuccessAlert } from 'src/shared/api'
import { ParticipantContextBar } from 'src/entities/Account'
import { copyToClipboard } from 'quasar'
import type { IProcessSummary } from 'src/entities/Process'
import { useDeskFioCache, useDeskRegistries } from 'app/extensions/reports/shared/lib/registries'
import { useFirstLoad } from 'src/shared/lib/composables'
import { BaseBadge, BaseButton, BaseChip, BaseTable, EmptyState, TablePager } from '@coopenomics/ui-kit'
import type { BaseTableColumn } from '@coopenomics/ui-kit'
import { DetailsDrawer, FilterBar } from 'src/shared/ui/domain'
import type { FilterDefinition, FilterValues } from 'src/shared/ui/domain/FilterBar'
import { useQueryOverlay } from 'src/shared/lib/navigation'
import { DeskProcessView } from '../../../shared/ui'
import { formatProcessAmount, processTypeLabel } from 'src/shared/lib/ledger2'
import { Ledger2 } from 'cooptypes'
import { Zeus } from '@coopenomics/sdk'
import { t } from '../../../i18n'

const PAGE_SIZE = 50

const { info } = useSystemStore()
const route = useRoute()
const router = useRouter()
const registries = useDeskRegistries()
const fromOrigin = computed(() =>
  typeof route.query.from === 'string' ? route.query.from : undefined,
)
const { fioCache, kindCache, enrichFio } = useDeskFioCache()

// Процесс в правой панели по адресу ?process=<хэш>.
const processOverlay = useQueryOverlay('process')
const openedType = ref<string | null>(null)
const openedRowType = computed(
  () => items.value.find((row) => row.processHash === processOverlay.value.value)?.processType ?? null,
)
const openedTitle = computed(() => processTypeLabel(openedRowType.value ?? openedType.value))

function openFullPage(): void {
  const hash = processOverlay.value.value
  if (!hash) return
  void router.push({ name: 'reports-process', params: { coopname: info.coopname, processHash: hash } }) // i18n-ignore
}

function subjectName(username: string | null | undefined): string {
  const u = username ?? ''
  return fioCache.value.get(u) || u || '—'
}

function isBranch(username: string | null | undefined): boolean {
  return kindCache.value.get(username ?? '') === Zeus.AccountKind.branch
}

const loading = ref(true)
const firstLoad = useFirstLoad(loading)
const items = ref<IProcessSummary[]>([])
const page = ref(1)
const total = ref(0)

const filters = reactive<{
  processType: string | null
  username: string | null
  processHash: string | null
}>({
  processType: null,
  username: null,
  processHash: null,
})

const filterDefinitions = computed<FilterDefinition[]>(() => [
  {
    key: 'processType',
    label: t('reports.processesPage.processTypeFilterLabel'),
    type: 'select',
    options: Ledger2.LEDGER2_PROCESS_REGISTRY.map((p) => ({
      value: p.type,
      label: p.human_name,
    })),
  },
])

const filterModel = computed<FilterValues>(() => ({
  processType: filters.processType,
}))

const hasAnyFilter = computed(
  () => !!filters.processType || !!filters.username || !!filters.processHash,
)

const columns: BaseTableColumn<IProcessSummary>[] = [
  { key: 'firstSeenAt', label: t('reports.processesPage.column.createdAt'), width: '165px', nowrap: true },
  { key: 'processType', label: t('reports.processesPage.column.processType') },
  { key: 'username', label: t('reports.processesPage.column.participant'), width: '270px' },
  { key: 'amount', label: t('reports.processesPage.column.amount'), align: 'right', numeric: true, nowrap: true, width: '160px' },
]

function shortHash(hash: string | null | undefined): string {
  if (!hash) return '—'
  return hash.slice(0, 8)
}

function formatDate(d: unknown): string {
  if (!d) return '—'
  return new Date(d as string | number | Date).toLocaleString(uiLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Показываем дату последнего события под датой создания, только если они различаются. */
function hasLaterUpdate(row: IProcessSummary): boolean {
  if (!row.firstSeenAt || !row.lastSeenAt) return false
  return formatDate(row.firstSeenAt) !== formatDate(row.lastSeenAt)
}

async function copyText(text: string | null | undefined): Promise<void> {
  if (!text) return
  try {
    await copyToClipboard(text)
    SuccessAlert(t('reports.processesPage.copySuccess'))
  } catch {
    FailAlert(t('reports.processesPage.copyError'))
  }
}

async function syncQueryAndReload(): Promise<void> {
  const q = { ...route.query }
  if (filters.processType) q.process_type = filters.processType
  else delete q.process_type
  if (filters.username) q.username = filters.username
  else {
    delete q.username
    delete q.from
  }
  if (filters.processHash) q.process_hash = filters.processHash
  else delete q.process_hash
  await router.replace({ query: q })
  await reload()
}

function onSearchUpdate(value: string): void {
  const next = value.trim() || null
  if (next === filters.username) return
  filters.username = next
  void syncQueryAndReload()
}

function onFilterModelUpdate(next: FilterValues): void {
  const nextType = next.processType ? String(next.processType) : null
  if (nextType === filters.processType) return
  filters.processType = nextType
  void syncQueryAndReload()
}

function clearProcessHashFilter(): void {
  filters.processHash = null
  void syncQueryAndReload()
}

function resetFilters(): void {
  filters.processType = null
  filters.username = null
  filters.processHash = null
  void syncQueryAndReload()
}

let lastRequestId = 0

async function reload(): Promise<void> {
  page.value = 1
  await load()
}

async function load(): Promise<void> {
  const myId = ++lastRequestId
  loading.value = true
  try {
    const resp = await registries.loadProcesses({
      filter: {
        coopname: info.coopname,
        ...(filters.processType ? { processType: filters.processType } : {}),
        ...(filters.username ? { username: filters.username } : {}),
        ...(filters.processHash ? { processHash: filters.processHash } : {}),
      },
      pagination: {
        page: page.value,
        limit: PAGE_SIZE,
        sortOrder: 'DESC',
      },
    })
    if (myId !== lastRequestId) return
    if (resp) {
      items.value = resp.items ?? []
      total.value = resp.totalCount ?? 0
      void enrichFio(items.value.map((r) => r.username))
    }
  } catch (e) {
    if (myId === lastRequestId) FailAlert(e)
  } finally {
    if (myId === lastRequestId) loading.value = false
  }
}

function onPageChange(nextPage: number): void {
  page.value = nextPage
  void load()
}

onMounted(async () => {
  try {
    if (route.query.process_type) {
      filters.processType = String(route.query.process_type)
    }
    if (route.query.username) {
      filters.username = String(route.query.username)
    }
    if (route.query.process_hash) {
      filters.processHash = String(route.query.process_hash).toLowerCase()
    }
    await load()
  } catch (e) {
    FailAlert(e)
  }
})

useLiveReload(PROCESSES_LIVE_TABLES, load)
</script>

<style scoped lang="scss">
.processes-page {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}

.processes-page__hash-filter {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

.processes-page__chip-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin-left: var(--p-1);
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.75;

  &:hover {
    opacity: 1;
  }
}

.processes-page__date {
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.processes-page__date-sub {
  margin-top: 2px;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}

.processes-page__title {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.processes-page__hash {
  margin-top: 2px;
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-3);
}

.processes-page__subject {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.processes-page__subject-name {
  color: var(--p-ink);
}

.processes-page__amount {
  font-weight: 600;
  color: var(--p-ink);
}

.processes-page__amount--empty {
  font-weight: 400;
  color: var(--p-ink-3);
}
</style>
