<template lang="pug">
span.t-faint(v-if='accountCode === null || accountCode === undefined') —
span.account-id-cell(v-else)
  span.account-id-cell__code {{ formattedCode }}
  span.account-id-cell__name(v-if='showName && accountName') {{ accountName }}
  q-tooltip(v-if='!showName && accountName' anchor='top middle' self='bottom middle')
    | {{ formattedCode }} · {{ accountName }}
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { getAccountName } from 'src/shared/lib/ledger2'

const props = withDefaults(defineProps<{
  /** Код счёта (51, 80, 86), не stored id×1000. */
  accountCode: number | null | undefined
  /** Показывать русское название счёта рядом с номером (для деталей проводки). */
  showName?: boolean
}>(), {
  showName: false,
})

const formattedCode = computed(() => {
  if (props.accountCode === null || props.accountCode === undefined) return ''
  return String(props.accountCode).padStart(2, '0')
})

const accountName = computed(() => {
  if (props.accountCode === null || props.accountCode === undefined) return ''
  return getAccountName(props.accountCode) ?? ''
})
</script>

<style scoped lang="scss">
.account-id-cell {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2);
  min-width: 0;
}
.account-id-cell__code {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 30px;
  padding: 2px 8px;
  border-radius: var(--p-r-xs, 6px);
  background: var(--p-surface-2);
  color: var(--p-ink);
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  font-weight: 600;
  line-height: 1.4;
  flex-shrink: 0;
}
.account-id-cell__name {
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
  line-height: 1.35;
}
</style>
