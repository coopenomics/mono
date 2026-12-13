<template lang="pug">
//- no-route-dismiss: Quasar по умолчанию закрывает окно при любой смене
//- адреса, в том числе одного параметра. Панели живут в адресе
//- (`?item=`, `?order=`, `?offer=` — useQueryOverlay), и вторая панель поверх
//- первой меняет адрес: без флага закрывались обе (19.11.2026). Уход на другую
//- страницу панель всё равно снимает — страница размонтируется вместе с ней.
q-dialog(
  :model-value='modelValue',
  no-route-dismiss,
  position='right',
  :persistent='!clickOutsideClose',
  :maximized='isMobile',
  transition-show='slide-left',
  transition-hide='slide-right',
  @update:model-value='(v) => emit("update:modelValue", v)'
)
  .details-drawer(:style='drawerStyle', :class='{ "details-drawer--resizing": isResizing }', role='dialog', :aria-label='title')
    .details-drawer__resize-handle(
      v-if='resizable && !isMobile',
      role='separator',
      aria-orientation='vertical',
      @pointerdown='startResize'
    )
    header.details-drawer__header(v-if='title || closable || hasActionsSlot')
      h3.details-drawer__title(v-if='title') {{ title }}
      span.details-drawer__spacer(v-else)
      .details-drawer__actions(v-if='hasActionsSlot')
        slot(name='actions')
      button.details-drawer__close(
        v-if='closable',
        type='button',
        :aria-label='lt("common.action.close")',
        @click='close'
      )
        q-icon(name='close', size='20px')

    .details-drawer__body(:class='{ "details-drawer__body--flush": flush }')
      slot

    footer.details-drawer__footer(v-if='hasFooterSlot')
      slot(name='footer')
</template>

<script setup lang="ts">
import { lt } from '@coopenomics/i18n';
import { computed, onBeforeUnmount, ref, useSlots, watch } from 'vue';
import { useQuasar } from 'quasar';
import type { DetailsDrawerProps } from './DetailsDrawer.types';

const props = withDefaults(defineProps<DetailsDrawerProps>(), {
  width: 480,
  closable: true,
  clickOutsideClose: true,
  flush: false,
  resizable: false,
  minWidth: 360,
  maxWidth: 1100,
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const slots = useSlots();
const $q = useQuasar();

const isMobile = computed(() => $q.screen.xs);
const hasActionsSlot = computed(() => !!slots.actions);
const hasFooterSlot = computed(() => !!slots.footer);

function clampWidth(val: number): number {
  const maxAllowed = typeof window !== 'undefined' ? Math.min(props.maxWidth, window.innerWidth - 64) : props.maxWidth;
  return Math.max(props.minWidth, Math.min(maxAllowed, Math.round(val)));
}

function readStoredWidth(): number {
  if (props.storageKey && typeof localStorage !== 'undefined') {
    const raw = Number(localStorage.getItem(props.storageKey));
    if (Number.isFinite(raw) && raw > 0) return clampWidth(raw);
  }
  return props.width;
}

const currentWidth = ref(readStoredWidth());
const isResizing = ref(false);

watch(
  () => props.width,
  (next) => {
    if (!props.resizable) currentWidth.value = next;
  },
);

function onPointerMove(e: PointerEvent): void {
  if (!isResizing.value) return;
  currentWidth.value = clampWidth(window.innerWidth - e.clientX);
}

function stopResize(): void {
  if (!isResizing.value) return;
  isResizing.value = false;
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerup', stopResize);
  if (props.storageKey && typeof localStorage !== 'undefined') {
    localStorage.setItem(props.storageKey, String(currentWidth.value));
  }
}

function startResize(e: PointerEvent): void {
  e.preventDefault();
  isResizing.value = true;
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', stopResize);
}

onBeforeUnmount(stopResize);

const drawerStyle = computed(() => ({
  width: isMobile.value ? '100vw' : `${props.resizable ? currentWidth.value : props.width}px`,
  maxWidth: '100vw',
}));

function close(): void {
  emit('update:modelValue', false);
}
</script>

<style scoped>
.details-drawer {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: var(--p-surface);
  color: var(--p-ink);
  box-shadow: var(--p-elev-3);
}

.details-drawer--resizing {
  user-select: none;
}

.details-drawer__resize-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 6px;
  cursor: col-resize;
  z-index: 10;
  transition: background 120ms ease;
}

.details-drawer__resize-handle:hover,
.details-drawer--resizing .details-drawer__resize-handle {
  background: color-mix(in srgb, var(--p-primary) 45%, transparent);
}

.details-drawer__header {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  padding: var(--p-3, 12px) var(--p-4, 16px);
  border-bottom: 1px solid var(--p-line);
  flex: 0 0 auto;
}

.details-drawer__title {
  flex: 1 1 auto;
  margin: 0;
  font-size: var(--p-fs-h6, 16px);
  line-height: var(--p-lh-h6, 1.4);
  font-weight: 600;
  color: var(--p-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.details-drawer__spacer {
  flex: 1 1 auto;
}

.details-drawer__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2, 8px);
}

.details-drawer__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--p-r-sm, 8px);
  background: transparent;
  color: var(--p-ink-2);
  cursor: pointer;
  transition: background var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.details-drawer__close:hover {
  background: var(--p-surface-2);
  color: var(--p-ink);
}

.details-drawer__body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: var(--p-4, 16px);
}
.details-drawer__body--flush {
  display: flex;
  flex-direction: column;
  padding: 0;
}

.details-drawer__footer {
  flex: 0 0 auto;
  padding: var(--p-3, 12px) var(--p-4, 16px);
  border-top: 1px solid var(--p-line);
  background: var(--p-surface);
}
</style>
