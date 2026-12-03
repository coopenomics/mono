<template lang="pug">
//- Перечень прав ядра: у каждого права название, что оно даёт приложению, и
//- имя из манифеста. Незнакомый порт помечен: такой вызов ядро отклоняет.
//- Действия цепи — одной строкой: общий текст и перечень действий под ним.
q-list.core-rights(separator)
  q-item.core-rights__item(v-for='right in lines', :key='right.key')
    q-item-section
      .text-weight-medium {{ right.title }}
      .t-meta.t-muted {{ right.text }}
      .core-rights__codes(v-if='right.codes.length')
        span.t-mono-sm.t-muted(v-for='code in right.codes', :key='code') {{ code }}
    q-item-section(v-if='!right.codes.length', side)
      BaseBadge(v-if='right.unknown', variant='warn') {{ $t('catalogApp.rights.unknown') }}
      span.t-mono-sm.t-muted(v-else) {{ right.code }}
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { BaseBadge } from '@coopenomics/ui-kit';
import { coreRightLines } from '../lib/coreRights';

const props = defineProps<{ ports: string[]; chainActions: string[] }>();
const lines = computed(() => coreRightLines(props.ports, props.chainActions));
</script>

<style scoped>
.core-rights__item {
  padding-left: 0;
  padding-right: 0;
}

.core-rights__codes {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-1) var(--p-3);
  margin-top: var(--p-2);
}
</style>
