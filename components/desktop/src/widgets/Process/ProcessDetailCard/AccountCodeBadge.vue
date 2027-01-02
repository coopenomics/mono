<template lang="pug">
span.t-faint(v-if='accountCode === null || accountCode === undefined') —
span.account-code-badge(v-else)
  | {{ formattedCode }}
  q-tooltip(v-if='tooltipText' anchor='top middle' self='bottom middle') {{ tooltipText }}
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { getAccountName } from 'src/shared/lib/ledger2'
import { t } from 'src/shared/i18n'

const props = defineProps<{
  /** Код счёта (04, 08, 51, 80, 86), не stored id×1000. */
  accountCode: number | null | undefined
}>()

const formattedCode = computed(() => {
  if (props.accountCode === null || props.accountCode === undefined) return ''
  return String(props.accountCode).padStart(2, '0')
})

const tooltipText = computed(() => {
  if (props.accountCode === null || props.accountCode === undefined) return ''
  const name = getAccountName(props.accountCode)
  return name ? t('process.accountCodeBadge.namedTooltip', { name }) : t('process.accountCodeBadge.tooltip')
})
</script>

<style scoped lang="scss">
.account-code-badge {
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
}
</style>
