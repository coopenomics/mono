<template lang="pug">
//- Реестр проводок стола бухгалтера.
//- Зоны страницы: панель фильтров (единая с процессами и операциями: поиск,
//- счёт, период, активные чипы) → таблица проводок (дата · операция и мета ·
//- дебет · кредит · участник · сумма) → пагинация → правая панель операции.
.postings-page
  .postings-page__filters
    .postings-page__filter-row
      BaseInput.postings-page__search(
        v-model='searchInput'
        :placeholder='$t("reports.postingsPage.searchLabel")'
        clearable
        @keyup.enter='applySearch'
        @clear='applySearch'
      )
        template(#prepend)
          q-icon(name='search' size='18px')
      BaseSelect.postings-page__account-select(
        :model-value='filters.accountId'
        :options='accountOptions'
        :label='$t("reports.postingsPage.accountFilterLabel")'
        clearable
        @update:model-value='onAccountSelect'
      )
      BaseInput.postings-page__date-input(
        v-model='filters.dateFrom'
        :placeholder='$t("reports.postingsPage.dateFromLabel")'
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
                    | {{ $t('reports.postingsPage.dateDoneLabel') }}
      BaseInput.postings-page__date-input(
        v-model='filters.dateTo'
        :placeholder='$t("reports.postingsPage.dateToLabel")'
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
                    | {{ $t('reports.postingsPage.dateDoneLabel') }}
      BaseButton(
        v-if='hasAnyFilter'
        variant='ghost'
        size='sm'
        @click='resetFilters'
      )
        template(#icon-left)
          q-icon(name='close' size='16px')
        | {{ $t('reports.postingsPage.resetLabel') }}

    .postings-page__chips(
      v-if='filters.accountId !== null || filters.username || filters.debitGlobalSequence || filters.applyGlobalSequence || filters.processHash'
    )
      BaseChip(v-if='filters.accountId !== null' variant='accent' size='sm')
        span {{ accountFilterLabel }}
        button.postings-page__chip-remove(type='button' @click='clearAccountFilter')
          q-icon(name='close' size='14px')
      BaseChip(v-if='filters.username' variant='accent' size='sm')
        span {{ $t('reports.postingsPage.chip.participant', { name: fioCache.get(filters.username) || filters.username }) }}
        button.postings-page__chip-remove(type='button' @click='clearUsernameFilter')
          q-icon(name='close' size='14px')
      BaseChip(v-if='filters.debitGlobalSequence' variant='accent' size='sm')
        span.t-mono {{ $t('reports.postingsPage.chip.postingNumber', { number: filters.debitGlobalSequence }) }}
        button.postings-page__chip-remove(type='button' @click='clearIdFilter')
          q-icon(name='close' size='14px')
      BaseChip(v-if='filters.applyGlobalSequence' variant='accent' size='sm')
        span.t-mono {{ $t('reports.postingsPage.chip.operationNumber', { number: filters.applyGlobalSequence }) }}
        button.postings-page__chip-remove(type='button' @click='clearIdFilter')
          q-icon(name='close' size='14px')
      BaseChip(v-if='filters.processHash' variant='accent' size='sm')
        span.t-mono {{ $t('reports.postingsPage.chip.process', { hash: shortHash(filters.processHash) }) }}
        button.postings-page__chip-remove(type='button' @click='clearIdFilter')
          q-icon(name='close' size='14px')

  BaseTable(
    v-if='firstLoad || items.length'
    :columns='columns'
    :rows='items'
    row-key='key'
    :loading='firstLoad'
    :skeleton-rows='8'
    min-width='820px'
    :clickable-rows='(row) => !!row.parentApplyGlobalSequence'
    @row-click='openOperation'
  )
    template(#cell-createdAt='{ row }')
      span.postings-page__date {{ formatDate(row.createdAt) }}

    template(#cell-operationCode='{ row }')
      .postings-page__title {{ operationLabel(row.operationCode) }}
      .postings-page__meta(v-if='row.debitGlobalSequence || row.processHash')
        span(v-if='row.debitGlobalSequence') № {{ row.debitGlobalSequence }}
        span(v-if='row.debitGlobalSequence && row.processHash') ·
        span(v-if='row.processHash') {{ $t('reports.postingsPage.processMeta', { hash: shortHash(row.processHash) }) }}

    template(#cell-debit='{ row }')
      AccountIdCell(:account-code='accountCode(row.debitAccountId)')

    template(#cell-credit='{ row }')
      AccountIdCell(:account-code='accountCode(row.creditAccountId)')

    template(#cell-username='{ row }')
      span.postings-page__subject {{ fioCache.get(row.username ?? '') || row.username || '—' }}

    template(#cell-quantity='{ row }')
      span.postings-page__amount(:class='{ "postings-page__amount--empty": !row.quantity }')
        | {{ formatAmount(row.quantity) }}

  EmptyState(
    v-else
    :title='$t("reports.postingsPage.emptyLabel")'
    :body='hasAnyFilter ? $t("reports.postingsPage.emptyBody") : undefined'
  )
    template(#icon)
      q-icon(name='compare_arrows' size='22px')
    template(#action v-if='hasAnyFilter')
      BaseButton(variant='secondary' size='sm' @click='resetFilters')
        | {{ $t('reports.postingsPage.resetLabel') }}

  TablePager(
    v-if='total > PAGE_SIZE'
    :page='page'
    :rows-per-page='PAGE_SIZE'
    :rows-number='total'
    :label='$t("reports.postingsPage.pagerLabel")'
    @update:page='onPageChange'
  )

  OperationDetailsDrawer(
    :coopname='info.coopname'
    :operation='openedOperation'
    @close='openedOperation = null'
  )
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useLiveReload } from 'src/shared/lib/realtime'
import { LEDGER_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live'
import { useDeskFioCache, useDeskRegistries } from 'app/extensions/reports/shared/lib/registries'
import { uiLocale } from 'src/shared/i18n'
import { useRoute, useRouter } from 'vue-router'
import { useSystemStore } from 'src/entities/System/model'
import { FailAlert } from 'src/shared/api'
import type { ILedger2Posting, ILedger2PostingsFilterInput } from 'src/entities/Ledger2'
import { formatAsset2Digits } from 'src/shared/lib/utils'
import { useFirstLoad } from 'src/shared/lib/composables'
import { BaseButton, BaseChip, BaseInput, BaseSelect, BaseTable, EmptyState, TablePager } from '@coopenomics/ui-kit'
import type { BaseSelectOption, BaseTableColumn } from '@coopenomics/ui-kit'
import { AccountIdCell, OperationDetailsDrawer, type OperationRef } from '../../../shared/ui'
import { Ledger2 } from 'cooptypes'
import { t } from '../../../i18n'

const PAGE_SIZE = 50

const { info } = useSystemStore()
const route = useRoute()
const router = useRouter()
const registries = useDeskRegistries()

function operationLabel(code: string | null | undefined): string {
  if (!code) return '—'
  return Ledger2.getOperationHumanName(code) ?? code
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

function accountCode(id: number | null | undefined): number | null {
  return id != null ? Math.round(id / 1000) : null
}

const openedOperation = ref<OperationRef | null>(null)

function openOperation(row: ILedger2Posting): void {
  if (!row.parentApplyGlobalSequence) return
  openedOperation.value = {
    globalSequence: String(row.parentApplyGlobalSequence),
    processHash: row.processHash,
    operationCode: row.operationCode,
    memo: row.memo,
    quantity: row.quantity,
    createdAt: row.createdAt,
  }
}

const loading = ref(true)
const firstLoad = useFirstLoad(loading)
const items = ref<ILedger2Posting[]>([])
const page = ref(1)
const total = ref(0)

const deskNames = useDeskFioCache()
const fioCache = deskNames.fioCache

const filters = reactive<{
  dateFrom: string
  dateTo: string
  accountId: number | null
  accountName: string
  username: string | null
  debitGlobalSequence: string | null
  applyGlobalSequence: string | null
  processHash: string | null
}>({
  dateFrom: '',
  dateTo: '',
  accountId: null,
  accountName: '',
  username: null,
  debitGlobalSequence: null,
  applyGlobalSequence: null,
  processHash: null,
})

const searchInput = ref('')

const accountOptions = computed<BaseSelectOption[]>(() =>
  Ledger2.LEDGER2_ACCOUNT_REGISTRY.map((acc) => ({
    value: acc.code * 1000,
    label: `${acc.code} · ${acc.name}`,
  })),
)

const columns: BaseTableColumn<ILedger2Posting>[] = [
  { key: 'createdAt', label: t('reports.postingsPage.column.date'), width: '155px', nowrap: true },
  { key: 'operationCode', label: t('reports.postingsPage.column.operation') },
  { key: 'debit', label: t('reports.postingsPage.column.debit'), align: 'center', width: '76px', nowrap: true },
  { key: 'credit', label: t('reports.postingsPage.column.credit'), align: 'center', width: '76px', nowrap: true },
  { key: 'username', label: t('reports.postingsPage.column.participant'), width: '230px' },
  { key: 'quantity', label: t('reports.postingsPage.column.amount'), align: 'right', numeric: true, nowrap: true, width: '145px' },
]

function onAccountSelect(value: string | number | null): void {
  const nextId = value != null && value !== '' ? Number(value) : null
  filters.accountId = nextId
  if (nextId !== null) {
    const code = Math.round(nextId / 1000)
    filters.accountName = Ledger2.getAccountName(code) ?? ''
  } else {
    filters.accountName = ''
  }
  const q = { ...route.query }
  if (nextId !== null) q.account_id = String(nextId)
  else delete q.account_id
  void router.replace({ query: q }).then(() => reload())
}

function applySearch(): void {
  const raw = (searchInput.value ?? '').trim()
  filters.debitGlobalSequence = null
  filters.applyGlobalSequence = null
  filters.processHash = null
  if (!raw) {
    void clearIdQueryAndReload()
    return
  }
  if (/^\d{1,24}$/.test(raw)) {
    filters.debitGlobalSequence = raw
  } else if (/^[a-f0-9]{64}$/i.test(raw)) {
    filters.processHash = raw.toLowerCase()
  }
  void syncIdQueryAndReload()
}

async function syncIdQueryAndReload(): Promise<void> {
  const q = { ...route.query }
  delete q.posting_id
  delete q.operation_id
  delete q.process_hash
  if (filters.debitGlobalSequence) q.posting_id = filters.debitGlobalSequence
  if (filters.applyGlobalSequence) q.operation_id = filters.applyGlobalSequence
  if (filters.processHash) q.process_hash = filters.processHash
  await router.replace({ query: q })
  await reload()
}

async function clearIdQueryAndReload(): Promise<void> {
  const q = { ...route.query }
  delete q.posting_id
  delete q.operation_id
  delete q.process_hash
  await router.replace({ query: q })
  await reload()
}

async function clearIdFilter(): Promise<void> {
  filters.debitGlobalSequence = null
  filters.applyGlobalSequence = null
  filters.processHash = null
  searchInput.value = ''
  await clearIdQueryAndReload()
}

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

const accountFilterLabel = computed(() => {
  if (filters.accountId !== null) {
    const displayCode = Math.round(filters.accountId / 1000)
    return t('reports.postingsPage.chip.account', { account: displayCode, accountSuffix: filters.accountName ? ` — ${filters.accountName}` : '' })
  }
  return ''
})

async function clearAccountFilter(): Promise<void> {
  filters.accountId = null
  filters.accountName = ''
  const q = { ...route.query }
  delete q.account_id
  await router.replace({ query: q })
  await reload()
}

async function clearUsernameFilter(): Promise<void> {
  filters.username = null
  const q = { ...route.query }
  delete q.username
  await router.replace({ query: q })
  await reload()
}

const hasAnyFilter = computed(
  () =>
    !!filters.dateFrom ||
    !!filters.dateTo ||
    filters.accountId !== null ||
    !!filters.username ||
    !!filters.debitGlobalSequence ||
    !!filters.applyGlobalSequence ||
    !!filters.processHash,
)

async function resetFilters(): Promise<void> {
  filters.dateFrom = ''
  filters.dateTo = ''
  filters.accountId = null
  filters.accountName = ''
  filters.username = null
  filters.debitGlobalSequence = null
  filters.applyGlobalSequence = null
  filters.processHash = null
  searchInput.value = ''
  const q = { ...route.query }
  delete q.account_id
  delete q.username
  delete q.posting_id
  delete q.operation_id
  delete q.process_hash
  await router.replace({ query: q })
  await reload()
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
    const input: ILedger2PostingsFilterInput = {
      coopname: info.coopname,
      page: page.value,
      limit: PAGE_SIZE,
      sortOrder: 'DESC',
    }
    if (filters.accountId !== null) input.accountId = filters.accountId
    if (filters.username) input.username = filters.username
    if (filters.debitGlobalSequence) input.debitGlobalSequence = filters.debitGlobalSequence
    if (filters.applyGlobalSequence) input.applyGlobalSequence = filters.applyGlobalSequence
    if (filters.processHash) input.processHash = filters.processHash
    if (filters.dateFrom) input.dateFrom = new Date(filters.dateFrom)
    if (filters.dateTo) {
      const to = new Date(filters.dateTo)
      to.setHours(23, 59, 59, 999)
      input.dateTo = to
    }

    const resp = await registries.loadPostings(input)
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
      const code = Math.round(filters.accountId / 1000)
      filters.accountName = Ledger2.getAccountName(code) ?? ''
    }
    if (route.query.username) {
      filters.username = String(route.query.username)
    }
    if (route.query.posting_id) {
      filters.debitGlobalSequence = String(route.query.posting_id)
      searchInput.value = filters.debitGlobalSequence
    }
    if (route.query.operation_id) {
      filters.applyGlobalSequence = String(route.query.operation_id)
    }
    if (route.query.process_hash) {
      filters.processHash = String(route.query.process_hash).toLowerCase()
      if (!searchInput.value) searchInput.value = filters.processHash
    }
    await load()
  } catch (e) {
    FailAlert(e)
  }
})

useLiveReload(LEDGER_LIVE_TABLES, load)
</script>

<style scoped lang="scss">
.postings-page {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}

.postings-page__filters {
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

.postings-page__filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-3);
}

.postings-page__search {
  flex: 1 1 240px;
  min-width: 200px;
}

.postings-page__account-select {
  flex: 0 1 230px;
  min-width: 180px;
}

.postings-page__date-input {
  flex: 0 1 150px;
  min-width: 140px;
}

.postings-page__chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-2);
}

.postings-page__chip-remove {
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

.postings-page__date {
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.postings-page__title {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.postings-page__meta {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
  margin-top: 2px;
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-3);
}

.postings-page__subject {
  color: var(--p-ink);
}

.postings-page__amount {
  font-weight: 600;
  color: var(--p-ink);
}

.postings-page__amount--empty {
  font-weight: 400;
  color: var(--p-ink-3);
}
</style>
