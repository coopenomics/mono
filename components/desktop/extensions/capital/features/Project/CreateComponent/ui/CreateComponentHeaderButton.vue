<template lang="pug">
//- Кнопка появляется, только если есть хотя бы один проект, где пайщик вправе
//- завести компонент — иначе диалог всё равно нечем заполнить
div(v-if='hasEditableProjects')
  BaseButton(
    variant='primary',
    :size='isMobile ? "sm" : "md"',
    :aria-label='$t("capital.createComponentHeaderButton.ariaLabel")',
    @click='dialogRef?.openDialog()'
  )
    template(#icon-left)
      q-icon(name='add', size='18px')
    | {{ $t('capital.createComponentHeaderButton.label') }}

  CreateComponentDialog(
    ref='dialogRef',
    @success='handleSuccess'
  )
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { BaseButton } from '@coopenomics/ui-kit';
import { useWindowSize } from 'src/shared/hooks';
import { CreateComponentDialog } from './Dialog';
import { useEditableProjects } from '../model';

const props = defineProps<{
  /**
   * Канал для хоткея страницы: header-action рендерится через
   * useHeaderActions (markRaw-компонент, ref снаружи недоступен),
   * поэтому страница получает openDialog через колбэк.
   */
  exposeOpen?: (fn: () => void) => void;
  /** Колбэк после успешного создания (header-action не пробрасывает emit) */
  onActionCompleted?: () => void;
}>();

const emit = defineEmits<{
  actionCompleted: [];
}>();

const { isMobile } = useWindowSize();
const dialogRef = ref();
const { hasEditableProjects, loadEditableProjects } = useEditableProjects();

const handleSuccess = () => {
  props.onActionCompleted?.();
  emit('actionCompleted');
};

// realtime: нет источника — список для выбора в диалоге загружается при его открытии.
onMounted(() => {
  void loadEditableProjects();
  props.exposeOpen?.(() => dialogRef.value?.openDialog());
});
</script>
