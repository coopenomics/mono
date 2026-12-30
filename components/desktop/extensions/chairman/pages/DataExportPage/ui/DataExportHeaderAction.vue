<template lang="pug">
BaseButton(
  variant='primary'
  size='sm'
  :disabled='disabled'
  @click='onOpen()'
)
  template(#icon-left)
    q-icon(name='download', size='16px')
  | {{ $t('chairman.dataExportPage.headerAction') }}
</template>

<script setup lang="ts">
import { BaseButton } from '@coopenomics/ui-kit';

defineProps<{
  disabled?: boolean;
  onOpen: () => void;
}>();
</script>
