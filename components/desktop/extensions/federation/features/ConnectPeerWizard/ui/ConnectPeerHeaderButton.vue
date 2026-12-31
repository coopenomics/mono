<template lang="pug">
BaseButton(variant='primary', size='sm', @click='emit("click")')
  q-icon(name='add_link', size='16px')
  span.q-ml-xs {{ $t('federation.common.connectPeer') }}
</template>

<script setup lang="ts">
import { BaseButton } from '@coopenomics/ui-kit';

const emit = defineEmits<{
  click: [];
}>();
</script>
