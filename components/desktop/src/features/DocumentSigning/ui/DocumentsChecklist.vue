<template lang="pug">
.documents-checklist
  template(v-for='doc in documents', :key='doc.id')
    BaseCheckbox(
      block,
      :model-value='doc.accepted',
      @update:model-value='(val) => emit("update:accepted", doc.id, val)'
    )
      | {{ doc.checkbox_text }}
      ReadAgreementDialog(
        v-if='doc.link_text',
        :agree='doc.accepted',
        @update:agree='(val) => emit("update:accepted", doc.id, val)',
        :text='doc.link_text'
      )
        DocumentHtmlReader.q-mb-lg(:html='doc.document.html', profile='document')
</template>

<script lang="ts" setup>
import { BaseCheckbox } from '@coopenomics/ui-kit';
import { ReadAgreementDialog } from 'src/features/Agreementer/ReadAgreementDialog';
import { DocumentHtmlReader } from 'src/shared/ui/DocumentHtmlReader';
import type { ISigningDocument } from '../model/types';

defineProps<{
  documents: ISigningDocument[]
}>();

const emit = defineEmits<{
  'update:accepted': [id: string, value: boolean]
}>();
</script>

<style scoped>
.documents-checklist {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
}
</style>
