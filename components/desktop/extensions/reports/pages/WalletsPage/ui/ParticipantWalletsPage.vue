<template lang="pug">
//- Реестр кошельков пайщиков.
//- Зоны страницы: поиск по пайщику (единый FilterBar) → таблица остатков по
//- программам и итогу (без замочков и техкодов) → правая панель пайщика
//- (сумма крупно, разбивка по программам, последние операции).
.participant-wallets-page
  ParticipantContextBar(
    v-if='queryUsername'
    :username='queryUsername'
    :from='fromOrigin'
    @clear='clearParticipantFilter'
  )
  FilterBar(
    :search='searchQuery'
    :search-placeholder='$t("reports.participantWalletsPage.searchLabel")'
    hide-reset
    @update:search='(v) => (searchQuery = v)'
  )

  BaseTable(
    v-if='firstLoad || filteredRows.length'
    :columns='columns'
    :rows='filteredRows'
    row-key='username'
    :loading='firstLoad'
    :skeleton-rows='8'
    :min-width='tableMinWidth'
    sticky-header
    clickable-rows
    @row-click='openParticipant'
  )
    template(#cell-name='{ row }')
      .participant-wallets-page__name {{ row.name || '—' }}
      .participant-wallets-page__username {{ row.username }}

    template(
      v-for='prog in data.programs'
      :key='prog.id'
      #[`cell-prog_${prog.id}`]='{ row }'
    )
      span(:class='cellTextClass(data.matrix[row.username]?.[prog.id])')
        | {{ formatCell(data.matrix[row.username]?.[prog.id]) }}

    template(#cell-total='{ row }')
      span.participant-wallets-page__total(:class='{ "participant-wallets-page__muted": totalFor(row.username).available === 0 }')
        | {{ formatAsset2Digits(`${totalFor(row.username).available} RUB`) }}

    template(#footer v-if='!firstLoad && filteredRows.length')
      .participant-wallets-page__footer
        span.participant-wallets-page__footer-label {{ $t('reports.participantWalletsPage.sumByProgramLabel') }}
        span.participant-wallets-page__footer-sum {{ formatAsset2Digits(`${grandTotal.available} RUB`) }}

  EmptyState(
    v-else
    :title='$t("reports.participantWalletsPage.emptyLabel")'
    :body='searchQuery ? $t("reports.participantWalletsPage.emptyBody") : undefined'
  )
    template(#icon)
      q-icon(name='groups' size='22px')
    template(#action v-if='searchQuery')
      BaseButton(variant='secondary' size='sm' @click='searchQuery = ""')
        | {{ $t('reports.participantWalletsPage.resetLabel') }}

  //- Правая панель пайщика: общий остаток, разбивка по программам, операции.
  DetailsDrawer(
    :model-value='!!selectedParticipant'
    :title='selectedParticipant ? (selectedParticipant.name || selectedParticipant.username) : ""'
    :width='640'
    @update:model-value='(open) => { if (!open) selectedUsername = null }'
  )
    template(#actions v-if='selectedParticipant')
      BaseButton(variant='secondary' size='sm' @click='goToParticipantOperations(selectedParticipant.username)')
        template(#icon-left)
          q-icon(name='receipt_long' size='16px')
        | {{ $t('reports.participantWalletsPage.toOperationsLabel') }}

    template(v-if='selectedParticipant')
      BaseCard.participant-wallets-page__hero(variant='flat')
        .participant-wallets-page__hero-row
          .participant-wallets-page__hero-info
            DataRow(
              align='vertical'
              :label='$t("reports.participantWalletsPage.usernameLabel")'
              :value='selectedParticipant.username'
              mono
              copyable
            )
          .participant-wallets-page__hero-money
            .participant-wallets-page__eyebrow {{ $t('reports.participantWalletsPage.totalBalanceLabel') }}
            .participant-wallets-page__hero-sum
              | {{ formatAsset2Digits(`${totalFor(selectedParticipant.username).available} RUB`) }}

      q-tabs.q-mt-md(v-model='drawerTab' dense align='left' no-caps)
        q-tab(name='programs' :label='$t("reports.participantWalletsPage.programsTab")')
        q-tab(name='operations' :label='$t("reports.participantWalletsPage.operationsLabel")')
      q-separator

      .participant-wallets-page__drawer-body
        template(v-if='drawerTab === "programs"')
          .participant-wallets-page__program-list
            DataRow(
              v-for='prog in data.programs'
              :key='prog.id'
              align='spread'
              :label='prog.title'
              :value='programRowValue(selectedParticipant.username, prog.id)'
            )
        template(v-else)
          .participant-wallets-page__ops(v-if='opsLoading || participantOps.length')
            template(v-if='opsLoading && !participantOps.length')
              q-skeleton.participant-wallets-page__skel(v-for='n in 4' :key='n' type='rect' height='52px')
            button.participant-wallets-page__op-row(
              v-for='op in participantOps'
              :key='op.globalSequence'
              type='button'
              @click='openOperation(op)'
            )
              .participant-wallets-page__op-main
                .participant-wallets-page__op-title {{ operationTitle(op) }}
                .participant-wallets-page__op-meta {{ formatDate(op.createdAt) }} · № {{ op.globalSequence }}
              .participant-wallets-page__op-amount {{ op.quantity ? formatAsset2Digits(op.quantity) : '—' }}
          EmptyState(
            v-else
            :title='$t("reports.participantWalletsPage.operationsEmptyLabel")'
            :body='$t("reports.participantWalletsPage.operationsEmptyBody")'
          )

  OperationDetailsDrawer(
    :coopname='info.coopname'
    :operation='openedOperation'
    @close='openedOperation = null'
  )
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ParticipantContextBar } from 'src/entities/Account'
import { useLiveReload } from 'src/shared/lib/realtime'
import { PARTICIPANT_WALLETS_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live'
import { uiLocale } from 'src/shared/i18n'
import { FailAlert } from 'src/shared/api'
import { useSystemStore } from 'src/entities/System/model'
import { formatAsset2Digits } from 'src/shared/lib/utils'
import { useFirstLoad } from 'src/shared/lib/composables'
import { loadDeskParticipants, useDeskRegistries, type IDeskParticipant } from 'app/extensions/reports/shared/lib/registries'
import type { ILedger2Operation } from 'src/entities/Ledger2'
import { BaseButton, BaseCard, BaseTable, EmptyState } from '@coopenomics/ui-kit'
import type { BaseTableColumn } from '@coopenomics/ui-kit'
import { DataRow, DetailsDrawer, FilterBar } from 'src/shared/ui/domain'
import { OperationDetailsDrawer, type OperationRef } from '../../../shared/ui'
import { Ledger2 } from 'cooptypes'
import {
  loadProgramsAndWallets,
  type IProgramsAndWallets,
  type IWalletCell,
} from './participant-wallets-api'
import { t as i18nT } from '../../../i18n'

const { info } = useSystemStore()
const route = useRoute()
const router = useRouter()
const registries = useDeskRegistries()

const queryUsername = computed(() =>
  typeof route.query.username === 'string' ? route.query.username : '',
)
const fromOrigin = computed(() =>
  typeof route.query.from === 'string' ? route.query.from : undefined,
)

const loading = ref(true)
const firstLoad = useFirstLoad(loading)
const searchQuery = ref(queryUsername.value)

const clearParticipantFilter = (): void => {
  searchQuery.value = ''
  const nextQuery = { ...route.query }
  delete nextQuery.username
  delete nextQuery.from
  void router.replace({ name: route.name ?? 'reports-wallets-participants', params: route.params, query: nextQuery })
}

watch(queryUsername, (next) => {
  if (next && searchQuery.value !== next) searchQuery.value = next
})

watch(searchQuery, (next) => {
  if (!next.trim() && queryUsername.value) {
    const nextQuery = { ...route.query }
    delete nextQuery.username
    delete nextQuery.from
    void router.replace({ name: route.name ?? 'reports-wallets-participants', params: route.params, query: nextQuery })
  }
})

const data = ref<IProgramsAndWallets>({
  programs: [],
  matrix: {},
  totals: {},
})
const rows = ref<IDeskParticipant[]>([])

const filteredRows = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return rows.value
  return rows.value.filter(
    (r) =>
      (r.name ?? '').toLowerCase().includes(q) ||
      r.username.toLowerCase().includes(q),
  )
})

function totalFor(username: string): IWalletCell {
  const row = data.value.matrix[username]
  if (!row) return { available: 0 }
  let a = 0
  for (const c of Object.values(row)) {
    a += c.available
  }
  return { available: a }
}

const grandTotal = computed<IWalletCell>(() => {
  let a = 0
  for (const r of filteredRows.value) {
    a += totalFor(r.username).available
  }
  return { available: a }
})

/** Сокращаем длинные префиксы «ЦПП » в шапке матрицы, чтобы колонки не выталкивали «Итого». */
function shortProgramLabel(title: string): string {
  return title.replace(/^ЦПП\s+/i, '').trim()
}

/** Ширина колонки программы по длине заголовка + место под стрелку сортировки, чтобы текст не обрезался. */
function programColWidth(title: string): number {
  const label = shortProgramLabel(title)
  return Math.max(135, label.length * 10 + 52)
}

/** Минимальная ширина таблицы равна сумме всех колонок: при узком окне или увеличении масштаба включается горизонтальная прокрутка внутри таблицы. */
const tableMinWidth = computed(() => {
  const progsWidth = data.value.programs.reduce((sum, p) => sum + programColWidth(p.title), 0)
  return `${220 + progsWidth + 145}px`
})

const columns = computed<BaseTableColumn<IDeskParticipant>[]>(() => {
  const progCols: BaseTableColumn<IDeskParticipant>[] = data.value.programs.map((prog) => ({
    key: `prog_${prog.id}`,
    label: shortProgramLabel(prog.title),
    align: 'right',
    numeric: true,
    nowrap: true,
    width: `${programColWidth(prog.title)}px`,
    field: (row) => data.value.matrix[row.username]?.[prog.id]?.available ?? -1,
    sortable: true,
  }))
  return [
    {
      key: 'name',
      label: i18nT('reports.participantWalletsPage.column.name'),
      width: '220px',
      field: (row) => row.name || row.username,
      sortable: true,
    },
    ...progCols,
    {
      key: 'total',
      label: i18nT('reports.participantWalletsPage.totalLabel'),
      align: 'right',
      numeric: true,
      nowrap: true,
      width: '145px',
      field: (row) => totalFor(row.username).available,
      sortable: true,
    },
  ]
})

function formatCell(cell?: IWalletCell): string {
  if (!cell) return '—'
  return formatAsset2Digits(`${cell.available} RUB`)
}

function cellTextClass(cell?: IWalletCell): string {
  if (!cell || cell.available === 0) return 'participant-wallets-page__muted'
  return 'participant-wallets-page__value'
}

function programRowValue(username: string, progId: number): string {
  const cell = data.value.matrix[username]?.[progId]
  if (!cell) return i18nT('reports.participantWalletsPage.notParticipating')
  return formatAsset2Digits(`${cell.available} RUB`)
}

// Правая панель пайщика
const selectedUsername = ref<string | null>(null)
const selectedParticipant = computed(() =>
  rows.value.find((r) => r.username === selectedUsername.value) ?? null,
)
const drawerTab = ref<'programs' | 'operations'>('programs')
const participantOps = ref<ILedger2Operation[]>([])
const opsLoading = ref(false)

const openedOperation = ref<OperationRef | null>(null)

function openOperation(op: ILedger2Operation): void {
  openedOperation.value = {
    globalSequence: String(op.globalSequence),
    processHash: op.processHash,
    operationCode: op.operationCode,
    memo: op.memo,
    quantity: op.quantity,
    createdAt: op.createdAt,
    action: op.action,
  }
}

function operationTitle(op: ILedger2Operation): string {
  if (op.operationCode) return Ledger2.getOperationHumanName(op.operationCode) ?? op.operationCode
  if (op.action === 'walmove') return Ledger2.getOperationHumanName('o.adj.walmove') ?? i18nT('reports.participantWalletsPage.walletTransferTitle')
  if (op.action === 'revert') return Ledger2.getOperationHumanName('o.adj.rev') ?? i18nT('reports.participantWalletsPage.operationRevertTitle')
  return i18nT('reports.participantWalletsPage.defaultOperationTitle')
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

async function openParticipant(row: IDeskParticipant): Promise<void> {
  selectedUsername.value = row.username
  drawerTab.value = 'programs'
  participantOps.value = []
  opsLoading.value = true
  try {
    const resp = await registries.loadHistory({
      coopname: info.coopname,
      username: row.username,
      actionNames: ['apply', 'walmove', 'revert'],
      page: 1,
      limit: 25,
      sortOrder: 'DESC',
    })
    if (selectedUsername.value === row.username) {
      participantOps.value = resp?.items ?? []
    }
  } catch (e) {
    FailAlert(e)
  } finally {
    if (selectedUsername.value === row.username) {
      opsLoading.value = false
    }
  }
}

function goToParticipantOperations(username: string): void {
  selectedUsername.value = null
  void router.push({ name: 'reports-operations', query: { username } })
}

async function reload(): Promise<void> {
  loading.value = true
  try {
    const [walletsData, participants] = await Promise.all([
      loadProgramsAndWallets(info.coopname),
      loadDeskParticipants(true),
    ])
    data.value = walletsData
    rows.value = participants
      .slice()
      .sort((a, b) => (a.name || a.username).toLowerCase().localeCompare((b.name || b.username).toLowerCase(), uiLocale()))
  } catch (e) {
    FailAlert(e, i18nT('reports.participantWalletsPage.loadError'))
  } finally {
    loading.value = false
  }
}

defineExpose({ reload })

onMounted(() => void reload())
useLiveReload(PARTICIPANT_WALLETS_LIVE_TABLES, reload)
</script>

<style scoped lang="scss">
.participant-wallets-page {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.participant-wallets-page__name {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.participant-wallets-page__username {
  margin-top: 2px;
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-3);
}

.participant-wallets-page__value {
  font-weight: 500;
  color: var(--p-ink);
}

.participant-wallets-page__total {
  font-weight: 600;
  color: var(--p-ink);
}

.participant-wallets-page__muted {
  font-weight: 400;
  color: var(--p-ink-3);
}

.participant-wallets-page__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: var(--p-1) var(--p-2);
}

.participant-wallets-page__footer-label {
  font-weight: 600;
  color: var(--p-ink-2);
}

.participant-wallets-page__footer-sum {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.participant-wallets-page__hero-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-5);
  flex-wrap: wrap;
}

.participant-wallets-page__hero-info {
  flex: 1 1 220px;
  min-width: 0;
}

.participant-wallets-page__hero-money {
  text-align: right;
  flex: none;
}

.participant-wallets-page__eyebrow {
  font-size: var(--p-fs-eyebrow);
  color: var(--p-ink-3);
  margin-bottom: var(--p-1);
}

.participant-wallets-page__hero-sum {
  font-size: var(--p-fs-h1);
  line-height: var(--p-lh-h1);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.participant-wallets-page__drawer-body {
  padding-top: var(--p-4);
}

.participant-wallets-page__program-list {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.participant-wallets-page__ops {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  overflow: hidden;
}

.participant-wallets-page__skel {
  margin: var(--p-2) var(--p-3);
}

.participant-wallets-page__op-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--p-4);
  padding: var(--p-3) var(--p-4);
  border: 0;
  border-bottom: 1px solid var(--p-line);
  background: var(--p-surface);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background var(--p-dur-fast, 120ms) ease;

  &:last-child {
    border-bottom: 0;
  }

  &:hover {
    background: var(--p-surface-2);
  }
}

.participant-wallets-page__op-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.participant-wallets-page__op-title {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.participant-wallets-page__op-meta {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}

.participant-wallets-page__op-amount {
  white-space: nowrap;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}
</style>
