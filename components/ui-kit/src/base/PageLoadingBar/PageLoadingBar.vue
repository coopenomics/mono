<template>
  <!-- Полоса загрузки страницы: вдоль верхнего края, цвет основного акцента. -->
  <div v-if="pageLoadingVisible" class="page-loading-bar" role="progressbar" aria-busy="true">
    <div class="page-loading-bar__runner" />
  </div>
</template>

<script setup lang="ts">
import { pageLoadingVisible } from '../../lib/pageLoading';
</script>

<style scoped>
.page-loading-bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  overflow: hidden;
  z-index: 9000;
  pointer-events: none;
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
