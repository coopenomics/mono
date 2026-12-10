<template lang="pug">
BaseButton(
  variant='secondary',
  size='sm',
  @click='showSearch = true'
)
  template(#icon-left)
    q-icon(name='search', size='18px')
  | {{ $t('common.action.search') }}

DocumentSearchDialog(v-model='showSearch')
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { BaseButton } from '@coopenomics/ui-kit';
import DocumentSearchDialog from './DocumentSearchDialog.vue';

const showSearch = ref(false);
</script>
