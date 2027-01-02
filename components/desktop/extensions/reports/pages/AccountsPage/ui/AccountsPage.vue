<template lang="pug">
//- Реестр счетов (оборотно-сальдовая ведомость по счетам плана).
//- Зоны страницы: таблица счетов (счёт + метка А/П · наименование · дебет ·
//- кредит · сальдо · строка итого оборотов) → правая панель счёта (сальдо
//- крупно, обороты, вкладки «Субсчета (кошельки)» и «Проводки»).
.accounts-page
  BaseTable(
    v-if='firstLoad || accounts.length'
    :columns='columns'
    :rows='accounts'
    row-key='id'
    :loading='firstLoad'
    :skeleton-rows='6'
    min-width='720px'
    clickable-rows
    @row-click='openAccount'
  )
    template(#cell-id='{ row }')
      .accounts-page__code-cell
        AccountIdCell(:account-code='displayCode(row.id)')
        span.accounts-page__kind-tag
          | {{ row.accountType === 0 ? $t('reports.accountsPage.activeShort') : $t('reports.accountsPage.passiveShort') }}
          q-tooltip {{ row.accountType === 0 ? $t('reports.accountsPage.status.active') : $t('reports.accountsPage.status.passive') }}

    template(#cell-name='{ row }')
      .accounts-page__name {{ row.name }}
      .accounts-page__sub(v-if='walletsOfAccount(row.id).length')
        | {{ walletsCountLabel(walletsOfAccount(row.id).length) }}

    template(#cell-debit='{ row }')
      span.accounts-page__turnover(:class='{ "accounts-page__zero": isZeroAmount(row.debitBalance) }')
        | {{ formatAmountOrDash(row.debitBalance) }}

    template(#cell-credit='{ row }')
      span.accounts-page__turnover(:class='{ "accounts-page__zero": isZeroAmount(row.creditBalance) }')
        | {{ formatAmountOrDash(row.creditBalance) }}

    template(#cell-balance='{ row }')
      span.accounts-page__balance(:class='{ "accounts-page__zero": isZeroAmount(row.balance) }')
        | {{ formatAmountOrDash(row.balance) }}

    template(#footer v-if='!firstLoad && accounts.length')
      .accounts-page__footer
        span.accounts-page__footer-label {{ $t('reports.accountsPage.totalTurnoversLabel') }}
        .accounts-page__footer-sums
          span.accounts-page__footer-pair
            span.accounts-page__footer-eyebrow {{ $t('reports.accountsPage.debitLabel') }}:
            span.accounts-page__footer-num {{ formatAsset2Digits(totalDebit) }}
          span.accounts-page__footer-pair
            span.accounts-page__footer-eyebrow {{ $t('reports.accountsPage.creditLabel') }}:
            span.accounts-page__footer-num {{ formatAsset2Digits(totalCredit) }}

  EmptyState(
    v-else
    :title='$t("reports.accountsPage.emptyLabel")'
  )
    template(#icon)
      q-icon(name='list_alt' size='22px')

  //- Правая панель счёта: сальдо, обороты, субсчета-кошельки и проводки.
  DetailsDrawer(
    :model-value='!!selectedAccount'
    :title='selectedAccount ? `${formattedCode(selectedAccount.id)} · ${selectedAccount.name}` : ""'
    :width='640'
    @update:model-value='(open) => { if (!open) selectedAccountId = null }'
  )
    template(#actions v-if='selectedAccount')
      BaseButton.accounts-page__header-btn(variant='secondary' size='sm' @click='goToAccountPostings(selectedAccount.id)')
        | {{ $t('reports.accountsPage.allPostingsLabel') }}

    template(v-if='selectedAccount')
      .accounts-page__hero
        .accounts-page__hero-row
          .accounts-page__hero-info
            BaseBadge(variant='neutral')
              | {{ selectedAccount.accountType === 0 ? $t('reports.accountsPage.status.active') : $t('reports.accountsPage.status.passive') }}
            .accounts-page__hero-turnovers
              span
                span.t-muted {{ $t('reports.accountsPage.debitLabel') }}:
                | &nbsp;
                span.accounts-page__hero-num {{ formatAmountOrDash(selectedAccount.debitBalance) }}
              span ·
              span
                span.t-muted {{ $t('reports.accountsPage.creditLabel') }}:
                | &nbsp;
                span.accounts-page__hero-num {{ formatAmountOrDash(selectedAccount.creditBalance) }}
          .accounts-page__hero-money
            .accounts-page__hero-sum {{ formatAmountOrDash(selectedAccount.balance) }}
            .accounts-page__hero-caption {{ $t('reports.accountsPage.balanceLabel') }}

      q-tabs.q-mt-md(v-model='drawerTab' dense align='left' no-caps)
        q-tab(name='wallets' :label='$t("reports.accountsPage.tabs.wallets")')
        q-tab(name='postings' :label='$t("reports.accountsPage.tabs.postings")')
      q-separator

      .accounts-page__drawer-body
        template(v-if='drawerTab === "wallets"')
          .accounts-page__wallet-list(v-if='selectedWallets.length')
            .accounts-page__wallet-item(v-for='wallet in selectedWallets' :key='wallet.id')
              .accounts-page__wallet-main
                .accounts-page__wallet-name {{ wallet.name }}
                .accounts-page__wallet-code {{ wallet.id }}
              .accounts-page__wallet-sum(:class='{ "accounts-page__zero": isZeroAmount(wallet.available) }')
                | {{ formatAsset2Digits(wallet.available) }}
          EmptyState(
            v-else
            :title='$t("reports.accountsPage.walletsEmptyLabel")'
            :body='$t("reports.accountsPage.walletsEmptyBody")'
          )
        template(v-else)
          .accounts-page__postings(v-if='postingsLoading || accountPostings.length')
            template(v-if='postingsLoading && !accountPostings.length')
              q-skeleton.accounts-page__skel(v-for='n in 4' :key='n' type='rect' height='54px')
            button.accounts-page__posting-row(
              v-for='row in accountPostings'
              :key='row.globalSequence'
              type='button'
              :disabled='!row.parentApplyGlobalSequence'
              @click='openOperation(row)'
            )
              .accounts-page__posting-main
                .accounts-page__posting-title {{ postingTitle(row) }}
                .accounts-page__posting-meta {{ formatDate(row.createdAt) }} · № {{ row.globalSequence }}
              .accounts-page__posting-right
                .accounts-page__posting-amount(:class='postingAmountClass(row, selectedAccount.accountType)')
                  | {{ signedPostingAmount(row, selectedAccount.accountType) }}
                .accounts-page__posting-side
                  | {{ row.action === 'debit' ? $t('reports.accountsPage.debitLabel') : $t('reports.accountsPage.creditLabel') }}
          EmptyState(
            v-else
            :title='$t("reports.accountsPage.postingsEmptyLabel")'
            :body='$t("reports.accountsPage.postingsEmptyBody")'
          )

  OperationDetailsDrawer(
    :coopname='info.coopname'
    :operation='openedOperation'
    @close='openedOperation = null'
  )
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useLiveReload } from 'src/shared/lib/realtime'
import { LEDGER_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live'
import { useDeskRegistries } from 'app/extensions/reports/shared/lib/registries'
import { uiLocale } from 'src/shared/i18n'
import { addAssets, formatAsset2Digits } from 'src/shared/lib/utils'
import { useFirstLoad } from 'src/shared/lib/composables'
import { useSystemStore } from 'src/entities/System/model'
import type { ILedger2Account, ILedger2Operation, ILedger2Wallet } from 'src/entities/Ledger2'
import { FailAlert } from 'src/shared/api'
import { getWalletAccount } from 'src/shared/lib/ledger2'
import { BaseBadge, BaseButton, BaseTable, EmptyState } from '@coopenomics/ui-kit'
import type { BaseTableColumn } from '@coopenomics/ui-kit'
import { DetailsDrawer } from 'src/shared/ui/domain'
import { AccountIdCell, OperationDetailsDrawer, type OperationRef } from '../../../shared/ui'
import { Ledger2 } from 'cooptypes'
import { t } from '../../../i18n'

const { info } = useSystemStore()
const router = useRouter()
const registries = useDeskRegistries()

const loading = ref(true)
const firstLoad = useFirstLoad(loading)
const accounts = ref<ILedger2Account[]>([])
const wallets = ref<ILedger2Wallet[]>([])

const selectedAccountId = ref<number | null>(null)
const selectedAccount = computed(() =>
  accounts.value.find((a) => a.id === selectedAccountId.value) ?? null,
)
const selectedWallets = computed(() =>
  selectedAccount.value ? walletsOfAccount(selectedAccount.value.id) : [],
)

const drawerTab = ref<'wallets' | 'postings'>('wallets')
const accountPostings = ref<ILedger2Operation[]>([])
const postingsLoading = ref(false)

const openedOperation = ref<OperationRef | null>(null)

function openOperation(row: ILedger2Operation): void {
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

function displayCode(id: number): number {
  return Math.round(id / 1000)
}

function formattedCode(id: number): string {
  return String(displayCode(id)).padStart(2, '0')
}

function isZeroAmount(qty: string | null | undefined): boolean {
  if (!qty) return true
  return Math.abs(parseFloat(qty) || 0) < 0.005
}

function formatAmountOrDash(qty: string | null | undefined): string {
  if (isZeroAmount(qty)) return '—'
  return formatAsset2Digits(qty)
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

function walletsOfAccount(accountId: number): ILedger2Wallet[] {
  return wallets.value.filter((w) => getWalletAccount(w.id) === accountId)
}

function walletsCountLabel(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return t('reports.accountsPage.subaccountOne', { count })
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return t('reports.accountsPage.subaccountFew', { count })
  return t('reports.accountsPage.subaccountMany', { count })
}

function postingTitle(row: ILedger2Operation): string {
  if (row.operationCode) return Ledger2.getOperationHumanName(row.operationCode) ?? row.operationCode
  if (row.memo) {
    return row.memo
      .replace(/(?:,?\s*(?:от|с|для|по))?\s*username=[a-z1-5.]+$/i, '')
      .trim()
  }
  return t('reports.accountsPage.defaultPostingTitle')
}

/** Увеличивает ли проводка остаток счёта: на активном (0) — Дебет, на пассивном (1) — Кредит. */
function isAccountIncrease(row: ILedger2Operation, accountType: number): boolean {
  return accountType === 0 ? row.action === 'debit' : row.action === 'credit'
}

function signedPostingAmount(row: ILedger2Operation, accountType: number): string {
  if (!row.quantity) return '—'
  const formatted = formatAsset2Digits(row.quantity)
  return isAccountIncrease(row, accountType) ? `+${formatted}` : `−${formatted}`
}

function postingAmountClass(row: ILedger2Operation, accountType: number): string {
  return isAccountIncrease(row, accountType) ? 'accounts-page__posting-in' : 'accounts-page__posting-out'
}

const totalDebit = computed(() =>
  accounts.value.reduce((acc, a) => addAssets(acc, a.debitBalance || '0'), '0'),
)

const totalCredit = computed(() =>
  accounts.value.reduce((acc, a) => addAssets(acc, a.creditBalance || '0'), '0'),
)

const columns: BaseTableColumn<ILedger2Account>[] = [
  { key: 'id', label: t('reports.accountsPage.column.account'), width: '105px', nowrap: true, field: 'id', sortable: true },
  { key: 'name', label: t('reports.accountsPage.column.name'), field: 'name', sortable: true },
  {
    key: 'debit',
    label: t('reports.accountsPage.debitLabel'),
    align: 'right',
    numeric: true,
    nowrap: true,
    width: '165px',
    field: (row) => parseFloat(row.debitBalance || '0') || 0,
    sortable: true,
  },
  {
    key: 'credit',
    label: t('reports.accountsPage.creditLabel'),
    align: 'right',
    numeric: true,
    nowrap: true,
    width: '165px',
    field: (row) => parseFloat(row.creditBalance || '0') || 0,
    sortable: true,
  },
  {
    key: 'balance',
    label: t('reports.accountsPage.balanceLabel'),
    align: 'right',
    numeric: true,
    nowrap: true,
    width: '165px',
    field: (row) => parseFloat(row.balance || '0') || 0,
    sortable: true,
  },
]

async function openAccount(row: ILedger2Account): Promise<void> {
  selectedAccountId.value = row.id
  drawerTab.value = walletsOfAccount(row.id).length ? 'wallets' : 'postings'
  accountPostings.value = []
  postingsLoading.value = true
  try {
    const resp = await registries.loadHistory({
      coopname: info.coopname,
      accountId: row.id,
      actionNames: ['debit', 'credit'],
      limit: 25,
      sortOrder: 'DESC',
    })
    if (selectedAccountId.value === row.id) {
      accountPostings.value = resp?.items ?? []
    }
  } catch (e) {
    FailAlert(e)
  } finally {
    if (selectedAccountId.value === row.id) {
      postingsLoading.value = false
    }
  }
}

function goToAccountPostings(accountId: number): void {
  selectedAccountId.value = null
  void router.push({ name: 'reports-postings', query: { account_id: String(accountId) } })
}

async function loadAccounts(): Promise<void> {
  try {
    loading.value = true
    const [rows, walletRows] = await Promise.all([
      registries.loadAccounts(info.coopname),
      registries.loadWallets(info.coopname),
    ])
    accounts.value = [...rows].sort((a, b) => a.id - b.id)
    wallets.value = walletRows
  } catch (e) {
    FailAlert(e)
  } finally {
    loading.value = false
  }
}

onMounted(loadAccounts)
useLiveReload(LEDGER_LIVE_TABLES, loadAccounts)
</script>

<style scoped lang="scss">
.accounts-page {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}

.accounts-page__code-cell {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
}

.accounts-page__kind-tag {
  font-size: 11px;
  font-weight: 600;
  color: var(--p-ink-3);
  cursor: help;
}

.accounts-page__name {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.accounts-page__sub {
  margin-top: 2px;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.accounts-page__turnover {
  color: var(--p-ink-2);
}

.accounts-page__balance {
  font-weight: 600;
  color: var(--p-ink);
}

.accounts-page__zero {
  font-weight: 400;
  color: var(--p-ink-3);
}

.accounts-page__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-3);
  width: 100%;
  padding: var(--p-1) var(--p-2);
}

.accounts-page__footer-label {
  font-weight: 600;
  color: var(--p-ink-2);
}

.accounts-page__footer-sums {
  display: flex;
  align-items: center;
  gap: var(--p-5);
}

.accounts-page__footer-pair {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
}

.accounts-page__footer-eyebrow {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.accounts-page__footer-num {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.accounts-page__header-btn {
  white-space: nowrap;
  flex-shrink: 0;
}

.accounts-page__hero-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-5);
  flex-wrap: wrap;
}

.accounts-page__hero-info {
  flex: 1 1 240px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--p-3);
}

.accounts-page__hero-turnovers {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
  font-size: var(--p-fs-body-sm);
}

.accounts-page__hero-num {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.accounts-page__hero-money {
  text-align: right;
  flex: none;
}

.accounts-page__hero-caption {
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.accounts-page__hero-sum {
  font-size: var(--p-fs-h1);
  line-height: var(--p-lh-h1);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.accounts-page__drawer-body {
  padding-top: var(--p-4);
}

.accounts-page__wallet-list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  overflow: hidden;
}

.accounts-page__wallet-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--p-4);
  padding: var(--p-3) var(--p-4);
  border-bottom: 1px solid var(--p-line);
  background: var(--p-surface);

  &:last-child {
    border-bottom: 0;
  }
}

.accounts-page__wallet-main {
  min-width: 0;
}

.accounts-page__wallet-name {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.accounts-page__wallet-code {
  margin-top: 2px;
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-3);
}

.accounts-page__wallet-sum {
  white-space: nowrap;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.accounts-page__postings {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  overflow: hidden;
}

.accounts-page__skel {
  margin: var(--p-2) var(--p-3);
}

.accounts-page__posting-row {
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

  &:hover:not(:disabled) {
    background: var(--p-surface-2);
  }

  &:disabled {
    cursor: default;
  }
}

.accounts-page__posting-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.accounts-page__posting-title {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.accounts-page__posting-meta {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}

.accounts-page__posting-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  flex-shrink: 0;
}

.accounts-page__posting-amount {
  white-space: nowrap;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.accounts-page__posting-in {
  color: var(--p-pos);
}

.accounts-page__posting-out {
  color: var(--p-ink);
}

.accounts-page__posting-side {
  font-size: var(--p-fs-eyebrow);
  color: var(--p-ink-3);
}
</style>
