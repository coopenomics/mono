import { ref, watch } from 'vue';
import isEqual from 'lodash/isEqual';
import { t } from 'src/shared/i18n';

export function useEditableData<T extends Record<string, any>>(
  initialData: T,
  onSaveCallback: (updatedData: T) => void | boolean | Promise<void | boolean>,
  formRef?: { value: any }, // Опциональная ссылка на форму (q-form / BaseForm)
  customValidate?: () => boolean,
) {
  const originalData = ref(JSON.parse(JSON.stringify(initialData))); // Оригинальные данные
  const editableData = ref(JSON.parse(JSON.stringify(initialData))); // Локальная копия данных
  const isEditing = ref(false); // Флаг реальных изменений
  const isDisabled = ref(false); // Флаг блокировки действий при невалидной форме
  const isSaving = ref(false); // Идёт сохранение на сервере

  // Проверка валидности формы
  const validateForm = async (): Promise<boolean> => {
    let valid = true;
    if (customValidate) {
      valid = customValidate();
    }
    if (valid && formRef?.value?.validate) {
      const formValid = await formRef.value.validate();
      valid = formValid !== false;
    }
    isDisabled.value = !valid;
    return valid;
  };

  // Автоматически отслеживаем реальные изменения в editableData.
  // newData — уже распакованное значение ref (не .value!), поэтому сравниваем
  // напрямую с originalData.value.
  watch(
    editableData,
    (newData) => {
      const changed = !isEqual(newData, originalData.value);
      isEditing.value = changed;
      if (changed) {
        void validateForm();
      } else {
        isDisabled.value = false;
      }
    },
    { deep: true },
  );

  const saveChanges = async () => {
    const valid = await validateForm();
    if (!valid || isDisabled.value) {
      throw new Error(t('composables.error.formInvalid'));
    }
    isSaving.value = true;
    try {
      const result = await onSaveCallback(editableData.value as T);
      if (result === false) return;
      originalData.value = JSON.parse(JSON.stringify(editableData.value));
      isEditing.value = false;
    } finally {
      isSaving.value = false;
    }
  };

  const cancelChanges = () => {
    editableData.value = JSON.parse(JSON.stringify(originalData.value));
    isEditing.value = false;
    isDisabled.value = false;
    formRef?.value?.resetValidation?.();
  };

  return {
    editableData,
    isEditing,
    isDisabled,
    isSaving,
    saveChanges,
    cancelChanges,
  };
}
