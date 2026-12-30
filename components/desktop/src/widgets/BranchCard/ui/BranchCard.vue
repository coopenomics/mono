<script lang="ts" setup>
import { computed, ref } from 'vue';
import { BaseForm, BaseInput } from '@coopenomics/ui-kit';
import { useEditableData } from 'src/shared/lib/composables/useEditableData';
import { notEmptyPhone, notEmpty, runFieldRules } from 'src/shared/lib/utils';
import { validEmail } from 'src/shared/lib/utils/validEmailRule';
import type { IBranch } from 'src/entities/Branch/model';
import { EditableActions } from 'src/shared/ui/EditableActions';
import { useEditBranch } from 'src/features/Branch/EditBranch';
import { FailAlert } from 'src/shared/api';

const props = defineProps({
  branch: {
    type: Object as () => IBranch,
    required: true,
  },
});

// Обработка сохранения
const handleSave = async (updatedBranch: IBranch) => {
  const { editBranch } = useEditBranch();
  try {
    await editBranch(updatedBranch);
  } catch (e) {
    FailAlert(e);
  }
};

// Ссылка на форму
const form = ref();

// Используем composable функцию
const {
  editableData: data,
  isEditing,
  saveChanges,
  cancelChanges,
  isDisabled,
} = useEditableData(props.branch, handleSave, form, validateBranch);

const errors = computed(() => {
  const branch = data.value;
  return {
    phone: runFieldRules(branch.phone, [notEmpty, notEmptyPhone]),
    email: runFieldRules(branch.email, [validEmail]),
    short_name: runFieldRules(branch.short_name, [notEmpty]),
    full_name: runFieldRules(branch.full_name, [notEmpty]),
    fact_address: runFieldRules(branch.fact_address, [notEmpty]),
    based_on: runFieldRules(branch.represented_by?.based_on, [notEmpty]),
  };
});
const hasErrors = computed(() => Object.values(errors.value).some(Boolean));

function validateBranch(): boolean {
  return !hasErrors.value;
}
</script>

<template lang="pug">
BaseForm(ref="form")
  BaseInput(
    readonly
    v-model="data.braname"
    :label="$t('branchCard.branchCard.branchUsernameLabel')"
    autocomplete="off"
  )
  BaseInput(
    v-model="data.trustee.username"
    :label="$t('branchCard.branchCard.trusteeUsernameLabel')"
    autocomplete="off"
  )
  BaseInput(
    v-model="data.phone"
    :label="$t('branchCard.branchCard.phoneLabel')"
    mask="+7 (###) ###-##-##"
    :error="errors.phone"
    autocomplete="off"
  )
  BaseInput(
    v-model="data.email"
    :label="$t('branchCard.branchCard.emailLabel')"
    :error="errors.email"
  )
  BaseInput(
    v-model="data.short_name"
    :label="$t('branchCard.branchCard.shortNameLabel')"
    :error="errors.short_name"
  )
  BaseInput(
    v-model="data.full_name"
    :label="$t('branchCard.branchCard.fullNameLabel')"
    :error="errors.full_name"
  )
  BaseInput(
    v-model="data.fact_address"
    :label="$t('branchCard.branchCard.addressLabel')"
    type="textarea"
    autogrow
    :rows="2"
    :error="errors.fact_address"
  )
  BaseInput(
    v-model="data.represented_by.based_on"
    :label="$t('branchCard.branchCard.basedOnLabel')"
    :error="errors.based_on"
  )

  EditableActions(:isDisabled="isDisabled" :isEditing="isEditing" @save="saveChanges" @cancel="cancelChanges")
</template>
