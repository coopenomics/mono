<template lang="pug">
DetailsDrawer(
  :model-value='Boolean(job)'
  :title='$t("chairman.dataExportPage.drawer.title")'
  :width='460'
  resizable
  storage-key='chairman:data-export:drawer-width'
  @update:model-value='onVisibleChange'
)
  .export-drawer(v-if='job')
    .export-drawer__head
      BaseBadge(:variant='statusMeta.variant') {{ statusMeta.label }}
      .export-drawer__metric(v-if='job.sizeBytes')
        .export-drawer__size.t-mono {{ formatSize(job.sizeBytes) }}
        .export-drawer__caption {{ job.fileName || $t('chairman.dataExportPage.drawer.archiveLabel') }}
      .export-drawer__metric(v-else-if='isRunning')
        .export-drawer__size.t-mono {{ job.progressPercent }}%
        .export-drawer__caption {{ job.progressMessage || $t('chairman.dataExportPage.status.running') }}

    BaseBanner(
      v-if='job.status === Zeus.DataExportJobStatus.FAILED && job.errorMessage'
      variant='neg'
    )
      | {{ job.errorMessage }}

    .export-drawer__section
      .export-drawer__section-title {{ $t('chairman.dataExportPage.drawer.sectionsTitle') }}
      .export-drawer__chips
        BaseChip(
          v-for='sec in job.sections'
          :key='sec'
          size='sm'
        ) {{ sectionLabel(sec) }}

    .export-drawer__section
      .export-drawer__section-title {{ $t('chairman.dataExportPage.drawer.detailsTitle') }}
      .export-drawer__rows
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.initiatorLabel")'
          :value='job.createdByUsername'
        )
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.formatLabel")'
          :value='formatLabel(job.tableFormat)'
        )
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.includePdfLabel")'
          :value='job.includeDocumentFiles ? $t("chairman.dataExportPage.drawer.yes") : $t("chairman.dataExportPage.drawer.no")'
        )
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.includeAttachmentsLabel")'
          :value='job.includeAttachments ? $t("chairman.dataExportPage.drawer.yes") : $t("chairman.dataExportPage.drawer.no")'
        )
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.verificationLabel")'
          :value='verificationLabel(job.verificationMethod)'
        )
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.createdAtLabel")'
          :value='formatDate(job.createdAt)'
        )
        DataRow(
          v-if='job.completedAt'
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.completedAtLabel")'
          :value='formatDate(job.completedAt)'
        )
        DataRow(
          v-if='job.expiresAt'
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.expiresAtLabel")'
          :value='formatDate(job.expiresAt)'
        )
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.downloadsLabel")'
          :value='String(job.downloadCount)'
        )

    .export-drawer__section(v-if='job.summary')
      .export-drawer__section-title {{ $t('chairman.dataExportPage.drawer.summaryTitle') }}
      .export-drawer__rows
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.rowsLabel")'
          :value='String(job.summary.totalRows)'
        )
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.pdfsLabel")'
          :value='String(job.summary.pdfCount)'
        )
        DataRow(
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.attachmentsLabel")'
          :value='String(job.summary.attachmentCount)'
        )
        DataRow(
          v-if='job.summary.warningCount > 0'
          align='spread'
          :label='$t("chairman.dataExportPage.drawer.warningsLabel")'
          :value='String(job.summary.warningCount)'
        )

    .export-drawer__section(v-if='job.checksumSha256')
      DataRow(
        align='vertical'
        mono
        copyable
        :label='$t("chairman.dataExportPage.drawer.checksumLabel")'
        :value='job.checksumSha256'
      )

  template(#footer, v-if='job && isReady')
    .export-drawer__footer
      BaseButton(
        variant='danger'
        size='sm'
        :loading='deleting'
        @click='emit("delete", job)'
      ) {{ $t('chairman.dataExportPage.action.deleteFile') }}
      BaseButton(
        variant='primary'
        :loading='downloading'
        @click='emit("download", job)'
      )
        template(#icon-left)
          q-icon(name='download', size='16px')
        | {{ $t('chairman.dataExportPage.action.download') }}
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { BaseBadge, BaseBanner, BaseButton, BaseChip, DataRow, DetailsDrawer } from '@coopenomics/ui-kit';
import { Zeus } from '@coopenomics/sdk';
import type { IDataExportJob } from 'app/extensions/chairman/entities/DataExport';

const props = defineProps<{
  job: IDataExportJob | null;
  downloading: boolean;
  deleting: boolean;
  statusMetaFn: (status: Zeus.DataExportJobStatus) => { label: string; variant: 'pos' | 'neg' | 'warn' | 'info' | 'neutral' };
  sectionLabel: (section: Zeus.DataExportSection) => string;
  formatLabel: (format: Zeus.DataExportTableFormat) => string;
  verificationLabel: (method: Zeus.DataExportChallengeMethod) => string;
  formatSize: (bytes: string | null | undefined) => string;
  formatDate: (value: unknown) => string;
}>();

const emit = defineEmits<{
  close: [];
  download: [job: IDataExportJob];
  delete: [job: IDataExportJob];
}>();

const statusMeta = computed(() =>
  props.job ? props.statusMetaFn(props.job.status) : { label: '', variant: 'neutral' as const },
);
const isReady = computed(() => props.job?.status === Zeus.DataExportJobStatus.READY);
const isRunning = computed(() => props.job?.status === Zeus.DataExportJobStatus.RUNNING);

function onVisibleChange(visible: boolean): void {
  if (!visible) emit('close');
}
</script>

<style scoped lang="scss">
.export-drawer {
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}

.export-drawer__head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--p-3);
}

.export-drawer__metric {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.export-drawer__size {
  font-size: var(--p-fs-h1);
  font-weight: 700;
  color: var(--p-ink);
  line-height: 1.15;
}

.export-drawer__caption {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  word-break: break-word;
}

.export-drawer__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  padding-top: var(--p-4);
  border-top: 1px solid var(--p-line);
}

.export-drawer__section-title {
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink);
}

.export-drawer__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.export-drawer__rows {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.export-drawer__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3);
  width: 100%;
}
</style>
