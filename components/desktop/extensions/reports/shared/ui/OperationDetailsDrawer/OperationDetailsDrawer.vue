<template lang="pug">
//- Операция целиком в правой панели — одна на все реестры стола бухгалтера.
//- Иерархия:
//- 1. Hero-карточка операции (BaseCard variant="flat", как в реестре процессов):
//-    дата, назначение (если добавляет смысл к заголовку), крупно сумма операции
//-    и компактная строка-ссылка на родительский процесс.
//- 2. Движения по кошелькам (на русском, код в тултипе).
//- 3. Проводка (счета с русскими названиями).
//- 4. Тихие технические реквизиты внизу (копируемые ID и коды).
DetailsDrawer(
  :model-value='!!operation'
  :title='title'
  :width='780'
  @update:model-value='(open) => { if (!open) emit("close") }'
)
  template(#actions v-if='operation && showProcessLink && operation.processHash')
    BaseButton(variant='secondary' size='sm' @click='openProcess')
      template(#icon-left)
        q-icon(name='account_tree' size='16px')
      | {{ $t('reports.operationsPage.openProcessLabel') }}

  template(v-if='operation')
    //- Главная карточка операции: сразу задаёт фокус экрана.
    BaseCard.op-details__hero(variant='flat')
      .op-details__hero-row
        .op-details__hero-info
          .op-details__hero-meta
            span(v-if='operation.createdAt') {{ formatDate(operation.createdAt) }}
            span(v-if='operation.createdAt') ·
            span.t-mono № {{ operation.globalSequence }}
          .op-details__hero-memo(v-if='distinctMemo') {{ distinctMemo }}
        .op-details__hero-money(v-if='operation.quantity')
          .op-details__eyebrow {{ $t('reports.operationDetails.amountLabel') }}
          .op-details__amount-value {{ formatAmount(operation.quantity) }}

      button.op-details__process-link(
        v-if='operation.processHash && processType && showProcessLink'
        type='button'
        @click='openProcess'
      )
        q-icon.op-details__process-icon(name='account_tree' size='16px')
        span.op-details__process-text
          | {{ $t('reports.operationDetails.processTitle', { name: processTypeLabel(processType) }) }}
        span.op-details__process-hash {{ shortHash(operation.processHash) }}
        q-icon.op-details__process-arrow(name='chevron_right' size='18px')

    template(v-if='loading')
      section.op-details__section
        h4.op-details__title {{ $t('reports.operationsPage.walletMovementsTitle') }}
        BaseTable(:columns='walletColumns' :rows='[]' row-key='globalSequence' loading :skeleton-rows='2')
    template(v-else)
      section.op-details__section
        h4.op-details__title {{ $t('reports.operationsPage.walletMovementsTitle') }}
        BaseTable(
          v-if='walletRows.length'
          :columns='walletColumns'
          :rows='walletRows'
          row-key='globalSequence'
        )
          template(#cell-direction='{ row }')
            DirectionCell(:direction='row.direction')
          template(#cell-walletFrom='{ row }')
            WalletIdCell(:wallet-name='row.walletFrom')
          template(#cell-walletTo='{ row }')
            WalletIdCell(:wallet-name='row.walletTo')
          template(#cell-quantity='{ row }')
            span.op-details__num {{ formatAmount(row.quantity) }}
        .op-details__empty(v-else) {{ $t('reports.operationsPage.walletMovementsEmptyLabel') }}

      section.op-details__section
        h4.op-details__title {{ $t('reports.operationDetails.postingTitle') }}
        BaseTable(
          v-if='accountRows.length'
          :columns='accountColumns'
          :rows='accountRows'
          row-key='key'
        )
          template(#cell-debit='{ row }')
            AccountIdCell(:account-code='row.debitCode' show-name)
          template(#cell-credit='{ row }')
            AccountIdCell(:account-code='row.creditCode' show-name)
          template(#cell-quantity='{ row }')
            span.op-details__num {{ formatAmount(row.quantity) }}
        .op-details__empty(v-else) {{ $t('reports.operationDetails.noPosting') }}

    //- Технические реквизиты внизу: не мешают чтению, доступны для сверки и копирования.
    section.op-details__section.op-details__tech
      h4.op-details__title.op-details__title--muted {{ $t('reports.operationDetails.technicalTitle') }}
      DataRow(
        align='spread'
        :label='$t("reports.operationDetails.number")'
        :value='operation.globalSequence'
        mono
        copyable
      )
      DataRow(
        v-if='operation.operationCode || operation.action'
        align='spread'
        :label='$t("reports.operationDetails.code")'
        :value='operation.operationCode ?? operation.action ?? ""'
        mono
        copyable
      )
      DataRow(
        v-if='operation.processHash'
        align='spread'
        :label='$t("reports.operationDetails.processHash")'
        :value='operation.processHash'
        mono
        copyable
      )
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Ledger2 } from 'cooptypes'
import { FailAlert } from 'src/shared/api'
import { BaseButton, BaseCard, BaseTable } from '@coopenomics/ui-kit'
import type { BaseTableColumn } from '@coopenomics/ui-kit'
import { DataRow, DetailsDrawer } from 'src/shared/ui/domain'
import { formatAsset2Digits } from 'src/shared/lib/utils'
import { processTypeLabel } from 'src/shared/lib/ledger2'
import { uiLocale } from 'src/shared/i18n'
import type { ILedger2Operation } from 'src/entities/Ledger2'
import { useDeskRegistries } from 'app/extensions/reports/shared/lib/registries'
import { DirectionCell } from '../DirectionCell'
import { WalletIdCell } from '../WalletIdCell'
import { AccountIdCell } from '../AccountIdCell'
import { t } from '../../../i18n'
import type { OperationRef } from './types'

const props = withDefaults(defineProps<{
  coopname: string
  operation: OperationRef | null
  showProcessLink?: boolean
}>(), { showProcessLink: true })

const emit = defineEmits<{ close: [] }>()

const router = useRouter()
const registries = useDeskRegistries()

const loading = ref(false)
const children = ref<ILedger2Operation[]>([])

const walletColumns: BaseTableColumn[] = [
  { key: 'direction', label: '', width: '125px', nowrap: true },
  { key: 'walletFrom', label: t('reports.operationsPage.column.walletFrom') },
  { key: 'walletTo', label: t('reports.operationsPage.column.walletTo') },
  { key: 'quantity', label: t('reports.operationsPage.column.amount'), align: 'right', numeric: true, nowrap: true, width: '130px' },
]

const accountColumns: BaseTableColumn[] = [
  { key: 'debit', label: t('reports.operationsPage.column.debit') },
  { key: 'credit', label: t('reports.operationsPage.column.credit') },
  { key: 'quantity', label: t('reports.operationsPage.column.amount'), align: 'right', numeric: true, nowrap: true, width: '130px' },
]

const processType = computed(() => Ledger2.getOperationProcessType(props.operation?.operationCode) ?? '')

/** Убираем служебный хвост «, username=...» из текста назначения. */
const cleanedMemo = computed(() => {
  const raw = props.operation?.memo?.trim()
  if (!raw) return ''
  return raw.replace(/(?:,?\s*(?:от|с|для|по))?\s*username=[a-z1-5.]+$/i, '').trim()
})

/** Название операции: сначала из справочника, затем по действию/назначению, без пустого «—». */
const title = computed(() => {
  const op = props.operation
  if (!op) return ''
  if (op.operationCode) return Ledger2.getOperationHumanName(op.operationCode) ?? op.operationCode
  if (op.action === 'walmove') return Ledger2.getOperationHumanName('o.adj.walmove') ?? t('reports.operationsPage.operationType.walletTransfer')
  if (op.action === 'revert') return Ledger2.getOperationHumanName('o.adj.rev') ?? t('reports.operationsPage.operationType.rollback')
  if (cleanedMemo.value) {
    const short = cleanedMemo.value.split(':')[0]?.trim()
    if (short && short.length <= 80) return short
  }
  return t('reports.operationDetails.fallbackTitle')
})

/** Показываем назначение, только если оно добавляет смысл к заголовку панели. */
const distinctMemo = computed(() => {
  if (!cleanedMemo.value) return ''
  if (cleanedMemo.value.toLowerCase() === title.value.toLowerCase()) return ''
  return cleanedMemo.value
})

function shortHash(hash: string): string {
  return hash.slice(0, 8)
}

function formatDate(value: unknown): string {
  return new Date(value as string | Date).toLocaleString(uiLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const walletRows = computed(() =>
  children.value
    .filter((o) => o.action === 'walletop')
    .map((o) => {
      const from = o.walletFrom ?? null
      const to = o.walletTo ?? null
      const direction: 'in' | 'out' | 'move' = from && !to ? 'out' : !from && to ? 'in' : 'move'
      return { globalSequence: String(o.globalSequence), direction, walletFrom: from, walletTo: to, quantity: o.quantity ?? null }
    }),
)

const accountRows = computed(() => {
  const debit = children.value.find((o) => o.action === 'debit')
  const credit = children.value.find((o) => o.action === 'credit')
  if (!debit && !credit) return []
  return [{
    key: 'pair',
    debitCode: debit?.accountId != null ? Math.round(debit.accountId / 1000) : null,
    creditCode: credit?.accountId != null ? Math.round(credit.accountId / 1000) : null,
    quantity: debit?.quantity ?? credit?.quantity ?? null,
  }]
})

function formatAmount(qty: string | null | undefined): string {
  return qty ? formatAsset2Digits(qty) : '—'
}

async function loadChildren(op: OperationRef): Promise<void> {
  if (!op.processHash) return
  loading.value = true
  try {
    const resp = await registries.loadHistory({
      coopname: props.coopname,
      processHash: op.processHash,
      parentApplyGlobalSequence: op.globalSequence,
      actionNames: ['walletop', 'debit', 'credit'],
      limit: 10,
      sortOrder: 'ASC',
    })
    if (props.operation?.globalSequence === op.globalSequence) children.value = resp?.items ?? []
  } catch (e) {
    FailAlert(e)
  } finally {
    loading.value = false
  }
}

watch(
  () => props.operation?.globalSequence,
  () => {
    children.value = []
    const op = props.operation
    if (op) void loadChildren(op)
  },
  { immediate: true },
)

function openProcess(): void {
  const hash = props.operation?.processHash
  if (!hash) return
  emit('close')
  void router.push({ name: 'reports-processes', params: { coopname: props.coopname }, query: { process: hash } }) // i18n-ignore
}
</script>

<style scoped lang="scss">
.op-details__hero-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-5);
  flex-wrap: wrap;
}

.op-details__hero-info {
  flex: 1 1 240px;
  min-width: 0;
}

.op-details__hero-meta {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.op-details__hero-memo {
  margin-top: var(--p-2);
  font-size: var(--p-fs-body);
  color: var(--p-ink);
  line-height: 1.4;
}

.op-details__hero-money {
  text-align: right;
  flex: none;
}

.op-details__eyebrow {
  font-size: var(--p-fs-eyebrow);
  color: var(--p-ink-3);
  margin-bottom: var(--p-1);
}

.op-details__amount-value {
  font-size: var(--p-fs-h1);
  line-height: var(--p-lh-h1);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
}

.op-details__process-link {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  width: 100%;
  margin-top: var(--p-4);
  padding: var(--p-3) 0 0;
  border: 0;
  border-top: 1px solid var(--p-line);
  background: transparent;
  color: var(--p-ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: color var(--p-dur-fast, 120ms) ease;

  &:hover {
    color: var(--p-primary);

    .op-details__process-arrow {
      transform: translateX(2px);
      color: var(--p-primary);
    }
  }
}

.op-details__process-icon {
  color: var(--p-ink-3);
  flex-shrink: 0;
}

.op-details__process-text {
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  flex: 1;
  min-width: 0;
}

.op-details__process-hash {
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  color: var(--p-ink-3);
}

.op-details__process-arrow {
  color: var(--p-ink-3);
  flex-shrink: 0;
  transition: transform var(--p-dur-fast, 120ms) ease, color var(--p-dur-fast, 120ms) ease;
}

.op-details__section {
  margin-top: var(--p-5);
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
}

.op-details__title {
  margin: 0 0 var(--p-3);
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}

.op-details__title--muted {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.op-details__num {
  font-weight: 600;
  color: var(--p-ink);
}

.op-details__empty {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.op-details__tech {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}
</style>
