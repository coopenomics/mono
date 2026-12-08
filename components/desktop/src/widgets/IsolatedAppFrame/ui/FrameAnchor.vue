<template lang="pug">
//- Место окна приложения на странице стола (487-46): само окно стоит в
//- наборе окон макета поверх этой метки и между переходами не пересоздаётся.
//- Метка — страница Quasar (QPage), как корень окна до набора окон: макет
//- задаёт ей высоту под шапкой, и окно занимает экран до низа.
q-page.frame-anchor(v-if='!fill', ref='pageRef')
//- Метка под строкой роли участка: высоту даёт страница участка — остаток
//- экрана под строкой роли и вкладками (08.12.2026).
.frame-anchor.frame-anchor--fill(v-else, ref='fillRef')
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { QPage } from 'quasar';
import { hidePooledFrame, showPooledFrame } from '../model/frame-pool';
import type { FrameView } from '../model/frame-view';

/**
 * `fill` — метка заполняет остаток родителя, а не экран под шапкой. Её
 * включает страница участка: строка роли и вкладки стоят над рамкой на той же странице,
 * и метка высотой «экран минус шапка» выводила страницу стола за край экрана —
 * стол прокручивался отдельно от приложения, строка роли уезжала (08.12.2026).
 */
const props = defineProps<{ view: FrameView; fill?: boolean }>();
const pageRef = ref<QPage | null>(null);
const fillRef = ref<HTMLElement | null>(null);
const anchorEl = computed<HTMLElement | null>(
  () => fillRef.value ?? (pageRef.value?.$el as HTMLElement | undefined) ?? null,
);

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

.frame-anchor--fill {
  flex: 1 1 auto;
  min-height: 0;
}
</style>
