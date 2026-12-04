<template lang="pug">
//- Место окна приложения на странице стола (487-46): само окно стоит в
//- наборе окон макета поверх этой метки и между переходами не пересоздаётся.
.frame-anchor(ref='anchorEl')
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { hidePooledFrame, showPooledFrame } from '../model/frame-pool';
import type { FrameView } from '../model/frame-view';

const props = defineProps<{ view: FrameView }>();
const anchorEl = ref<HTMLElement | null>(null);

onMounted(() => {
  if (anchorEl.value) showPooledFrame(props.view, anchorEl.value);
});

// Другой стол того же приложения: окно то же, свойства новые.
watch(
  () => props.view,
  (view) => {
    if (anchorEl.value) showPooledFrame(view, anchorEl.value);
  },
);

onBeforeUnmount(() => {
  if (anchorEl.value) hidePooledFrame(props.view.packageId, anchorEl.value);
});
</script>

<style scoped>
/* Высота — как у окна приложения на странице стола до набора окон. */
.frame-anchor {
  width: 100%;
  min-height: calc(100vh - var(--p-10) - var(--p-8));
}
</style>
