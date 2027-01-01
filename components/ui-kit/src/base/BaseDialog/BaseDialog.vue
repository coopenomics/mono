<template>
  <q-dialog
    :model-value="modelValue"
    :persistent="!closeOnBackdrop"
    :no-esc-dismiss="!closeOnEscape"
    :no-backdrop-dismiss="!closeOnBackdrop"
    :no-route-dismiss="!closeOnRouteChange"
    :maximized="maximized"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
  >
    <q-card
      flat
      :class="['base-dialog', maximized ? 'base-dialog--maximized' : `base-dialog--${size}`, { 'base-dialog--canvas': canvas }]"
      :style="maximized ? undefined : { maxWidth: maxWidthBySize[size ?? 'md'] }"
    >
      <q-card-section
        v-if="title || subtitle || $slots.head || !hideCloseButton"
        class="base-dialog__head"
      >
        <div class="base-dialog__head-text">
          <div class="base-dialog__title">
            <slot name="head">{{ title }}</slot>
          </div>
          <div v-if="subtitle" class="base-dialog__subtitle">
            {{ subtitle }}
          </div>
        </div>
        <button
          v-if="!hideCloseButton"
          type="button"
          class="base-dialog__close"
          :aria-label="lt('common.action.close')"
          @click="emit('update:modelValue', false)"
        >
          <q-icon name="close" size="18px" />
        </button>
      </q-card-section>

      <q-card-section class="base-dialog__body">
        <slot />
      </q-card-section>

      <q-card-actions v-if="$slots.footer" class="base-dialog__foot" align="right">
        <slot name="footer" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script setup lang="ts">
import { lt } from '@coopenomics/i18n';
import type { BaseDialogProps, BaseDialogSize } from './BaseDialog.types';

withDefaults(defineProps<BaseDialogProps>(), {
  size: 'md',
  closeOnBackdrop: true,
  closeOnEscape: true,
  closeOnRouteChange: true,
  hideCloseButton: false,
  maximized: false,
  canvas: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
}>();

const maxWidthBySize: Record<BaseDialogSize, string> = {
  sm: '360px',
  md: '440px',
  lg: '640px',
  xl: '800px',
  xxl: '1200px',
};
</script>

<style scoped>
.base-dialog {
  width: 100%;
  display: flex;
  flex-direction: column;
  /*
   * Окно Quasar стоит с полями --p-6 сверху и снизу: высота — экран минус два
   * поля. С одним полем окно было выше места на 24px, низ оказывался за краем экрана,
   * отступы сверху и снизу расходились (08.12.2026).
   */
  max-height: calc(100vh - 2 * var(--p-6, 24px));
}
/* Телефон: поля окна 12px (quasar-canon.css) — высота считается от них. */
@media (max-width: 600px) {
  .base-dialog {
    max-height: calc(100vh - 2 * var(--p-3, 12px));
  }
}
/* Maximized: контейнер растягивается на весь экран, контент скроллится. */
.base-dialog--maximized {
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
}
.base-dialog--maximized .base-dialog--canvas,
.base-dialog--canvas .base-dialog__foot {
  background: var(--p-canvas);
}
.base-dialog__foot {
  flex-shrink: 0;
}
.base-dialog__head {
  display: flex;
  flex: 0 0 auto;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-3, 12px);
  padding: var(--p-4, 16px) var(--p-5, 20px);
  border-bottom: 1px solid var(--p-line);
}
.base-dialog__head-text {
  min-width: 0;
  flex: 1 1 auto;
}
.base-dialog__title {
  font-size: var(--p-fs-h3);
  line-height: var(--p-lh-h3, 1.4);
  font-weight: 600;
  letter-spacing: var(--p-ls-h3);
  color: var(--p-ink);
}
.base-dialog__subtitle {
  margin-top: 2px;
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm, 1.5);
  color: var(--p-ink-2);
}
.base-dialog__close {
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
.base-dialog__close:hover {
  background: var(--p-surface-2);
  color: var(--p-ink);
}
.base-dialog__close:focus-visible {
  outline: none;
  box-shadow: var(--p-focus-ring);
}
.base-dialog__body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--p-3, 12px);
  min-height: 0;
  overflow-y: auto;
  padding: var(--p-5, 20px);
}
.base-dialog__body:has(> .q-field--with-bottom:last-child) {
  padding-bottom: var(--p-2, 8px);
}
.base-dialog__body > .q-field--with-bottom:not(:last-child) {
  margin-bottom: calc(-1 * var(--p-2, 8px));
}
.base-dialog__foot {
  flex: 0 0 auto;
  gap: var(--p-2, 8px);
  padding: var(--p-3, 12px) var(--p-5, 20px);
  border-top: 1px solid var(--p-line);
  background: var(--p-surface-2);
}
@media (max-width: 600px) {
  .base-dialog__head {
    padding: var(--p-3, 12px) var(--p-4, 16px);
  }
  .base-dialog__body {
    padding: var(--p-4, 16px);
  }
  .base-dialog__foot {
    padding: var(--p-3, 12px) var(--p-4, 16px);
  }
}
</style>
