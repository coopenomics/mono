<template lang="pug">
div
  BaseButton(
    v-if="showButton",
    variant="primary",
    :loading="loading || isProcessing",
    @click="showRestartDialog = true"
  )
    template(#icon-left)
      q-icon(name="restart_alt", size="18px")
    | {{ $t('meet.restartMeet.label') }}

  RestartMeetForm(
    v-model="showRestartDialog"
    :loading="loading || isProcessing"
    @restart="handleRestart"
  )
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { BaseButton } from '@coopenomics/ui-kit'
import { RestartMeetForm } from '.';

defineProps<{
  showButton?: boolean
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'restart', data: any): void
}>()

const showRestartDialog = ref(false)
const isProcessing = ref(false)

const handleRestart = async (data: any) => {
  isProcessing.value = true
  try {
    await emit('restart', data)
    showRestartDialog.value = false
  } finally {
    isProcessing.value = false
  }
}
</script>
