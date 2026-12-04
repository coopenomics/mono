<template lang="pug">
//- Окна приложений каталога, которые стол держит между переходами (487-46).
//- Окно видимого приложения стоит поверх метки своей страницы, остальные
//- скрыты на месте: из документа окно не выходит, иначе браузер загрузит
//- его заново.
.frame-pool
  .frame-pool__item(
    v-for='frame in frames',
    :key='frame.packageId',
    :class="{ 'frame-pool__item--hidden': !boxes[frame.packageId] }",
    :style='styleOf(frame.packageId)'
  )
    IsolatedAppFrame(
      v-bind='frame.view',
      pooled,
      :hidden='!boxes[frame.packageId]'
    )
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, watch } from 'vue';
import { useSessionStore } from 'src/entities/Session';
import { anchorBox, pooledFrames, resetPooledFrames } from '../model/frame-pool';
import IsolatedAppFrame from './IsolatedAppFrame.vue';

type Box = NonNullable<ReturnType<typeof anchorBox>>;

const session = useSessionStore();
const frames = computed(() => pooledFrames());
/** Положение видимых окон по их меткам; нет записи — окно скрыто. */
const boxes = reactive<Record<string, Box | undefined>>({});
/** Последнее положение окна: скрытое окно держит размер, вёрстка и прокрутка приложения не сбиваются. */
const lastBoxes: Record<string, Box> = {};

function styleOf(packageId: string): Record<string, string> {
  const box = boxes[packageId] ?? lastBoxes[packageId];
  if (!box) return {};
  return { top: `${box.top}px`, left: `${box.left}px`, width: `${box.width}px`, height: `${box.height}px` };
}

function sameBox(a: Box | undefined, b: Box | null): boolean {
  if (!a || !b) return !a && !b;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

/**
 * Окно следует за меткой: прокрутка, боковое меню, строка участка над
 * страницей сдвигают метку без смены её размера. Замер — раз в кадр, пока
 * хоть одна метка стоит на странице; в фоновой вкладке браузер кадры не даёт.
 */
let frameRequest = 0;
function measure(): void {
  frameRequest = 0;
  let anyAnchor = false;
  for (const frame of frames.value) {
    const box = frame.anchor ? anchorBox(frame.anchor.getBoundingClientRect()) : null;
    if (frame.anchor) anyAnchor = true;
    if (box) lastBoxes[frame.packageId] = box;
    if (!sameBox(boxes[frame.packageId], box)) boxes[frame.packageId] = box ?? undefined;
  }
  if (anyAnchor) frameRequest = requestAnimationFrame(measure);
}

watch(
  () => frames.value.map((frame) => frame.anchor),
  () => {
    if (!frameRequest) measure();
  },
  { immediate: true },
);

// Окна принадлежат вошедшему пайщику: выход и смена пользователя удаляют их все.
watch(
  () => (session.isAuth ? session.username : ''),
  (username, previous) => {
    if (username === previous) return;
    resetPooledFrames();
    for (const key of Object.keys(lastBoxes)) delete lastBoxes[key];
  },
);

onBeforeUnmount(() => {
  if (frameRequest) cancelAnimationFrame(frameRequest);
  frameRequest = 0;
  // Макет снял набор (выход пайщика): окна не переживают его до следующего входа.
  resetPooledFrames();
});
</script>

<style scoped>
/* Окно стоит на уровне содержимого страницы: шапка, меню и диалоги — выше. */
.frame-pool__item {
  position: fixed;
  z-index: 1;
  display: flex;
  flex-direction: column;
}

/* Скрытое окно работает на месте и в прежнем размере, но не видно и не принимает нажатий. */
.frame-pool__item--hidden {
  visibility: hidden;
  pointer-events: none;
}
</style>
