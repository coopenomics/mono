<template lang="pug">
BaseDialog(
  :model-value='modelValue'
  :title='$t("chairman.dataExportPage.builder.dialogTitle")'
  size='lg'
  :close-on-backdrop='!submitting'
  :close-on-escape='!submitting'
  @update:model-value='onVisibleChange'
)
  .export-dialog
    //- Шаг 1: период (необязательно — пустой период означает экспорт всех данных).
    .export-dialog__section
      .export-dialog__section-head
        .export-dialog__section-title {{ $t('chairman.dataExportPage.builder.periodTitle') }}
        .t-sm.t-muted {{ $t('chairman.dataExportPage.builder.periodHint') }}
      .export-dialog__dates
        BaseInput(
          v-model='dateFrom'
          type='date'
          :label='$t("chairman.dataExportPage.builder.dateFromLabel")'
          clearable
        )
        BaseInput(
          v-model='dateTo'
          type='date'
          :label='$t("chairman.dataExportPage.builder.dateToLabel")'
          clearable
        )

    //- Шаг 2: состав экспорта (последовательный список разделов на галочках).
    .export-dialog__section
      .export-dialog__row-head
        .export-dialog__section-head
          .export-dialog__section-title {{ $t('chairman.dataExportPage.builder.title') }}
          .t-sm.t-muted {{ $t('chairman.dataExportPage.builder.subtitle') }}
        .export-dialog__quick
          BaseButton(
            variant='secondary'
            size='sm'
            :disabled='selectedSections.length === allSections.length'
            @click='selectAllSections'
          ) {{ $t('chairman.dataExportPage.builder.selectAll') }}
          BaseButton(
            variant='secondary'
            size='sm'
            :disabled='selectedSections.length === 0'
            @click='clearSections'
          ) {{ $t('chairman.dataExportPage.builder.clearAll') }}

      .export-dialog__list
        .export-dialog__list-item(
          v-for='item in sectionItems'
          :key='item.key'
          @click='toggleSection(item.key)'
        )
          .export-dialog__list-check(@click.stop)
            BaseCheckbox(
              :model-value='isSectionSelected(item.key)'
              @update:model-value='setSection(item.key, Boolean($event))'
            )
          .export-dialog__list-body
            .export-dialog__list-title {{ item.title }}
            .export-dialog__list-desc {{ item.description }}

    //- Шаг 3: PDF-файлы документов, подписи и приложенные файлы.
    .export-dialog__section
      .export-dialog__section-title {{ $t('chairman.dataExportPage.builder.filesGroupLabel') }}
      .export-dialog__toggles
        BaseCheckbox(
          v-model='includeDocumentFiles'
          :disabled='!isDocumentsSelected'
          :label='$t("chairman.dataExportPage.builder.includePdfLabel")'
        )
        BaseCheckbox(
          v-model='includeAttachments'
          :disabled='!hasAttachmentSectionSelected || !attachmentsAvailable'
          :label='attachmentsLabel'
        )

    //- Шаг 4: формат таблиц (каноничный BaseSegmented, без акцентной зелёной кнопки).
    .export-dialog__section
      .export-dialog__section-title {{ $t('chairman.dataExportPage.builder.formatGroupLabel') }}
      .export-dialog__format
        BaseSegmented(
          v-model='tableFormat'
          :options='formatOptions'
          :aria-label='$t("chairman.dataExportPage.builder.formatGroupLabel")'
        )

    .export-dialog__notice
      q-icon(name='lock', size='16px')
      span {{ $t('chairman.dataExportPage.builder.confidentialNotice') }}

  template(#footer)
    .export-dialog__footer
      BaseButton(
        variant='ghost'
        :disabled='submitting'
        @click='onClose'
      ) {{ $t('common.action.cancel') }}
      BaseButton(
        variant='primary'
        :disabled='!canSubmit'
        :loading='submitting'
        @click='onSubmit'
      )
        template(#icon-left)
          q-icon(name='download', size='16px')
        | {{ $t('chairman.dataExportPage.builder.startAction') }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  BaseButton,
  BaseCheckbox,
  BaseDialog,
  BaseInput,
  BaseSegmented,
  type BaseSegmentedOption,
} from '@coopenomics/ui-kit';
import { Zeus } from '@coopenomics/sdk';
import { t } from 'app/extensions/chairman/i18n';

export interface IDataExportBuilderPayload {
  sections: Zeus.DataExportSection[];
  tableFormat: Zeus.DataExportTableFormat;
  includeDocumentFiles: boolean;
  includeAttachments: boolean;
  dateFrom: string | null;
  dateTo: string | null;
}

const props = defineProps<{
  modelValue: boolean;
  attachmentsAvailable: boolean;
  submitting: boolean;
  sectionLabel: (section: Zeus.DataExportSection) => string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  submit: [payload: IDataExportBuilderPayload];
}>();

const allSections: Zeus.DataExportSection[] = [
  Zeus.DataExportSection.PARTICIPANTS,
  Zeus.DataExportSection.DOCUMENTS,
  Zeus.DataExportSection.PAYMENTS,
  Zeus.DataExportSection.MEETS,
  Zeus.DataExportSection.EXPENSES,
  Zeus.DataExportSection.LEDGER_ACCOUNTS,
  Zeus.DataExportSection.LEDGER_POSTINGS,
  Zeus.DataExportSection.POWERS_OF_ATTORNEY_AND_BRANCHES,
];

const selectedSections = ref<Zeus.DataExportSection[]>([...allSections]);
const tableFormat = ref<Zeus.DataExportTableFormat>(Zeus.DataExportTableFormat.XLSX);
const includeDocumentFiles = ref(true);
const includeAttachments = ref(true);
const dateFrom = ref<string>('');
const dateTo = ref<string>('');

watch(
  () => props.attachmentsAvailable,
  (available) => {
    includeAttachments.value = available;
  },
  { immediate: true },
);

const isDocumentsSelected = computed(() =>
  selectedSections.value.includes(Zeus.DataExportSection.DOCUMENTS),
);

const hasAttachmentSectionSelected = computed(
  () =>
    selectedSections.value.includes(Zeus.DataExportSection.PAYMENTS) ||
    selectedSections.value.includes(Zeus.DataExportSection.EXPENSES),
);

const attachmentsLabel = computed(() =>
  props.attachmentsAvailable
    ? t('chairman.dataExportPage.builder.includeAttachmentsLabel')
    : t('chairman.dataExportPage.builder.includeAttachmentsUnavailableLabel'),
);

const formatOptions = computed<BaseSegmentedOption[]>(() => [
  { value: Zeus.DataExportTableFormat.XLSX, label: t('chairman.dataExportPage.format.xlsx') },
  { value: Zeus.DataExportTableFormat.CSV, label: t('chairman.dataExportPage.format.csv') },
]);

const sectionItems = computed(() =>
  allSections.map((key) => ({
    key,
    title: props.sectionLabel(key),
    description: t(`chairman.dataExportPage.sectionDesc.${key}` as never),
  })),
);

const canSubmit = computed(
  () => selectedSections.value.length > 0 && !props.submitting,
);

function isSectionSelected(section: Zeus.DataExportSection): boolean {
  return selectedSections.value.includes(section);
}

function setSection(section: Zeus.DataExportSection, checked: boolean): void {
  if (checked && !selectedSections.value.includes(section)) {
    selectedSections.value = [...selectedSections.value, section];
  } else if (!checked) {
    selectedSections.value = selectedSections.value.filter((item) => item !== section);
  }
}

function toggleSection(section: Zeus.DataExportSection): void {
  setSection(section, !isSectionSelected(section));
}

function selectAllSections(): void {
  selectedSections.value = [...allSections];
}

function clearSections(): void {
  selectedSections.value = [];
}

function onVisibleChange(visible: boolean): void {
  emit('update:modelValue', visible);
}

function onClose(): void {
  emit('update:modelValue', false);
}

function onSubmit(): void {
  if (!canSubmit.value) return;
  const parsedFrom = dateFrom.value ? new Date(`${dateFrom.value}T00:00:00.000Z`).toISOString() : null;
  const parsedTo = dateTo.value ? new Date(`${dateTo.value}T23:59:59.999Z`).toISOString() : null;
  emit('submit', {
    sections: [...selectedSections.value],
    tableFormat: tableFormat.value,
    includeDocumentFiles: isDocumentsSelected.value ? includeDocumentFiles.value : false,
    includeAttachments:
      hasAttachmentSectionSelected.value && props.attachmentsAvailable ? includeAttachments.value : false,
    dateFrom: parsedFrom,
    dateTo: parsedTo,
  });
}
</script>

<style scoped lang="scss">
.export-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}

.export-dialog__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);

  & + & {
    padding-top: var(--p-4);
    border-top: 1px solid var(--p-line);
  }
}

.export-dialog__section-head {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.export-dialog__section-title {
  font-size: var(--p-fs-body);
  font-weight: 600;
  color: var(--p-ink);
}

.export-dialog__row-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.export-dialog__quick {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

.export-dialog__dates {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--p-3);

  @media (max-width: 600px) {
    grid-template-columns: 1fr;
  }
}

.export-dialog__list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md);
  background: var(--p-surface);
  overflow: hidden;
}

.export-dialog__list-item {
  display: flex;
  align-items: flex-start;
  gap: var(--p-3);
  padding: var(--p-3);
  cursor: pointer;
  transition: background var(--p-dur-fast) var(--p-ease-standard);

  & + & {
    border-top: 1px solid var(--p-line);
  }

  &:hover {
    background: var(--p-surface-2);
  }
}

.export-dialog__list-check {
  flex: 0 0 auto;
  padding-top: 2px;
}

.export-dialog__list-body {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.export-dialog__list-title {
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink);
}

.export-dialog__list-desc {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  line-height: var(--p-lh-body);
}

.export-dialog__toggles {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.export-dialog__format {
  max-width: 320px;

  @media (max-width: 600px) {
    max-width: none;
  }
}

.export-dialog__notice {
  display: flex;
  align-items: flex-start;
  gap: var(--p-2);
  padding-top: var(--p-3);
  border-top: 1px solid var(--p-line);
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body);
}

.export-dialog__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--p-2);
  width: 100%;

  @media (max-width: 600px) {
    flex-direction: column-reverse;
    align-items: stretch;
  }
}
</style>
