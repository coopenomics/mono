<template lang="pug">
//- Двухколоночная сетка фактов: у каждого поля достаточно ширины, чтобы
//- наименование источника и ФИО читались в одну строку без лишних переносов.
dl.process-facts
  .process-facts__item(
    v-for='fact in items'
    :key='fact.label'
    :class='{ "process-facts__item--wide": fact.wide }'
  )
    dt.process-facts__label {{ fact.label }}
    dd.process-facts__value(:class='{ "process-facts__value--mono": fact.mono }') {{ fact.value }}
</template>

<script setup lang="ts">
import { computed } from 'vue'

export interface ProcessFact {
  label: string
  value: string
  /** Код, номер, хэш — моноширинным шрифтом. */
  mono?: boolean
  /** Всю строку сетки; по умолчанию — по длине значения. */
  wide?: boolean
}

const props = defineProps<{ facts: ProcessFact[] }>()

/** Длинные значения (назначение, причина) занимают обе колонки. */
const WIDE_VALUE_LIMIT = 64

const items = computed(() =>
  props.facts
    .filter((fact) => fact.value)
    .map((fact) => ({ ...fact, wide: fact.wide ?? fact.value.length > WIDE_VALUE_LIMIT })),
)
</script>

<style scoped lang="scss">
.process-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--p-3) var(--p-6);
  margin: 0;

  @media (max-width: 640px) {
    grid-template-columns: 1fr;
  }
}

.process-facts__item {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.process-facts__item--wide {
  grid-column: 1 / -1;
}

.process-facts__label {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.process-facts__value {
  margin: 0;
  font-size: var(--p-fs-body);
  font-weight: 500;
  color: var(--p-ink);
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}

.process-facts__value--mono {
  font-family: var(--p-mono);
  font-size: var(--p-fs-mono-sm, 12px);
}
</style>
