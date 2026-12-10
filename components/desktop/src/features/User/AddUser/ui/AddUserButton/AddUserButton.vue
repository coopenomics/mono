<template lang="pug">
BaseButton(
  variant='primary',
  size='sm',
  @click='showDialog = true'
)
  template(#icon-left)
    q-icon(name='person_add', size='18px')
  | {{ $t('common.action.add') }}

AddUserDialog(v-model='showDialog')
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { BaseButton } from '@coopenomics/ui-kit';
import { AddUserDialog } from '../AddUserDialog';

const showDialog = ref(false);
</script>
