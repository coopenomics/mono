<template lang="pug">
//- Полоска над редактором: слева состояние, справа текстовая кнопка «Редакции» и «Сохранить»
//- inline — команды в чужой строке (строка разделов проекта): только кнопки,
//- состояние правок показывают доступная «Сохранить» и значок отмены у заголовка
.row.items-center.no-wrap.editor-save-bar(:class="{ 'editor-save-bar--inline': inline }")
  .col.editor-save-bar__status(v-if="!inline")
    .text-caption(:class="statusClass") {{ statusText }}
  .col-auto.row.items-center.no-wrap.q-gutter-xs
    BaseButton(variant="ghost" size="sm" @click="revisionsOpen = true") {{ $t('capital.editorSaveBar.revisionsLabel') }}
    //- Дополнительные действия страницы (избранное и т. п.) — всегда видны, не зависят от правок
    slot(name="actions")
    BaseButton(
      v-if="canEdit"
      variant="primary"
      size="sm"
      :disabled="!hasChanges || saving"
      :loading="saving"
      @click="emit('save')"
    ) {{ $t('common.action.save') }}
  RevisionsDialog(
    v-model="revisionsOpen"
    :entity-type="entityType"
    :entity-hash="entityHash"
    :current-title="currentTitle"
    :current-description="currentDescription"
    :current-rev="currentRev"
    :can-restore="canEdit"
    @restored="(s) => emit('restored', s)"
  )
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { BaseButton } from '@coopenomics/ui-kit';
import RevisionsDialog from './RevisionsDialog.vue'
import type { IContentEntityType, IContentRevisionSummary } from '../api'
import { t } from '../../../i18n';

const props = defineProps<{
  entityType: IContentEntityType
  entityHash: string
  currentTitle: string
  currentDescription: string
  currentRev: number
  canEdit: boolean
  hasChanges: boolean
  saving: boolean
  /** Подпись после удачного сохранения (например, «слито с чужими правками») */
  note?: string | null
  /** Только кнопки, без строки состояния и нижнего поля */
  inline?: boolean
}>()

const emit = defineEmits<{
  save: []
  restored: [summary: IContentRevisionSummary]
}>()

const revisionsOpen = ref(false)

const statusText = computed(() => {
  if (props.saving) return t('capital.editorSaveBar.saving')
  if (props.hasChanges) return t('capital.editorSaveBar.unsavedHint')
  if (props.note) return props.note
  return props.currentRev > 0 ? t('capital.editorSaveBar.revisionLabel', { revision: props.currentRev }) : ''
})
const statusClass = computed(() => ({
  'text-warning': props.hasChanges && !props.saving,
  'text-grey-7': !props.hasChanges,
}))
</script>

<style lang="scss" scoped>
.editor-save-bar {
  min-height: var(--p-8);
  padding-bottom: var(--p-2);
}
.editor-save-bar--inline {
  min-height: 0;
  padding-bottom: 0;
}
/* Колонка статуса обязана уметь сжиматься: без min-width:0 flex-элемент не
   уходит уже своего содержимого, и длинная подпись («Есть несохранённые
   изменения») вместе с неразрывным блоком кнопок справа распирала строку
   шире экрана — на мобильном появлялся горизонтальный скролл всей страницы. */
.editor-save-bar__status {
  min-width: 0;
}
.editor-save-bar__status > * {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
