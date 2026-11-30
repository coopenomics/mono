<template>
  <BaseChip variant="warn" size="sm">
    <q-icon name="schedule" size="14px" class="q-mr-xs" /> {{ $t('capital.pendingClearanceButton.label') }} </BaseChip>
</template>

<script setup lang="ts">
// Индикатор ожидания допуска к проекту/компоненту
import { BaseChip } from '@coopenomics/ui-kit';
</script>
