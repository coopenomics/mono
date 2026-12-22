<template lang="pug">
.editable-actions(v-if='isEditing', :class='{ "editable-actions--sticky": sticky }')
  BaseButton(
    variant='ghost',
    size='sm',
    :disabled='loading',
    @click='$emit("cancel")'
  ) {{ $t('common.action.cancel') }}
  BaseButton(
    variant='primary',
    size='sm',
    :disabled='isDisabled',
    :loading='loading',
    @click='$emit("save")'
  ) {{ $t('common.action.save') }}
</template>

<script lang="ts" setup>
import { BaseButton } from '@coopenomics/ui-kit';

withDefaults(
  defineProps<{
    isEditing: boolean;
    isDisabled?: boolean;
    loading?: boolean;
    sticky?: boolean;
  }>(),
  {
    isDisabled: false,
    loading: false,
    sticky: false,
  },
);

defineEmits<{
  (e: 'save'): void;
  (e: 'cancel'): void;
}>();
</script>

<style lang="scss" scoped>
.editable-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--p-2);
  padding-top: var(--p-3);
  margin-top: var(--p-2);
  border-top: 1px solid var(--p-line);

  &--sticky {
    position: sticky;
    bottom: 0;
    z-index: 2;
    padding: var(--p-3) 0;
    margin-top: var(--p-3);
    background: var(--p-surface);
  }
}
</style>
