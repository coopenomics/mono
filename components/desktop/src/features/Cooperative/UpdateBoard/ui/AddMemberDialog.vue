<template lang="pug">
BaseDialog(
  v-model='show'
  :title='$t("cooperative.addMemberDialog.title")'
  :close-on-backdrop='false'
  :close-on-escape='false'
  size='md'
)
  .add-member-dialog
    p.add-member-dialog__warning {{ $t('cooperative.addMemberDialog.warningText') }}
    UserSearchSelector(
      v-model='selectedUsername'
      :label='$t("cooperative.addMemberDialog.searchLabel")'
      outlined
      :rules='[(val) => !!val || $t("cooperative.addMemberDialog.requiredRule")]'
    )
  template(#footer)
    BaseButton(variant='ghost', @click='cancel') {{ $t('cooperative.addMemberDialog.cancel') }}
    BaseButton(
      variant='primary'
      :disabled='!selectedUsername'
      :loading='loading'
      @click='add'
    ) {{ $t('common.action.add') }}
</template>

<script setup lang="ts">
import { ref, computed } from 'vue';
import { BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { UserSearchSelector } from 'src/shared/ui';

const props = defineProps<{
  modelValue: boolean;
  loading?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'add', username: string): void;
}>();

const selectedUsername = ref('');

const show = computed({
  get: () => props.modelValue,
  set: (value) => emit('update:modelValue', value),
});

const add = () => {
  if (selectedUsername.value) {
    emit('add', selectedUsername.value);
    selectedUsername.value = '';
  }
};

const cancel = () => {
  emit('update:modelValue', false);
  selectedUsername.value = '';
};
</script>

<style scoped lang="scss">
.add-member-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
}

.add-member-dialog__warning {
  margin: 0;
  font-size: var(--p-fs-body-sm, 13px);
  line-height: var(--p-lh-body-sm, 1.5);
  color: var(--p-ink-1);
}
</style>
