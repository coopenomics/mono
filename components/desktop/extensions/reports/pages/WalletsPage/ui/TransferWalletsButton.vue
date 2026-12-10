<template lang="pug">
BaseButton(
  variant='primary',
  size='sm',
  @click='onClick'
)
  template(#icon-left)
    q-icon(name='swap_horiz', size='18px')
  | {{ $t('reports.transferWalletsButton.label') }}
</template>

<script setup lang="ts">
import { BaseButton } from '@coopenomics/ui-kit';

defineProps<{
  /** Колбэк, который дёрнется при клике. */
  onClick: () => void;
}>();
</script>
