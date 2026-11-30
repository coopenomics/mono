<template>
  <button
    type="button"
    class="icon-btn tabbar__arrow"
    :class="{ 'tabbar__arrow--faded': disabled }"
    :disabled="disabled"
    :aria-label="direction === 'left' ? lt('uiKit.tabsScrollArrow.scrollLeftAriaLabel') : lt('uiKit.tabsScrollArrow.scrollRightAriaLabel')"
    @click="emit('scroll')"
  >
    <q-icon :name="direction === 'left' ? 'chevron_left' : 'chevron_right'" size="20px" />
  </button>
</template>

<script setup lang="ts">
import { lt } from '@coopenomics/i18n';
/**
 * Стрелка прокрутки полосы вкладок. Логика доступности — в useTabsScroll,
 * разметка полосы — в PageTabs.
 */
defineProps<{
  direction: 'left' | 'right';
  /** Крутить в эту сторону уже некуда — стрелка гаснет, но места не освобождает */
  disabled: boolean;
}>();

const emit = defineEmits<{ scroll: [] }>();
</script>
