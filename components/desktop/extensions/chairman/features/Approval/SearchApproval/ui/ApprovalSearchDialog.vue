<template lang="pug">
BaseDialog(
  :model-value="modelValue"
  :title="$t('chairman.approvalSearchDialog.title')"
  size="sm"
  @update:model-value="(open) => emit('update:modelValue', open)"
)
  .approval-search
    //- Поле с подсказками по пайщикам переиспользует общий поиск ФИО и
    //- учётного имени: запрос к подсказкам уходит после паузы в наборе.
    UserSearchSelector(
      v-model="draftUsername"
      :label="$t('chairman.approvalSearchDialog.memberLabel')"
      outlined
      @update:display-name="(name) => (draftLabel = name)"
    )
    .approval-search__hint.t-sm.t-muted {{ $t('chairman.approvalSearchDialog.hint') }}
  template(#footer)
    BaseButton(variant="ghost" @click="close") {{ $t('common.action.cancel') }}
    BaseButton(variant="primary", :disabled="!draftUsername", @click="apply") {{ $t('chairman.approvalSearchDialog.applyLabel') }}
</template>

<script lang="ts" setup>
import { ref, watch } from 'vue';
import { BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { UserSearchSelector } from 'src/shared/ui/UserSearchSelector';

interface Props {
  modelValue: boolean;
  username?: string;
  label?: string;
}

const props = withDefaults(defineProps<Props>(), { username: '', label: '' });

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  select: [payload: { username: string; label: string }];
}>();

const draftUsername = ref<string | undefined>(undefined);
const draftLabel = ref('');

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    draftUsername.value = props.username || undefined;
    draftLabel.value = props.label;
  },
  { immediate: true },
);

watch(
  [() => props.username, () => props.label],
  ([username, label]) => {
    if (!props.modelValue) return;
    draftUsername.value = username || undefined;
    draftLabel.value = label;
  },
);

function apply(): void {
  if (!draftUsername.value) return;
  emit('select', {
    username: draftUsername.value,
    label: draftLabel.value || draftUsername.value,
  });
  close();
}

function close(): void {
  emit('update:modelValue', false);
}
</script>

<style scoped lang="scss">
.approval-search {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.approval-search__hint {
  line-height: var(--p-lh-body-sm);
}
</style>
