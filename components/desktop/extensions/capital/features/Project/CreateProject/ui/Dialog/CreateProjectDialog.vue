<template lang="pug">
CreateDialog(
  ref="dialogRef"
  :title="props.local ? $t('capital.createProjectDialog.personalTitle') : $t('capital.createProjectDialog.title')"
  :submit-text="$t('common.action.create')"
  dialog-style="width: 600px; max-width: 100% !important;"
  :is-submitting="isSubmitting"
  @submit="handleSubmit"
  @dialog-closed="resetErrors"
)
  template(#form-fields)
    .create-form
      BaseInput(
        v-model='formData.title'
        :label='$t("capital.createProjectDialog.nameLabel")'
        autocomplete='off'
        required
        :error='titleError'
      )

      BaseInput(
        v-model='formData.description'
        :label='$t("capital.createProjectDialog.descriptionLabel")'
        :placeholder='$t("capital.createProjectDialog.descriptionPlaceholder")'
        type='textarea'
        autogrow
        :rows='3'
      )
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { useSystemStore } from 'src/entities/System/model';
import { generateUniqueHash } from 'src/shared/lib/utils/generateUniqueHash';
import { CreateDialog } from 'src/shared/ui/CreateDialog';
import { BaseInput } from '@coopenomics/ui-kit';
import { useFormDraft } from 'src/shared/lib/composables';
import { useCreateProject, type ICreateProjectInput } from '../../model';
import { FailAlert, SuccessAlert } from 'src/shared/api/alerts';
import { t } from '../../../../../i18n';

const props = defineProps<{
  /** Персональный проект — только PostgreSQL, без блокчейна */
  local?: boolean;
}>();

const emit = defineEmits<{
  success: [];
  error: [error: any];
}>();

const dialogRef = ref();
const system = useSystemStore();
const { createProject, createLocalProject } = useCreateProject();
const isSubmitting = ref(false);

const formData = ref({
  parent_hash: '',
  title: '',
  description: '',
  data: '',
  invite: '',
  meta: JSON.stringify({}),
});

const titleError = ref('');

// Черновик переживает случайное закрытие диалога (клик мимо, Esc);
// стирается только после успешного создания
const { clearDraft } = useFormDraft(
  props.local ? 'capital_form_draft_project-local' : 'capital_form_draft_project',
  { form: formData },
);

watch(() => formData.value.title, (value) => {
  if (value) titleError.value = '';
});

// Закрытие без создания не трогает введённое — только сбрасывает ошибки
const resetErrors = () => {
  titleError.value = '';
};

const clear = () => {
  formData.value = {
    parent_hash: '',
    title: '',
    description: '',
    meta: '',
    data: '',
    invite: '',
  };
  titleError.value = '';
};

const handleSubmit = async () => {
  titleError.value = formData.value.title ? '' : t('capital.createProjectDialog.requiredFieldError');
  if (titleError.value) return;

  isSubmitting.value = true;
  try {
    const projectHash = await generateUniqueHash();

    const inputData: ICreateProjectInput = {
      coopname: system.info.coopname,
      project_hash: projectHash,
      parent_hash: formData.value.parent_hash || '',
      title: formData.value.title,
      description: formData.value.description,
      meta: formData.value.meta,
      data: formData.value.data,
      invite: formData.value.invite,
    };

    if (props.local) {
      await createLocalProject(inputData);
      SuccessAlert(t('capital.createProjectDialog.personalSuccess'));
    } else {
      await createProject(inputData);
      SuccessAlert(t('capital.createProjectDialog.success'));
    }

    // Закрываем диалог после успешного создания; черновик больше не нужен
    clear();
    clearDraft();
    dialogRef.value?.clear();
    emit('success');
  } catch (error) {
    FailAlert(error);
    emit('error', error);
  } finally {
    isSubmitting.value = false;
  }
};

// Экспортируем функции для внешнего использования
defineExpose({
  openDialog: () => dialogRef.value?.openDialog(),
  clear: () => dialogRef.value?.clear(),
});
</script>

<style lang="scss" scoped>
// Поля идут подряд: канон-обёртки сами резервируют строку под подсказку,
// дополнительный зазор делает форму разреженной
.create-form {
  display: flex;
  flex-direction: column;
}

</style>
