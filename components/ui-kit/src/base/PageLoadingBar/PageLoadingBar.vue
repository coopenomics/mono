<template lang="pug">
//- Полоса загрузки страницы: вдоль верхнего края, цвет основного акцента.
.page-loading-bar(
  v-if='shown',
  :class="{ 'page-loading-bar--contained': contained }",
  role='progressbar',
  aria-busy='true'
)
  .page-loading-bar__runner
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { pageLoadingVisible } from '../../lib/pageLoading';

const props = defineProps<{
  /**
   * Видимость задаёт владелец полосы; без свойства — общее состояние окна
   * (`pageLoading`).
   */
  visible?: boolean;
  /**
   * Полоса вдоль верхнего края своего блока, а не окна: стол показывает
   * загрузку страницы приложения в области рамки, под своей шапкой
   * (04.12.2026). Блок-владелец задаёт `position: relative`.
   */
  contained?: boolean;
}>();

const shown = computed(() => props.visible ?? pageLoadingVisible.value);
</script>

<style scoped>
.page-loading-bar {
  position: fixed;
  /* В рамке во весь экран — по месту страницы (переменные задаёт мост рамки). */
  top: var(--coop-frame-top, 0px);
  left: var(--coop-frame-left, 0px);
  right: var(--coop-frame-right, 0px);
  height: 2px;
  overflow: hidden;
  z-index: 9000;
  pointer-events: none;
}
.page-loading-bar--contained {
  position: absolute;
  z-index: 1;
}
.page-loading-bar__runner {
  width: 40%;
  height: 100%;
  background: var(--p-primary);
  animation: page-loading-run 1.1s ease-in-out infinite;
}
@keyframes page-loading-run {
  from { transform: translateX(-100%); }
  to { transform: translateX(250%); }
}
/* Без анимации по настройке системы — неподвижная полоса во всю ширину. */
@media (prefers-reduced-motion: reduce) {
  .page-loading-bar__runner {
    width: 100%;
    animation: none;
    opacity: 0.6;
  }
}
</style>
