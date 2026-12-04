<template lang="pug">
//- Окно камеры для приложения каталога — команда моста `scan` (04.12.2026).
//- Изолированной рамке браузер камеру не даёт: камеру открывает стол, рамка
//- получает только распознанный код.
BaseDialog(
  :model-value='modelValue',
  :title="$t('isolatedApp.scan.title')",
  size='sm',
  @update:model-value='emit("update:modelValue", $event)'
)
  p.t-sm.t-muted.q-mb-sm {{ $t('isolatedApp.scan.intro', { app }) }}
  .frame-scan__viewport
    video.frame-scan__video(v-show='state === "scanning"', ref='videoEl', muted, playsinline)
    .frame-scan__overlay(v-if='state === "requesting"')
      q-spinner(color='primary', size='40px')
      .t-sm {{ $t('isolatedApp.scan.requesting') }}
    .frame-scan__frame(v-else-if='state === "scanning"')
      .frame-scan__corners
      .frame-scan__hint(v-if='hint') {{ hint }}
    .frame-scan__overlay(v-else-if='state === "error"')
      q-icon(name='videocam_off', size='48px')
      .t-sm {{ errorText }}
  template(#footer)
    BaseButton(variant='ghost', @click='emit("update:modelValue", false)') {{ $t('common.action.cancel') }}
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { t } from 'src/shared/i18n';
import { createCodeDetector, firstCode, openRearCamera, stopCamera, type CodeDetector } from 'src/shared/lib/barcode-camera';

const props = defineProps<{
  modelValue: boolean;
  /** Название приложения, которое просит код. */
  app: string;
  /** Виды кодов, проверенные мостом. */
  formats: string[];
  /** Подсказка приложения в рамке камеры. */
  hint: string | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  scanned: [code: string];
}>();

type ScanState = 'requesting' | 'scanning' | 'error';

const state = ref<ScanState>('requesting');
const errorText = ref('');
const videoEl = ref<HTMLVideoElement | null>(null);

let stream: MediaStream | null = null;
let frame: number | null = null;
/** Номер открытия: ответ камеры прежнего открытия не включает её заново. */
let session = 0;

function teardown(): void {
  session += 1;
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  stopCamera(stream);
  stream = null;
}

function fail(text: string): void {
  teardown();
  state.value = 'error';
  errorText.value = text;
}

/** Видео камеры в окне: окно диалога отрисовывает содержимое не сразу после открытия. */
function attach(el: HTMLVideoElement | null): void {
  if (!el || !stream || el.srcObject === stream) return;
  el.srcObject = stream;
  void el.play().catch(() => undefined);
}

watch(videoEl, attach);

async function tick(detector: CodeDetector, own: number): Promise<void> {
  if (own !== session) return;
  // Кадра ещё нет (видео не отрисовано) — следующий кадр, цикл не обрывается.
  const code = videoEl.value && videoEl.value.readyState >= 2 ? await firstCode(detector, videoEl.value) : null;
  if (own !== session) return;
  if (code) {
    teardown();
    emit('scanned', code);
    return;
  }
  frame = requestAnimationFrame(() => void tick(detector, own));
}

async function start(): Promise<void> {
  teardown();
  const own = session;
  state.value = 'requesting';
  errorText.value = '';
  const detector = createCodeDetector(props.formats);
  if (!detector) {
    fail(t('isolatedApp.scan.unsupported'));
    return;
  }
  try {
    const opened = await openRearCamera();
    // Окно закрыли, пока браузер спрашивал разрешение, — камера гаснет сразу.
    if (own !== session) {
      stopCamera(opened);
      return;
    }
    stream = opened;
    state.value = 'scanning';
    attach(videoEl.value);
    frame = requestAnimationFrame(() => void tick(detector, own));
  } catch {
    if (own === session) fail(t('isolatedApp.scan.denied'));
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) void start();
    else teardown();
  },
  { immediate: true },
);

onBeforeUnmount(teardown);
</script>

<style scoped>
.frame-scan__viewport {
  position: relative;
  width: 100%;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
}

.frame-scan__video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.frame-scan__overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--p-3);
  padding: var(--p-4);
  text-align: center;
  color: var(--p-ink-2);
}

.frame-scan__frame {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* Рамка наведения поверх видео камеры — акцентом, он читается в обеих темах. */
.frame-scan__corners {
  width: 60%;
  height: 60%;
  border: 2px solid var(--p-primary);
  border-radius: var(--p-r-sm);
}

/* Подсказка на плашке поверхности: текст не теряется на кадре камеры. */
.frame-scan__hint {
  position: absolute;
  bottom: var(--p-3);
  max-width: calc(100% - var(--p-6));
  padding: var(--p-1) var(--p-3);
  border-radius: var(--p-r-sm);
  background: var(--p-surface);
  color: var(--p-ink);
  text-align: center;
  font-size: var(--p-fs-body-sm);
}
</style>
