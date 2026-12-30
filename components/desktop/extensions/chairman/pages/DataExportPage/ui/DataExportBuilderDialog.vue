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
    //- Шаг 1: период (пресеты BaseSegmented; поля дат отображаются только для выбранного периода).
    .export-dialog__section
      .export-dialog__section-head
        .export-dialog__section-title {{ $t('chairman.dataExportPage.builder.periodTitle') }}
        .t-sm.t-muted {{ periodHintText }}
      BaseSegmented(
        v-model='periodPreset'
        :options='periodOptions'
        :aria-label='$t("chairman.dataExportPage.builder.periodTitle")'
      )
      .export-dialog__dates(v-if='periodPreset === ExportPeriodPreset.CUSTOM')
        BaseInput(
          v-model='dateFrom'
          :placeholder='$t("chairman.dataExportPage.builder.dateFromLabel")'
          mask='##.##.####'
          clearable
        )
          template(#append)
            q-icon.cursor-pointer(name='event', size='18px')
              q-popup-proxy(cover, transition-show='scale', transition-hide='scale')
                q-date(
                  v-model='dateFrom'
                  mask='DD.MM.YYYY'
                  today-btn
                )
                  .row.items-center.justify-end
                    BaseButton(v-close-popup, variant='ghost', size='sm')
                      | {{ $t('chairman.dataExportPage.builder.dateDoneLabel') }}
        BaseInput(
          v-model='dateTo'
          :placeholder='$t("chairman.dataExportPage.builder.dateToLabel")'
          mask='##.##.####'
          clearable
        )
          template(#append)
            q-icon.cursor-pointer(name='event', size='18px')
              q-popup-proxy(cover, transition-show='scale', transition-hide='scale')
                q-date(
                  v-model='dateTo'
                  mask='DD.MM.YYYY'
                  today-btn
                )
                  .row.items-center.justify-end
                    BaseButton(v-close-popup, variant='ghost', size='sm')
                      | {{ $t('chairman.dataExportPage.builder.dateDoneLabel') }}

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

enum ExportPeriodPreset {
  ALL = 'all',
  MONTH = 'month',
  YEAR = 'year',
  CUSTOM = 'custom',
}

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

const periodPreset = ref<ExportPeriodPreset>(ExportPeriodPreset.ALL);
const selectedSections = ref<Zeus.DataExportSection[]>([...allSections]);
const tableFormat = ref<Zeus.DataExportTableFormat>(Zeus.DataExportTableFormat.XLSX);
const includeDocumentFiles = ref(true);
const includeAttachments = ref(true);
const dateFrom = ref<string>('');
const dateTo = ref<string>('');

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDayMonthYear(d: Date): string {
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
}

function toIsoBoundary(d: Date, endOfDay: boolean): string {
  const isoDay = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  return new Date(`${isoDay}${endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`).toISOString();
}

function parseRuDateToIso(raw: string | null | undefined, endOfDay: boolean): string | null {
  if (!raw) return null;
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(raw.trim());
  if (!match) return null;
  const dd = Number(match[1]);
  const mm = Number(match[2]);
  const yyyy = Number(match[3]);
  const probe = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (probe.getUTCFullYear() !== yyyy || probe.getUTCMonth() !== mm - 1 || probe.getUTCDate() !== dd) {
    return null;
  }
  return new Date(`${yyyy}-${pad2(mm)}-${pad2(dd)}${endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`).toISOString();
}

function computePresetBounds(preset: ExportPeriodPreset): { from: Date; to: Date } | null {
  const now = new Date();
  if (preset === ExportPeriodPreset.MONTH) {
    const from = new Date(now.getFullYear(), now.getMonth() - 1, now.getDate());
    return { from, to: now };
  }
  if (preset === ExportPeriodPreset.YEAR) {
    const from = new Date(now.getFullYear(), 0, 1);
    return { from, to: now };
  }
  return null;
}

const periodOptions = computed<BaseSegmentedOption[]>(() => [
  { value: ExportPeriodPreset.ALL, label: t('chairman.dataExportPage.builder.periodAll') },
  { value: ExportPeriodPreset.MONTH, label: t('chairman.dataExportPage.builder.periodMonth') },
  { value: ExportPeriodPreset.YEAR, label: t('chairman.dataExportPage.builder.periodYear') },
  { value: ExportPeriodPreset.CUSTOM, label: t('chairman.dataExportPage.builder.periodCustom') },
]);

const periodHintText = computed(() => {
  if (periodPreset.value === ExportPeriodPreset.ALL) {
    return t('chairman.dataExportPage.builder.periodAllHint');
  }
  if (periodPreset.value === ExportPeriodPreset.CUSTOM) {
    return t('chairman.dataExportPage.builder.periodCustomHint');
  }
  const bounds = computePresetBounds(periodPreset.value);
  if (!bounds) return '';
  return t('chairman.dataExportPage.builder.periodRangeHint', {
    from: formatDayMonthYear(bounds.from),
    to: formatDayMonthYear(bounds.to),
  });
});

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
  let parsedFrom: string | null = null;
  let parsedTo: string | null = null;
  if (periodPreset.value === ExportPeriodPreset.CUSTOM) {
    parsedFrom = parseRuDateToIso(dateFrom.value, false);
    parsedTo = parseRuDateToIso(dateTo.value, true);
  } else {
    const bounds = computePresetBounds(periodPreset.value);
    if (bounds) {
      parsedFrom = toIsoBoundary(bounds.from, false);
      parsedTo = toIsoBoundary(bounds.to, true);
    }
  }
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
