<template lang="pug">
.direction-cell(:class='`direction-cell--${direction}`')
  q-icon.direction-cell__icon(:name='iconName' size='16px')
  span.direction-cell__label {{ label }}
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../../../i18n'

const props = defineProps<{
  direction: 'in' | 'out' | 'move'
}>()

const iconName = computed(() => {
  if (props.direction === 'in') return 'south_west'
  if (props.direction === 'out') return 'north_east'
  return 'swap_horiz'
})

const label = computed(() => {
  if (props.direction === 'in') return t('reports.directionCell.direction.incoming')
  if (props.direction === 'out') return t('reports.directionCell.direction.outgoing')
  return t('reports.directionCell.direction.transfer')
})
</script>

<style scoped lang="scss">
.direction-cell {
  display: inline-flex;
  align-items: center;
  gap: var(--p-1);
  white-space: nowrap;
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.direction-cell--in .direction-cell__icon {
  color: var(--p-pos);
}

.direction-cell--out .direction-cell__icon {
  color: var(--p-neg);
}

.direction-cell--move .direction-cell__icon {
  color: var(--p-ink-3);
}
</style>
