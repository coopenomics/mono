import { ref, watch } from 'vue';
import isEqual from 'lodash/isEqual';
import { t } from 'src/shared/i18n';

const cloneData = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export function useEditableData<T extends Record<string, any>>(
  initialData: T,
  onSaveCallback: (updatedData: T) => void | boolean | Promise<void | boolean>,
  formRef?: { value: any },
  customValidate?: () => boolean,
) {
  const originalData = ref<any>(cloneData(initialData));
  const editableData = ref<any>(cloneData(initialData));
  const isEditing = ref(false);
  const isDisabled = ref(false);
  const isSaving = ref(false);

  const validateForm = async (): Promise<boolean> => {
    let valid = customValidate ? customValidate() : true;
    if (valid && formRef?.value?.validate) {
      valid = (await formRef.value.validate()) !== false;
    }
    isDisabled.value = !valid;
    return valid;
  };

  watch(
    editableData,
    (newData) => {
      const changed = !isEqual(newData, originalData.value);
      isEditing.value = changed;
      if (changed) void validateForm();
      else isDisabled.value = false;
    },
    { deep: true },
  );

  const saveChanges = async () => {
    if (!(await validateForm()) || isDisabled.value) {
      throw new Error(t('composables.error.formInvalid'));
    }
    isSaving.value = true;
    try {
      const result = await onSaveCallback(editableData.value as T);
      if (result === false) return;
      originalData.value = cloneData(editableData.value);
      isEditing.value = false;
    } finally {
      isSaving.value = false;
    }
  };

  const cancelChanges = () => {
    editableData.value = cloneData(originalData.value);
    isEditing.value = false;
    isDisabled.value = false;
    formRef?.value?.resetValidation?.();
  };

  return { editableData, isEditing, isDisabled, isSaving, saveChanges, cancelChanges };
}
