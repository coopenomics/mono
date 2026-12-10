<template lang="pug">
BaseButton(
  variant='secondary',
  size='sm',
  :disabled='disable',
  @click='show = true'
)
  template(#icon-left)
    q-icon(name='upload_file', size='18px')
  | {{ $t('user.importButton.label') }}

ParticipantsImportDialog(v-model='show')
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { BaseButton } from '@coopenomics/ui-kit';
import ParticipantsImportDialog from './ParticipantsImportDialog.vue';

interface Props {
  disable?: boolean;
}

withDefaults(defineProps<Props>(), {
  disable: false,
});

const show = ref(false);
</script>
