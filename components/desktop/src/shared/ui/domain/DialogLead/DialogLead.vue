<template lang="pug">
//- Пояснение действия в окне (слово владельца 09.12.2026): значок и одна
//- фраза — что произойдёт; подробности свёрнуты под «Как это устроено» и
//- раскрываются нажатием. Подсказка отвечает человеку, а не перечисляет
//- служебные шаги: короче, чем инструкция, и видна до ввода суммы.
.dialog-lead
  //- Значок отдельной колонкой, текст и подробности — с отступом от него
  //- (обтекание значка текстом владелец посмотрел и отклонил 09.12.2026).
  .dialog-lead__row
    q-icon.dialog-lead__icon(:name='icon', size='22px')
    .dialog-lead__text {{ text }}
  template(v-if='$slots.default')
    button.dialog-lead__toggle(type='button', :aria-expanded='open', @click='open = !open')
      | {{ detailsLabel }}
      q-icon(:name='open ? "expand_less" : "expand_more"', size='18px')
    q-slide-transition
      .dialog-lead__details(v-show='open')
        slot
</template>

<script setup lang="ts">
import { ref } from 'vue';
import type { DialogLeadProps } from './DialogLead.types';

withDefaults(defineProps<DialogLeadProps>(), { icon: 'info' });

const open = ref(false);
</script>

<style scoped lang="scss">
.dialog-lead {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  padding: var(--p-4);
  border-radius: var(--p-r-md);
  background: var(--p-primary-soft);
}

.dialog-lead__row {
  display: flex;
  align-items: flex-start;
  gap: var(--p-3);
}

.dialog-lead__icon {
  flex-shrink: 0;
  color: var(--p-primary);
}

.dialog-lead__text {
  color: var(--p-ink);
  font-size: var(--p-fs-body);
  line-height: var(--p-lh-body-sm);
}

.dialog-lead__toggle {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: var(--p-1);
  margin-left: calc(22px + var(--p-3));
  padding: 0;
  border: 0;
  background: none;
  color: var(--p-primary);
  font: inherit;
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  cursor: pointer;
}

.dialog-lead__details {
  margin-left: calc(22px + var(--p-3));
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
}

.dialog-lead__details :deep(ul) {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  margin: 0;
  padding-left: var(--p-4);
}
</style>
