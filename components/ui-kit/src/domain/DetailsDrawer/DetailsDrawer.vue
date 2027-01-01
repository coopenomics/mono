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
  .details-drawer(:style='drawerStyle', :class='{ "details-drawer--resizing": isResizing, "details-drawer--mobile": isMobile }', role='dialog', :aria-label='title')
    .details-drawer__resize-handle(
      v-if='resizable && !isMobile',
      role='separator',
      aria-orientation='vertical',
      @pointerdown='startResize'
    )
    header.details-drawer__header(v-if='title || closable || hasActionsSlot || hasHeaderLeftSlot')
      .details-drawer__header-left(v-if='hasHeaderLeftSlot')
        slot(name='header-left')
      h3.details-drawer__title(v-else-if='title') {{ title }}
      span.details-drawer__spacer(v-else)
      .details-drawer__actions(v-if='hasActionsSlot')
        slot(name='actions')
      button.details-drawer__close(
        v-if='closable',
        type='button',
        :aria-label='lt("common.action.close")',
        @click='close'
      )
        q-icon(name='close', size='18px')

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
  resizable: true,
  minWidth: 360,
  maxWidth: 1100,
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const slots = useSlots();
const $q = useQuasar();

const isMobile = computed(() => $q.screen.xs);
const hasHeaderLeftSlot = computed(() => !!slots['header-left']);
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
  height: calc(100vh - 16px);
  margin: 8px 8px 8px 0;
  border-radius: var(--p-r-md, 12px);
  border: 1px solid var(--p-line-1);
  overflow: hidden;
  background: var(--p-surface);
  color: var(--p-ink);
  box-shadow: var(--p-shadow-modal);
}
:global([data-theme="dark"]) .details-drawer {
  border-color: var(--p-line-2);
}

.details-drawer--mobile {
  height: 100vh;
  margin: 0;
  border-radius: 0;
  border: 0;
  box-shadow: none;
}

.details-drawer--resizing {
  user-select: none;
}

.details-drawer__resize-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 8px;
  cursor: col-resize;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
}

.details-drawer__resize-handle::after {
  content: '';
  width: 2px;
  height: 100%;
  background: var(--p-line-2);
  opacity: 0;
  transition: opacity var(--p-dur-fast, 120ms) var(--p-ease-standard),
    background var(--p-dur-fast, 120ms) var(--p-ease-standard);
}

.details-drawer__resize-handle:hover::after,
.details-drawer--resizing .details-drawer__resize-handle::after {
  opacity: 1;
  background: var(--p-primary);
}

.details-drawer__header-left {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
}

.details-drawer__header {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  padding: var(--p-4, 16px) var(--p-5, 20px);
  border-bottom: 1px solid var(--p-line);
  flex: 0 0 auto;
}

.details-drawer__title {
  flex: 1 1 auto;
  margin: 0;
  font-size: var(--p-fs-h3);
  line-height: var(--p-lh-h3, 1.4);
  letter-spacing: var(--p-ls-h3);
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
  flex-shrink: 0;
  width: 30px;
  height: 30px;
  margin: -3px -4px -3px 0;
  padding: 0;
  border: 0;
  border-radius: var(--p-r-sm, 8px);
  background: transparent;
  color: var(--p-ink-2);
  cursor: pointer;
  transition: background var(--p-dur-fast, 120ms) var(--p-ease-standard),
    color var(--p-dur-fast, 120ms) var(--p-ease-standard);
}
.details-drawer__close:hover {
  background: var(--p-surface-2);
  color: var(--p-ink);
}
.details-drawer__close:focus-visible {
  outline: none;
  box-shadow: var(--p-focus-ring);
}

.details-drawer__body {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: var(--p-5, 20px);
}
.details-drawer__body--flush {
  display: flex;
  flex-direction: column;
  padding: 0;
}

.details-drawer__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--p-2, 8px);
  flex: 0 0 auto;
  padding: var(--p-3, 12px) var(--p-5, 20px);
  border-top: 1px solid var(--p-line);
  background: var(--p-surface-2);
}
.details-drawer__footer > :only-child:not(button):not(.q-btn) {
  width: 100%;
}
</style>
