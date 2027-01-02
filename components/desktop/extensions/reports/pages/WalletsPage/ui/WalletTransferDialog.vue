<template lang="pug">
BaseDialog(
  :model-value='modelValue'
  @update:model-value='emit("update:modelValue", $event)'
  size='lg'
  :title='$t("reports.walletTransferDialog.title")'
  :close-on-backdrop='!loading'
  :close-on-escape='!loading'
)
  p.transfer-dialog__lead
    | {{ $t('reports.walletTransferDialog.descriptionLine1') }}
    | {{ $t('reports.walletTransferDialog.descriptionLine2') }}

  BaseForm.transfer-dialog__form(@submit='submit' :loading='loading')
    BaseSelect(
      :model-value='form.fromWallet'
      :options='fromOptions'
      :label='$t("reports.walletTransferDialog.fromWalletLabel")'
      :disabled='!!props.fixedFromWallet'
      :error='showErrors ? fromError : undefined'
      @update:model-value='onFromChange'
    )

    BaseSelect(
      :model-value='form.toWallet'
      :options='toOptions'
      :label='$t("reports.walletTransferDialog.toWalletLabel")'
      :disabled='!form.fromWallet || !toOptions.length'
      :hint='toOptions.length ? toHint : noWalletsHint'
      :error='showErrors ? toError : undefined'
      @update:model-value='(v) => (form.toWallet = v ? String(v) : null)'
    )

    DataRow(
      v-if='form.fromWallet'
      align='spread'
      :label='$t("reports.walletTransferDialog.accountLabel")'
      :value='accountIdLabel'
      mono
    )

    BaseInput(
      v-model='form.amountStr'
      :label='$t("reports.walletTransferDialog.amountLabel")'
      type='number'
      step='0.0001'
      min='0.0001'
      :error='showErrors ? amountError : undefined'
      :hint='$t("reports.walletTransferDialog.amountHint")'
    )

    BaseInput(
      v-model='form.memo'
      :label='$t("reports.walletTransferDialog.reasonLabel")'
      type='textarea'
      :rows='3'
      :maxlength='255'
      :error='showErrors ? memoError : undefined'
    )

  template(#footer)
    BaseButton(variant='ghost' :disabled='loading' @click='close') {{ $t('common.action.cancel') }}
    BaseButton(variant='primary' :loading='loading' @click='submit')
      template(#icon-left)
        q-icon(name='swap_horiz' size='16px')
      | {{ $t('reports.walletTransferDialog.submitLabel') }}
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Ledger2 } from 'cooptypes'
import { FailAlert, SuccessAlert } from 'src/shared/api'
import { useSystemStore } from 'src/entities/System/model'
import { useLedger2Store, type ILedger2Wallet } from 'src/entities/Ledger2'
import { BaseButton, BaseDialog, BaseForm, BaseInput, BaseSelect, type BaseSelectOption } from '@coopenomics/ui-kit'
import { DataRow } from 'src/shared/ui/domain'
import { t } from '../../../i18n'

interface Props {
  modelValue: boolean
  /** Если задано — диалог открыт из строки кошелька: from_wallet заблокирован. */
  fixedFromWallet?: string | null
  /** Список кошельков для выбора (общекооперативные ledger2 wallets). */
  wallets: ILedger2Wallet[]
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'success', payload: { processHash: string }): void
}>()

const { info } = useSystemStore()
const ledger2Store = useLedger2Store()

const loading = ref(false)
const showErrors = ref(false)

const form = reactive({
  fromWallet: null as string | null,
  toWallet: null as string | null,
  amountStr: '',
  memo: '',
})

/**
 * Привязка wallet→account по cooptypes (LEDGER2_OPERATION_REGISTRY).
 */
function resolveAccountId(walletName: string): number | null {
  for (const op of Ledger2.LEDGER2_OPERATION_REGISTRY) {
    if (op.kind === 'adjustment') continue
    if (op.debit === null && op.credit === null) continue
    if (op.wallet_from === walletName && op.credit !== null) return op.credit
    // enum-literal: WalletOp — объединение строк из реестра операций контракта (cooptypes)
    if (op.wallet_to === walletName && op.wallet_op === 'ISSUE' && op.credit !== null) return op.credit
    if (op.wallet_to === walletName && op.debit !== null) return op.debit
    if (op.wallet_from === walletName && op.debit !== null) return op.debit
  }
  for (const op of Ledger2.LEDGER2_OPERATION_REGISTRY) {
    if (op.kind === 'adjustment') continue
    if (op.debit !== null || op.credit !== null) continue
    if (op.wallet_from === walletName && op.wallet_to !== null) return resolveAccountId(op.wallet_to)
    if (op.wallet_to === walletName && op.wallet_from !== null) return resolveAccountId(op.wallet_from)
  }
  return null
}

const fromOptions = computed<BaseSelectOption[]>(() =>
  props.wallets.map((w) => ({
    value: w.id,
    label: `${w.name} · ${w.available}`,
  })),
)

const sourceAccountId = computed(() => (form.fromWallet ? resolveAccountId(form.fromWallet) : null))

const accountIdLabel = computed(() => {
  if (!sourceAccountId.value) return '—'
  const code = Math.floor(sourceAccountId.value / 1000)
  return `${sourceAccountId.value} (${code})`
})

const toOptions = computed<BaseSelectOption[]>(() => {
  if (!sourceAccountId.value) return []
  return props.wallets
    .filter((w) => w.id !== form.fromWallet && resolveAccountId(w.id) === sourceAccountId.value)
    .map((w) => ({
      value: w.id,
      label: `${w.name} · ${w.available}`,
    }))
})

const toHint = computed(() => {
  if (!form.fromWallet) return ''
  const n = toOptions.value.length
  return t('reports.walletTransferDialog.availableWalletsHint', { count: n, word: t('reports.walletTransferDialog.walletWord', n) })
})

const noWalletsHint = computed(() => {
  if (!form.fromWallet) return ''
  return `${t('reports.walletTransferDialog.noOtherWalletsText', { account: accountIdLabel.value })} ${t('reports.walletTransferDialog.crossAccountHint')}`
})

const fromError = computed(() =>
  form.fromWallet ? undefined : t('reports.walletTransferDialog.fromWalletRequiredError'),
)

const toError = computed(() => {
  if (!form.toWallet) return t('reports.walletTransferDialog.toWalletRequiredError')
  if (form.toWallet === form.fromWallet) return t('reports.walletTransferDialog.sameWalletError')
  return undefined
})

const amountError = computed(() => {
  const n = Number(form.amountStr)
  if (!Number.isFinite(n) || n <= 0) return t('reports.walletTransferDialog.amountPositiveError')
  if (form.fromWallet) {
    const wallet = props.wallets.find((w) => w.id === form.fromWallet)
    const avail = wallet ? Number.parseFloat(String(wallet.available).split(' ')[0] ?? '0') : 0
    if (n > avail) return t('reports.walletTransferDialog.insufficientFundsError', { available: avail })
  }
  return undefined
})

const memoError = computed(() =>
  form.memo.trim().length > 0 ? undefined : t('reports.walletTransferDialog.reasonRequiredError'),
)

function onFromChange(value: string | number | null) {
  form.fromWallet = value ? String(value) : null
  form.toWallet = null
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      form.fromWallet = props.fixedFromWallet ?? null
      form.toWallet = null
      form.amountStr = ''
      form.memo = ''
      showErrors.value = false
    }
  },
)

async function submit() {
  if (loading.value) return
  showErrors.value = true
  if (fromError.value || toError.value || amountError.value || memoError.value) return
  if (!form.fromWallet || !form.toWallet) return
  if (!sourceAccountId.value) {
    FailAlert(new Error(t('reports.error.walletAccountResolveFailed')))
    return
  }
  loading.value = true
  try {
    const result = await ledger2Store.walmoveWallets({
      coopname: info.coopname,
      username: info.coopname,
      fromWallet: form.fromWallet,
      toWallet: form.toWallet,
      quantity: `${Number(form.amountStr).toFixed(4)} RUB`,
      memo: form.memo.trim(),
    })
    SuccessAlert(t('reports.walletTransferDialog.transferSuccess'))
    emit('success', { processHash: result.processHash })
    emit('update:modelValue', false)
  } catch (e) {
    FailAlert(e)
  } finally {
    loading.value = false
  }
}

function close() {
  if (loading.value) return
  emit('update:modelValue', false)
}
</script>

<style scoped lang="scss">
.transfer-dialog__lead {
  margin: 0 0 var(--p-4);
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body);
}

.transfer-dialog__form {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}
</style>
