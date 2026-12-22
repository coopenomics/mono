import { isRef, ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue';
import isEqual from 'lodash/isEqual';

const cloneData = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Синхронизирует снимок формы с внешним источником, пока нет несохранённых правок. */
function syncExternalData<T>(
  source: MaybeRefOrGetter<T>,
  originalData: Ref<any>,
  editableData: Ref<any>,
  isBusy: () => boolean,
): void {
  if (typeof source !== 'function' && !isRef(source)) return;
  watch(
    () => toValue(source),
    (incoming) => {
      if (!incoming || isBusy() || isEqual(incoming, originalData.value)) return;
      const next = cloneData(incoming);
      originalData.value = next;
      editableData.value = cloneData(next);
    },
    { deep: true },
  );
}

export function useEditableData<T extends Record<string, any>>(
  initialData: MaybeRefOrGetter<T>,
  onSaveCallback: (updatedData: T) => void | boolean | Promise<void | boolean>,
  formRef?: { value: any },
  customValidate?: () => boolean,
) {
  const initialSnapshot = cloneData(toValue(initialData));
  const originalData = ref<any>(initialSnapshot);
  const editableData = ref<any>(cloneData(initialSnapshot));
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

  syncExternalData(initialData, originalData, editableData, () => isEditing.value || isSaving.value);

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

  const saveChanges = async (): Promise<boolean> => {
    if (!(await validateForm()) || isDisabled.value) return false;
    isSaving.value = true;
    try {
      const result = await onSaveCallback(editableData.value as T);
      if (result === false) return false;
      originalData.value = cloneData(editableData.value);
      isEditing.value = false;
      return true;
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
