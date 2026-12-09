<template lang="pug">
//- Окна приложений каталога, которые стол держит между переходами (487-46).
//- Окно видимого приложения стоит поверх метки своей страницы, остальные
//- скрыты на месте: из документа окно не выходит, иначе браузер загрузит
//- его заново.
.frame-pool
  //- В окне приложения открыт диалог или панель: стол затемняет всё вокруг
  //- окна тем же цветом, окно стоит над затемнением (04.12.2026).
  transition(name='frame-pool-fade')
    .frame-pool__backdrop(v-if='backdropShown', @click='pressFrameBackdrop')
  .frame-pool__item(
    v-for='frame in frames',
    :key='frame.packageId',
    :class="{ 'frame-pool__item--hidden': !boxes[frame.packageId], 'frame-pool__item--raised': (backdropShown && frame.packageId === backdropOwner) || openedFrame === frame.packageId, 'frame-pool__item--full': isFrameFull(frame.packageId) }",
    :style='styleOf(frame.packageId)'
  )
    IsolatedAppFrame(
      v-bind='frame.view',
      pooled,
      :hidden='!boxes[frame.packageId]',
      :layout-box='boxes[frame.packageId] ?? lastBoxes[frame.packageId] ?? null'
    )
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, watch } from 'vue';
import { useSessionStore } from 'src/entities/Session';
import {
  anchorBox,
  frameBackdrop,
  frameClip,
  frameOpened,
  isFrameFull,
  pooledFrames,
  pressFrameBackdrop,
  resetPooledFrames,
} from '../model/frame-pool';
import IsolatedAppFrame from './IsolatedAppFrame.vue';

type Box = NonNullable<ReturnType<typeof anchorBox>>;

const session = useSessionStore();
const frames = computed(() => pooledFrames());
/** Положение видимых окон по их меткам; нет записи — окно скрыто. */
const boxes = reactive<Record<string, Box | undefined>>({});
/** Последнее положение окна: скрытое окно держит размер, вёрстка и прокрутка приложения не сбиваются. */
const lastBoxes: Record<string, Box> = {};
/** Затемнение — только вокруг видимого окна: скрытое окно стол не затемняет. */
const backdropOwner = computed(() => frameBackdrop());
/** Рамка во весь экран затемняет экран сама: затемнение стола при ней не показывается. */
const backdropShown = computed(
  () => Boolean(backdropOwner.value && boxes[backdropOwner.value]) && !isFrameFull(backdropOwner.value ?? ''),
);
/** Рамка во весь экран с открытым окном: без обрезки, поверх шапки и меню (09.12.2026). */
const openedFrame = computed(() => frameOpened());

function styleOf(packageId: string): Record<string, string> {
  const box = boxes[packageId] ?? lastBoxes[packageId];
  if (!box) return {};
  // Рамка во весь экран: размер постоянный, место страницы — обрезкой и
  // переменными для каркаса и полосы загрузки. Открытое окно — без обрезки.
  if (isFrameFull(packageId)) {
    const vars = {
      '--frame-top': `${box.top}px`,
      '--frame-left': `${box.left}px`,
      '--frame-width': `${box.width}px`,
      '--frame-height': `${box.height}px`,
    };
    if (openedFrame.value === packageId) return vars;
    return { ...vars, clipPath: frameClip(box) };
  }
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
    const box = frame.anchor ? anchorBox(frame.anchor.getBoundingClientRect(), window.innerHeight) : null;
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

/*
 * Затемнение вокруг окна — цвет затемнения диалогов Quasar (--p-overlay):
 * внутри окна затемняет приложение, снаружи — стол, экран темнеет одним
 * цветом. Слой выше шапки и меню стола (2000–3000), но ниже диалогов стола
 * (6000): окно подписи, которое приложение открывает из своей панели,
 * остаётся сверху.
 */
.frame-pool__backdrop {
  position: fixed;
  inset: 0;
  z-index: 5000;
  background: var(--p-overlay);
}

.frame-pool__item--raised {
  z-index: 5001;
}

/*
 * Рамка во весь экран (09.12.2026): размер рамки не меняется никогда, стол
 * обрезает её по месту страницы. Открытое окно приложения снимает обрезку —
 * окно встаёт поверх шапки и меню, рамка не перерисовывается. Фон рамки
 * прозрачен: страницу и её фон рисует приложение на месте страницы.
 */
.frame-pool__item--full {
  inset: 0;
}

.frame-pool__item--full :deep(.isolated-frame__view) {
  background: transparent;
}

/* Та же длительность, что у затемнения окна Quasar в рамке (300 мс): оба слоя темнеют и светлеют вместе. */
.frame-pool-fade-enter-active,
.frame-pool-fade-leave-active {
  transition: opacity 0.3s;
}

.frame-pool-fade-enter-from,
.frame-pool-fade-leave-to {
  opacity: 0;
}

/* Скрытое окно работает на месте и в прежнем размере, но не видно и не принимает нажатий. */
.frame-pool__item--hidden {
  visibility: hidden;
  pointer-events: none;
}
</style>
