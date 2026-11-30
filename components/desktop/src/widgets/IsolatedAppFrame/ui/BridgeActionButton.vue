<template lang="pug">
//- Кнопка действия страницы приложения в шапке стола (487-39). Подпись и
//- значок задаёт приложение через мост, нажатие стол передаёт рамке.
BaseButton(:variant='action.variant', size='sm', :disabled='action.disabled', @click='onPress(action.id)')
  template(v-if='action.icon', #icon-left)
    q-icon(:name='action.icon', size='18px')
  | {{ action.label }}
</template>

<script setup lang="ts">
import { BaseButton } from '@coopenomics/ui-kit';
import type { BridgeAction } from '../model/bridge';

defineProps<{
  action: BridgeAction;
  onPress: (id: string) => void;
}>();
</script>
