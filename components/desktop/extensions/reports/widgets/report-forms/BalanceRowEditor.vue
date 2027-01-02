<template lang="pug">
.balance-row
  .br-label {{ label }}
  .br-code.t-mono-sm {{ code }}
  .br-input
    BaseInput(
      type='number'
      :model-value='row?.otch ?? 0'
      @update:model-value='v => emitField("otch", v)'
      :error='msgFor("otch") || undefined'
    )
  .br-input
    BaseInput(
      type='number'
      :model-value='row?.prev ?? 0'
      @update:model-value='v => emitField("prev", v)'
      :error='msgFor("prev") || undefined'
    )
  .br-input
    BaseInput(
      type='number'
      :model-value='row?.prePrev ?? 0'
      @update:model-value='v => emitField("prePrev", v)'
      :error='msgFor("prePrev") || undefined'
    )
</template>

<script setup lang="ts">
import { BaseInput } from '@coopenomics/ui-kit'

interface BalanceRow {
  otch: number
  prev: number
  prePrev: number
}

const props = defineProps<{
  label: string
  code: string
  row: BalanceRow | null
  /** JSONPath строки без учёта суффикса (например "balance.assetsTotal") — для сопоставления с fieldErrors. */
  basePath?: string
  /** Серверные ошибки валидации всей формы: ключ = JSONPath поля. */
  fieldErrors?: Record<string, string[]>
}>()

const emit = defineEmits<{
  (e: 'update', value: BalanceRow): void
}>()

const MAX_ABS = 999_999_999_999

function clamp(v: unknown): number {
  const n = Number(v ?? 0)
  if (!Number.isFinite(n)) return 0
  return Math.max(-MAX_ABS, Math.min(MAX_ABS, Math.round(n)))
}

function emitField(key: keyof BalanceRow, raw: unknown): void {
  const base: BalanceRow = props.row ?? { otch: 0, prev: 0, prePrev: 0 }
  const next: BalanceRow = { ...base, [key]: clamp(raw) }
  emit('update', next)
}

function pathFor(key: keyof BalanceRow): string {
  return props.basePath ? `${props.basePath}.${key}` : key
}

function msgFor(key: keyof BalanceRow): string {
  return props.fieldErrors?.[pathFor(key)]?.[0] ?? ''
}
</script>

<style scoped lang="scss">
.balance-row {
  display: grid;
  grid-template-columns: 1fr 60px repeat(3, 140px);
  gap: var(--p-2);
  padding: var(--p-2);
  border-bottom: 1px solid var(--p-line);
  align-items: center;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink);

  &:last-child {
    border-bottom: none;
  }
}

.br-label {
  padding-right: var(--p-2);
}

.br-code {
  color: var(--p-ink-3);
  text-align: center;
}

.br-input :deep(input) {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.balance-row.total {
  background: var(--p-surface-2);
  font-weight: 600;
}
</style>
