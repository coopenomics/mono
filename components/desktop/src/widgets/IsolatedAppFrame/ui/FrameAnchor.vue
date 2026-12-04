<template lang="pug">
//- Место окна приложения на странице стола (487-46): само окно стоит в
//- наборе окон макета поверх этой метки и между переходами не пересоздаётся.
//- Метка — страница Quasar (QPage), как корень окна до набора окон: макет
//- задаёт ей высоту под шапкой, и окно занимает экран до низа.
q-page.frame-anchor(ref='pageRef')
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { QPage } from 'quasar';
import { hidePooledFrame, showPooledFrame } from '../model/frame-pool';
import type { FrameView } from '../model/frame-view';

const props = defineProps<{ view: FrameView }>();
const pageRef = ref<QPage | null>(null);
const anchorEl = computed<HTMLElement | null>(() => (pageRef.value?.$el as HTMLElement | undefined) ?? null);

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
/*
 * Высоту задаёт макет (QPage: экран минус шапка). Прежняя высота «экран
 * минус 120 px» была ниже места под шапкой: окно кончалось над низом экрана,
 * под ним стояла серая полоса и обрезала содержимое (04.12.2026).
 */
.frame-anchor {
  width: 100%;
}
</style>
