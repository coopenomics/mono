<template lang="pug">
//- Реестр операций стола бухгалтера.
//- Зоны страницы: панель фильтров (поиск, период, корректировки, активные чипы) →
//- таблица операций (дата · операция и мета · участник · сумма) → пагинация →
//- правая панель OperationDetailsDrawer.
.operations-page
  ParticipantContextBar(
    v-if='fromOrigin && filters.username'
    :username='filters.username'
    :from='fromOrigin'
    :show-reset='false'
  )
  .operations-page__filters
    .operations-page__filter-row
      BaseInput.operations-page__search(
        v-model='searchInput'
        :placeholder='$t("reports.operationsPage.searchLabel")'
        clearable
        @clear='applyIdSearch'
        @keyup.enter='applyIdSearch'
      )
        template(#prepend)
          q-icon(name='search' size='18px')
      BaseInput.operations-page__date-input(
        v-model='filters.dateFrom'
        :placeholder='$t("reports.operationsPage.dateFromLabel")'
        mask='####-##-##'
        clearable
        @clear='reload'
        @update:model-value='onDateFromInput'
      )
        template(#append)
          q-icon.cursor-pointer(name='event' size='18px')
            q-popup-proxy(cover transition-show='scale' transition-hide='scale')
              q-date(
                v-model='filters.dateFrom'
                mask='YYYY-MM-DD'
                today-btn
                @update:model-value='reload'
              )
                .row.items-center.justify-end
                  BaseButton(v-close-popup variant='ghost' size='sm')
                    | {{ $t('reports.operationsPage.dateDoneLabel') }}
      BaseInput.operations-page__date-input(
        v-model='filters.dateTo'
        :placeholder='$t("reports.operationsPage.dateToLabel")'
        mask='####-##-##'
        clearable
        @clear='reload'
        @update:model-value='onDateToInput'
      )
        template(#append)
          q-icon.cursor-pointer(name='event' size='18px')
            q-popup-proxy(cover transition-show='scale' transition-hide='scale')
              q-date(
                v-model='filters.dateTo'
                mask='YYYY-MM-DD'
                today-btn
                @update:model-value='reload'
              )
                .row.items-center.justify-end
                  BaseButton(v-close-popup variant='ghost' size='sm')
                    | {{ $t('reports.operationsPage.dateDoneLabel') }}
      q-toggle.operations-page__toggle(
        v-model='filters.adjustmentsOnly'
        :label='$t("reports.operationsPage.correctionsOnlyLabel")'
        color='primary'
        dense
        @update:model-value='reload'
      )
      BaseButton.operations-page__reset(
        v-if='hasAnyFilter'
        variant='ghost'
        size='sm'
        @click='resetFilters'
      )
        template(#icon-left)
          q-icon(name='close' size='16px')
        | {{ $t('reports.operationsPage.resetLabel') }}

    .operations-page__chips(
      v-if='filters.accountId !== null || filters.walletName || filters.processHash || filters.applyGlobalSequence || filters.username'
    )
      BaseChip(v-if='filters.accountId !== null || filters.walletName' variant='accent' size='sm')
        span {{ accountFilterLabel }}
        button.operations-page__chip-remove(type='button' @click='clearAccountFilter')
          q-icon(name='close' size='14px')
      BaseChip(v-if='filters.applyGlobalSequence' variant='accent' size='sm')
        span.t-mono {{ $t('reports.operationsPage.chip.operationNumber', { number: filters.applyGlobalSequence }) }}
        button.operations-page__chip-remove(type='button' @click='clearIdFilter')
          q-icon(name='close' size='14px')
      BaseChip(v-if='filters.processHash' variant='accent' size='sm')
        span.t-mono {{ $t('reports.operationsPage.chip.process', { hash: shortHash(filters.processHash) }) }}
        button.operations-page__chip-remove(type='button' @click='clearIdFilter')
          q-icon(name='close' size='14px')
      BaseChip(v-if='filters.username' variant='accent' size='sm')
        span {{ $t('reports.operationsPage.chip.participant', { name: fioCache.get(filters.username) || filters.username }) }}
        button.operations-page__chip-remove(type='button' @click='clearUsernameFilter')
          q-icon(name='close' size='14px')

  BaseTable(
    v-if='firstLoad || items.length'
    :columns='columns'
    :rows='items'
    row-key='globalSequence'
    :loading='firstLoad'
    :skeleton-rows='8'
    min-width='760px'
    clickable-rows
    @row-click='openDetails'
  )
    template(#cell-createdAt='{ row }')
      span.operations-page__date {{ formatDate(row.createdAt) }}

    template(#cell-actionName='{ row }')
      .operations-page__title-row
        span.operations-page__title {{ rowLabel(row) }}
        BaseBadge(v-if='isAdjustment(row)' variant='warn')
          | {{ $t('reports.operationsPage.correctionBadge') }}
      .operations-page__meta
        span № {{ row.globalSequence }}
        template(v-if='row.processHash')
          span ·
          span {{ $t('reports.operationsPage.processMeta', { hash: shortHash(row.processHash) }) }}

    template(#cell-username='{ row }')
      span.operations-page__subject {{ fioCache.get(row.username ?? '') || row.username || '—' }}

    template(#cell-quantity='{ row }')
      span.operations-page__amount(:class='{ "operations-page__amount--empty": !row.quantity }')
        | {{ formatAmount(row.quantity) }}

  EmptyState(
    v-else
    :title='$t("reports.operationsPage.emptyLabel")'
    :body='hasAnyFilter ? $t("reports.operationsPage.emptyBody") : undefined'
  )
    template(#icon)
      q-icon(name='receipt_long' size='22px')
    template(#action v-if='hasAnyFilter')
      BaseButton(variant='secondary' size='sm' @click='resetFilters')
        | {{ $t('reports.operationsPage.resetLabel') }}

  TablePager(
    v-if='total > PAGE_SIZE'
    :page='page'
    :rows-per-page='PAGE_SIZE'
    :rows-number='total'
    :label='$t("reports.operationsPage.pagerLabel")'
    @update:page='onPageChange'
  )

  OperationDetailsDrawer(
    :coopname='info.coopname'
    :operation='selectedRow'
    @close='closeDetails'
  )
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useLiveReload } from 'src/shared/lib/realtime'
import { LEDGER_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live'
import { useDeskFioCache, useDeskRegistries } from 'app/extensions/reports/shared/lib/registries'
import { uiLocale } from 'src/shared/i18n'
import { useRoute, useRouter } from 'vue-router'
import { ParticipantContextBar } from 'src/entities/Account'
import { useSystemStore } from 'src/entities/System/model'
import { FailAlert } from 'src/shared/api'
import type { ILedger2Operation, ILedger2HistoryFilterInput } from 'src/entities/Ledger2'
import { formatAsset2Digits } from 'src/shared/lib/utils'
import { useFirstLoad } from 'src/shared/lib/composables'
import { BaseBadge, BaseButton, BaseChip, BaseInput, BaseTable, EmptyState, TablePager } from '@coopenomics/ui-kit'
import type { BaseTableColumn } from '@coopenomics/ui-kit'
import { OperationDetailsDrawer } from '../../../shared/ui'
import { Ledger2 } from 'cooptypes'
import { t } from '../../../i18n'

const PAGE_SIZE = 50

const { info } = useSystemStore()
const route = useRoute()
const router = useRouter()
const registries = useDeskRegistries()
const fromOrigin = computed(() =>
  typeof route.query.from === 'string' ? route.query.from : undefined,
)

function actionLabel(code: string | null | undefined): string {
  if (!code) return '—'
  return Ledger2.getOperationHumanName(code) ?? code
}

function rowLabel(row: ILedger2Operation): string {
  if (row.operationCode) return actionLabel(row.operationCode)
  if (row.action === 'walmove') return Ledger2.getOperationHumanName('o.adj.walmove') ?? t('reports.operationsPage.operationType.walletTransfer')
  if (row.action === 'revert') return Ledger2.getOperationHumanName('o.adj.rev') ?? t('reports.operationsPage.operationType.rollback')
  return '—'
}

function isAdjustment(row: ILedger2Operation): boolean {
  return row.action === 'walmove' || row.action === 'revert'
}

function shortHash(hash: string | null | undefined): string {
  if (!hash) return '—'
  return hash.slice(0, 8)
}

function formatAmount(qty: string | null | undefined): string {
  if (!qty) return '—'
  return formatAsset2Digits(qty)
}

function formatDate(d: string | Date): string {
  return new Date(d).toLocaleString(uiLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const loading = ref(true)
const firstLoad = useFirstLoad(loading)
const items = ref<ILedger2Operation[]>([])
const page = ref(1)
const total = ref(0)

const deskNames = useDeskFioCache()
const fioCache = deskNames.fioCache

const filters = reactive<{
  dateFrom: string
  dateTo: string
  accountId: number | null
  walletName: string | null
  accountKind: 'wallet' | 'account' | null
  accountName: string
  processHash: string | null
  applyGlobalSequence: string | null
  username: string | null
  adjustmentsOnly: boolean
}>({
  dateFrom: '',
  dateTo: '',
  accountId: null,
  walletName: null,
  accountKind: null,
  accountName: '',
  processHash: null,
  applyGlobalSequence: null,
  username: null,
  adjustmentsOnly: false,
})

const searchInput = ref('')

const columns: BaseTableColumn<ILedger2Operation>[] = [
  { key: 'createdAt', label: t('reports.operationsPage.column.date'), width: '155px', nowrap: true },
  { key: 'actionName', label: t('reports.operationsPage.column.operation') },
  { key: 'username', label: t('reports.operationsPage.column.participant'), width: '220px' },
  { key: 'quantity', label: t('reports.operationsPage.column.amount'), align: 'right', numeric: true, nowrap: true, width: '155px' },
]

function isCompleteOrEmptyDate(v: string | number | null): boolean {
  if (v === null || v === '') return true
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
}

function onDateFromInput(value: string | number | null): void {
  if (isCompleteOrEmptyDate(value)) void reload()
}

function onDateToInput(value: string | number | null): void {
  if (isCompleteOrEmptyDate(value)) void reload()
}

async function applyIdSearch(): Promise<void> {
  const raw = (searchInput.value ?? '').trim()
  filters.applyGlobalSequence = null
  filters.processHash = null
  if (raw) {
    if (/^\d{1,24}$/.test(raw)) {
      filters.applyGlobalSequence = raw
    } else if (/^[a-f0-9]{64}$/i.test(raw)) {
      filters.processHash = raw.toLowerCase()
    }
  }
  const q = { ...route.query }
  delete q.process_hash
  delete q.operation_id
  if (filters.applyGlobalSequence) q.operation_id = filters.applyGlobalSequence
  if (filters.processHash) q.process_hash = filters.processHash
  await router.replace({ query: q })
  await reload()
}

const accountFilterLabel = computed(() => {
  if (filters.accountKind === 'wallet' && filters.walletName) {
    const label = filters.accountName || filters.walletName
    return t('reports.operationsPage.chip.wallet', { wallet: label, accountSuffix: '' })
  }
  if (filters.accountId !== null) {
    const displayCode = Math.round(filters.accountId / 1000)
    return t('reports.operationsPage.chip.account', { account: displayCode, accountSuffix: filters.accountName ? ` — ${filters.accountName}` : '' })
  }
  return ''
})

async function clearAccountFilter(): Promise<void> {
  filters.accountId = null
  filters.walletName = null
  filters.accountKind = null
  filters.accountName = ''
  const q = { ...route.query }
  delete q.wallet_name
  delete q.wallet_id
  delete q.account_id
  await router.replace({ query: q })
  await reload()
}

async function clearIdFilter(): Promise<void> {
  filters.processHash = null
  filters.applyGlobalSequence = null
  searchInput.value = ''
  const q = { ...route.query }
  delete q.process_hash
  delete q.operation_id
  await router.replace({ query: q })
  await reload()
}

async function clearUsernameFilter(): Promise<void> {
  filters.username = null
  const q = { ...route.query }
  delete q.username
  delete q.from
  await router.replace({ query: q })
  await reload()
}

async function resolveWalletName(walletName: string): Promise<void> {
  try {
    const wallets = await registries.loadWallets(info.coopname)
    const w = wallets.find((x) => x.id === walletName)
    if (w) filters.accountName = w.name
  } catch {
    // молча — покажется код
  }
}

async function resolveAccountName(id: number): Promise<void> {
  try {
    const accounts = await registries.loadAccounts(info.coopname)
    const a = accounts.find((x) => x.id === id)
    if (a) filters.accountName = a.name
  } catch {
    // молча — покажется номер
  }
}

const hasAnyFilter = computed(
  () =>
    !!filters.dateFrom ||
    !!filters.dateTo ||
    filters.accountId !== null ||
    !!filters.walletName ||
    !!filters.processHash ||
    !!filters.applyGlobalSequence ||
    !!filters.username ||
    filters.adjustmentsOnly,
)

async function resetFilters(): Promise<void> {
  filters.dateFrom = ''
  filters.dateTo = ''
  filters.accountId = null
  filters.walletName = null
  filters.accountKind = null
  filters.accountName = ''
  filters.processHash = null
  filters.applyGlobalSequence = null
  searchInput.value = ''
  filters.username = null
  filters.adjustmentsOnly = false
  const q = { ...route.query }
  delete q.wallet_name
  delete q.wallet_id
  delete q.account_id
  delete q.process_hash
  delete q.operation_id
  delete q.username
  delete q.from
  await router.replace({ query: q })
  await reload()
}

const selectedSeq = ref<string | null>(null)
const selectedRow = computed(() =>
  items.value.find((row) => String(row.globalSequence) === selectedSeq.value) ?? null,
)

function openDetails(row: ILedger2Operation): void {
  selectedSeq.value = String(row.globalSequence)
}

function closeDetails(): void {
  selectedSeq.value = null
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
    const input: ILedger2HistoryFilterInput = {
      coopname: info.coopname,
      actionNames: filters.adjustmentsOnly ? ['walmove', 'revert'] : ['apply', 'walmove', 'revert'],
      page: page.value,
      limit: PAGE_SIZE,
      sortOrder: 'DESC',
    }
    if (filters.accountId !== null) input.accountId = filters.accountId
    if (filters.walletName) input.walletName = filters.walletName
    if (filters.processHash) input.processHash = filters.processHash
    if (filters.applyGlobalSequence) input.applyGlobalSequence = filters.applyGlobalSequence
    if (filters.username) input.username = filters.username
    if (filters.dateFrom) input.dateFrom = new Date(filters.dateFrom)
    if (filters.dateTo) {
      const to = new Date(filters.dateTo)
      to.setHours(23, 59, 59, 999)
      input.dateTo = to
    }

    const resp = await registries.loadHistory(input)
    if (myId !== lastRequestId) return
    if (resp) {
      items.value = resp.items
      total.value = resp.totalCount
      void deskNames.enrichFio(resp.items.map((row) => row.username))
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
    if (route.query.account_id) {
      filters.accountId = Number(route.query.account_id)
      filters.accountKind = 'account'
      void resolveAccountName(filters.accountId)
    } else if (route.query.wallet_name) {
      filters.walletName = String(route.query.wallet_name)
      filters.accountKind = 'wallet'
      void resolveWalletName(filters.walletName)
    }
    if (route.query.process_hash) {
      filters.processHash = String(route.query.process_hash).toLowerCase()
      searchInput.value = filters.processHash
    }
    if (route.query.operation_id) {
      filters.applyGlobalSequence = String(route.query.operation_id)
      if (!searchInput.value) searchInput.value = filters.applyGlobalSequence
    }
    if (route.query.username) {
      filters.username = String(route.query.username)
    }
    await load()

    if (filters.applyGlobalSequence) {
      const row = items.value.find((r) => String(r.globalSequence) === filters.applyGlobalSequence)
      if (row) openDetails(row)
    }
  } catch (e) {
    FailAlert(e)
  }
})

useLiveReload(LEDGER_LIVE_TABLES, load)
</script>

<style scoped lang="scss">
.operations-page {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}

.operations-page__filters {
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

.operations-page__filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-3);
}

.operations-page__search {
  flex: 1 1 260px;
  min-width: 220px;
}

.operations-page__date-input {
  flex: 0 1 160px;
  min-width: 145px;
}

.operations-page__toggle {
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
}

.operations-page__chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-2);
}

.operations-page__chip-remove {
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

.operations-page__date {
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.operations-page__title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.operations-page__title {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.operations-page__meta {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
  margin-top: 2px;
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-3);
}

.operations-page__subject {
  color: var(--p-ink);
}

.operations-page__amount {
  font-weight: 600;
  color: var(--p-ink);
}

.operations-page__amount--empty {
  font-weight: 400;
  color: var(--p-ink-3);
}
</style>
