<template lang="pug">
//- Реестр кошельков кооператива.
//- Зоны страницы: таблица кошельков (название и тихий код · счёт · доступно ·
//- итог в подвале) → правая панель кошелька (остаток крупно, счёт, лента
//- движений на русском с открытием OperationDetailsDrawer).
.coop-wallets-page
  BaseTable(
    v-if='firstLoad || wallets.length'
    :columns='columns'
    :rows='wallets'
    row-key='id'
    :loading='firstLoad'
    :skeleton-rows='8'
    min-width='640px'
    clickable-rows
    @row-click='openWallet'
  )
    template(#cell-name='{ row }')
      .coop-wallets-page__name {{ row.name }}
      .coop-wallets-page__code {{ row.id }}

    template(#cell-account='{ row }')
      AccountIdCell(
        v-if='getWalletAccount(row.id)'
        :account-code='Math.round(getWalletAccount(row.id) / 1000)'
      )
      span.t-faint(v-else) —

    template(#cell-available='{ row }')
      span.coop-wallets-page__amount(:class='{ "coop-wallets-page__amount--zero": isZeroAmount(row.available) }')
        | {{ isZeroAmount(row.available) ? '—' : formatAsset2Digits(row.available) }}

    template(#footer v-if='!firstLoad && wallets.length')
      .coop-wallets-page__footer
        span.coop-wallets-page__footer-label {{ $t('reports.coopWalletsPage.totalLabel') }}
        span.coop-wallets-page__footer-sum {{ formatAsset2Digits(totalAvailable) }}

  EmptyState(
    v-else
    :title='$t("reports.coopWalletsPage.emptyLabel")'
  )
    template(#icon)
      q-icon(name='account_balance_wallet' size='22px')

  //- Правая панель кошелька кооператива.
  DetailsDrawer(
    :model-value='!!selectedWallet'
    :title='selectedWallet ? selectedWallet.name : ""'
    :width='640'
    @update:model-value='(open) => { if (!open) selectedWalletId = null }'
  )
    template(#actions v-if='selectedWallet')
      BaseButton.coop-wallets-page__header-btn(variant='secondary' size='sm' @click='goToWalletOperations(selectedWallet.id)')
        | {{ $t('reports.coopWalletsPage.toOperationsLabel') }}

    template(v-if='selectedWallet')
      .coop-wallets-page__hero
        .coop-wallets-page__hero-row
          .coop-wallets-page__hero-info
            .coop-wallets-page__hero-account(v-if='selectedAccountCode')
              AccountIdCell(:account-code='selectedAccountCode' show-name)
            DataRow(
              align='vertical'
              :label='$t("reports.coopWalletsPage.walletCodeLabel")'
              :value='selectedWallet.id'
              mono
              copyable
            )
          .coop-wallets-page__hero-money
            .coop-wallets-page__hero-sum {{ formatAsset2Digits(selectedWallet.available) }}
            .coop-wallets-page__hero-caption {{ $t('reports.coopWalletsPage.availableLabel') }}

      section.coop-wallets-page__section
        h4.coop-wallets-page__section-title {{ $t('reports.coopWalletsPage.movementsTitle') }}
        .coop-wallets-page__movements(v-if='movementsLoading || movements.length')
          template(v-if='movementsLoading && !movements.length')
            q-skeleton.coop-wallets-page__skel(v-for='n in 4' :key='n' type='rect' height='56px')
          button.coop-wallets-page__movement-row(
            v-for='row in movements'
            :key='row.globalSequence'
            type='button'
            @click='openOperation(row)'
          )
            .coop-wallets-page__movement-main
              .coop-wallets-page__movement-title {{ movementTitle(row, selectedWallet.id) }}
              .coop-wallets-page__movement-meta {{ formatDate(row.createdAt) }} · № {{ row.globalSequence }}
            .coop-wallets-page__movement-amount(:class='amountClass(row, selectedWallet.id)')
              | {{ signedAmount(row, selectedWallet.id) }}
        EmptyState(
          v-else
          :title='$t("reports.coopWalletsPage.movementsEmptyLabel")'
          :body='$t("reports.coopWalletsPage.movementsEmptyBody")'
        )

  WalletTransferDialog(
    v-model='transferDialog.open'
    :wallets='wallets'
    :fixed-from-wallet='transferDialog.fromWallet'
    @success='onTransferSuccess'
  )

  OperationDetailsDrawer(
    :coopname='info.coopname'
    :operation='openedOperation'
    @close='openedOperation = null'
  )
</template>

<script setup lang="ts">
import { computed, markRaw, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useLiveReload } from 'src/shared/lib/realtime'
import { LEDGER_LIVE_TABLES } from 'app/extensions/reports/shared/lib/live'
import { useDeskRegistries } from 'app/extensions/reports/shared/lib/registries'
import { uiLocale } from 'src/shared/i18n'
import { storeToRefs } from 'pinia'
import { useHeaderActions } from 'src/shared/hooks/useHeaderActions'
import { addAssets, formatAsset2Digits } from 'src/shared/lib/utils'
import { useFirstLoad } from 'src/shared/lib/composables'
import { useSystemStore } from 'src/entities/System/model'
import { useSessionStore } from 'src/entities/Session/model'
import type { ILedger2Wallet, ILedger2Operation } from 'src/entities/Ledger2'
import { FailAlert } from 'src/shared/api'
import { getWalletAccount, getWalletHumanName } from 'src/shared/lib/ledger2'
import { BaseButton, BaseTable, EmptyState } from '@coopenomics/ui-kit'
import type { BaseTableColumn } from '@coopenomics/ui-kit'
import { DataRow, DetailsDrawer } from 'src/shared/ui/domain'
import { AccountIdCell, OperationDetailsDrawer, type OperationRef } from '../../../shared/ui'
import WalletTransferDialog from './WalletTransferDialog.vue'
import TransferWalletsButton from './TransferWalletsButton.vue'
import { t } from '../../../i18n'

const { info } = useSystemStore()
const router = useRouter()
const registries = useDeskRegistries()
const session = useSessionStore()
const { isChairman } = storeToRefs(session)

const transferEnabled = false
const { registerAction, unregisterAction } = useHeaderActions()
const HEADER_ACTION_ID = 'reports-wallets-coop-transfer'

const loading = ref(true)
const firstLoad = useFirstLoad(loading)
const wallets = ref<ILedger2Wallet[]>([])

const selectedWalletId = ref<string | null>(null)
const selectedWallet = computed(() =>
  wallets.value.find((w) => w.id === selectedWalletId.value) ?? null,
)
const selectedAccountCode = computed(() => {
  if (!selectedWallet.value) return null
  const acc = getWalletAccount(selectedWallet.value.id)
  return acc ? Math.round(acc / 1000) : null
})

const movements = ref<ILedger2Operation[]>([])
const movementsLoading = ref(false)

const openedOperation = ref<OperationRef | null>(null)

function openOperation(row: ILedger2Operation): void {
  openedOperation.value = {
    globalSequence: String(row.parentApplyGlobalSequence ?? row.globalSequence),
    processHash: row.processHash,
    operationCode: row.operationCode,
    memo: row.memo,
    quantity: row.quantity,
    createdAt: row.createdAt,
  }
}

const transferDialog = reactive<{ open: boolean; fromWallet: string | null }>({
  open: false,
  fromWallet: null,
})

function openTransferEmpty(): void {
  transferDialog.fromWallet = null
  transferDialog.open = true
}

const columns: BaseTableColumn<ILedger2Wallet>[] = [
  { key: 'name', label: t('reports.coopWalletsPage.column.name'), field: 'name', sortable: true },
  {
    key: 'account',
    label: t('reports.coopWalletsPage.column.account'),
    align: 'center',
    width: '90px',
    nowrap: true,
    field: (row) => getWalletAccount(row.id),
    sortable: true,
  },
  {
    key: 'available',
    label: t('reports.coopWalletsPage.availableLabel'),
    align: 'right',
    numeric: true,
    nowrap: true,
    width: '170px',
    field: (row) => parseFloat(row.available || '0') || 0,
    sortable: true,
  },
]

const totalAvailable = computed(() =>
  wallets.value.reduce((acc, w) => addAssets(acc, w.available || '0'), '0'),
)

function isZeroAmount(qty: string | null | undefined): boolean {
  if (!qty) return true
  return Math.abs(parseFloat(qty) || 0) < 0.005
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

function directionFor(op: ILedger2Operation, walletName: string): 'in' | 'out' | 'move' {
  const from = op.walletFrom ?? null
  const to = op.walletTo ?? null
  if (from === walletName && to && to !== walletName) return 'out'
  if (to === walletName && from && from !== walletName) return 'in'
  if (to === walletName && !from) return 'in'
  if (from === walletName && !to) return 'out'
  return 'move'
}

/** Читаемое описание корреспонденции: откуда/куда на русском языке. */
function movementTitle(op: ILedger2Operation, walletName: string): string {
  const dir = directionFor(op, walletName)
  const other = dir === 'in' ? op.walletFrom : op.walletTo
  if (other) {
    const label = getWalletHumanName(other) ?? other
    return dir === 'in'
      ? t('reports.coopWalletsPage.fromWallet', { label })
      : t('reports.coopWalletsPage.toWallet', { label })
  }
  return dir === 'in'
    ? t('reports.coopWalletsPage.externalInflow')
    : t('reports.coopWalletsPage.externalOutflow')
}

function signedAmount(op: ILedger2Operation, walletName: string): string {
  if (!op.quantity) return '—'
  const formatted = formatAsset2Digits(op.quantity)
  const dir = directionFor(op, walletName)
  if (dir === 'in') return `+${formatted}`
  if (dir === 'out') return `−${formatted}`
  return formatted
}

function amountClass(op: ILedger2Operation, walletName: string): string {
  const dir = directionFor(op, walletName)
  if (dir === 'in') return 'coop-wallets-page__in'
  return 'coop-wallets-page__out'
}

async function openWallet(row: ILedger2Wallet): Promise<void> {
  selectedWalletId.value = row.id
  movements.value = []
  movementsLoading.value = true
  try {
    const resp = await registries.loadHistory({
      coopname: info.coopname,
      walletName: row.id,
      actionNames: ['walletop'],
      limit: 25,
      sortOrder: 'DESC',
    })
    if (selectedWalletId.value === row.id) {
      movements.value = resp?.items ?? []
    }
  } catch (e) {
    FailAlert(e)
  } finally {
    if (selectedWalletId.value === row.id) {
      movementsLoading.value = false
    }
  }
}

function goToWalletOperations(walletId: string): void {
  selectedWalletId.value = null
  void router.push({ name: 'reports-operations', query: { wallet_name: walletId } })
}

async function reloadWallets(): Promise<void> {
  try {
    wallets.value = await registries.loadWallets(info.coopname)
  } catch (e) {
    FailAlert(e)
  }
}

async function onTransferSuccess(): Promise<void> {
  await reloadWallets()
  if (selectedWallet.value) {
    await openWallet(selectedWallet.value)
  }
}

onMounted(async () => {
  try {
    loading.value = true
    wallets.value = await registries.loadWallets(info.coopname)
  } catch (e) {
    FailAlert(e)
  } finally {
    loading.value = false
  }

  if (isChairman.value && transferEnabled) {
    registerAction({
      id: HEADER_ACTION_ID,
      component: markRaw(TransferWalletsButton),
      props: { onClick: openTransferEmpty },
      order: 10,
    })
  }
})

onBeforeUnmount(() => {
  unregisterAction(HEADER_ACTION_ID)
})

useLiveReload(LEDGER_LIVE_TABLES, reloadWallets)
</script>

<style scoped lang="scss">
.coop-wallets-page {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.coop-wallets-page__name {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.coop-wallets-page__code {
  margin-top: 2px;
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-3);
}

.coop-wallets-page__amount {
  font-weight: 600;
  color: var(--p-ink);
}

.coop-wallets-page__amount--zero {
  font-weight: 400;
  color: var(--p-ink-3);
}

.coop-wallets-page__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: var(--p-1) var(--p-2);
}

.coop-wallets-page__footer-label {
  font-weight: 600;
  color: var(--p-ink-2);
}

.coop-wallets-page__footer-sum {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.coop-wallets-page__header-btn {
  white-space: nowrap;
  flex-shrink: 0;
}

.coop-wallets-page__hero-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-5);
  flex-wrap: wrap;
}

.coop-wallets-page__hero-info {
  flex: 1 1 240px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}

.coop-wallets-page__hero-money {
  text-align: right;
  flex: none;
}

.coop-wallets-page__hero-caption {
  margin-top: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.coop-wallets-page__hero-sum {
  font-size: var(--p-fs-h1);
  line-height: var(--p-lh-h1);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.coop-wallets-page__section {
  margin-top: var(--p-5);
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
}

.coop-wallets-page__section-title {
  margin: 0 0 var(--p-3);
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}

.coop-wallets-page__movements {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  overflow: hidden;
}

.coop-wallets-page__skel {
  margin: var(--p-2) var(--p-3);
}

.coop-wallets-page__movement-row {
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

.coop-wallets-page__movement-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.coop-wallets-page__movement-title {
  font-weight: 500;
  color: var(--p-ink);
  line-height: 1.35;
}

.coop-wallets-page__movement-meta {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}

.coop-wallets-page__movement-amount {
  white-space: nowrap;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.coop-wallets-page__in {
  color: var(--p-pos);
}

.coop-wallets-page__out {
  color: var(--p-ink);
}
</style>
