<template lang="pug">
span.t-faint(v-if='!walletName') —
span.wallet-id-cell(v-else-if='mode === "code"')
  span.wallet-id-cell__code {{ walletName }}
  q-tooltip(v-if='humanName' anchor='top middle' self='bottom middle') {{ humanName }}
span.wallet-id-cell(v-else)
  span.wallet-id-cell__name {{ humanName || walletName }}
  q-tooltip(v-if='humanName' anchor='top middle' self='bottom middle')
    span.t-mono {{ walletName }}
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { getWalletHumanName } from 'src/shared/lib/ledger2'

const props = withDefaults(defineProps<{
  walletName: string | null | undefined
  /**
   * name (по умолчанию) — русское название кошелька, технический код в тултипе.
   * code — технический код (когда название уже выведено в соседней колонке, например в Фондах).
   */
  mode?: 'name' | 'code'
}>(), {
  mode: 'name',
})

const humanName = computed(() => (props.walletName ? getWalletHumanName(props.walletName) : null))
</script>

<style scoped lang="scss">
.wallet-id-cell {
  display: inline-flex;
  align-items: center;
  min-width: 0;
}
.wallet-id-cell__name {
  color: var(--p-ink);
  line-height: 1.35;
}
.wallet-id-cell__code {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--p-r-xs, 6px);
  background: var(--p-surface-2);
  color: var(--p-ink-2);
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
  font-weight: 500;
  line-height: 1.4;
}
</style>
