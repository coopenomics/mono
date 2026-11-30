<template lang="pug">
BaseButton(
  variant='secondary',
  size='sm',
  :loading='loading',
  @click='handleCalculateVotes'
) {{ $t('capital.calculateVotesButton.label') }}
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useCalculateVotes } from '../model';
import { FailAlert } from 'src/shared/api/alerts';
import { BaseButton } from '@coopenomics/ui-kit';

interface Props {
  coopname: string;
  projectHash: string;
  username: string;
}

const props = defineProps<Props>();

/** После разнесения голосов доля готова к внесению — строка перечитывается */
const emit = defineEmits<{ calculated: [] }>();

const { calculateVotes } = useCalculateVotes();
const loading = ref(false);

const handleCalculateVotes = async () => {
  loading.value = true;
  try {
    await calculateVotes({
      coopname: props.coopname,
      project_hash: props.projectHash,
      username: props.username,
    });
    emit('calculated');
  } catch (error) {
    FailAlert(error);
  } finally {
    loading.value = false;
  }
};
</script>
