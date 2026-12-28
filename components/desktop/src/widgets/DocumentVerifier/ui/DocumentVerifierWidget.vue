<template lang="pug">
//- Зоны экрана верификатора сверху вниз:
//-   1. Закрываемая подсказка (PageHint) — пояснение про локальную проверку без отправки PDF.
//-   2. Карточка состояния локального индекса ключей (BaseCard + бейдж состояния + 3 показателя).
//-   3. Ошибка разбора файлов (BaseBanner variant='neg').
//-   4. Зона загрузки файлов (BaseCard + FileUploader) либо результаты проверки с действиями.
.doc-verifier
  PageHint.no-print(
    storage-key='core:document-verifier:banner-dismissed',
    icon='verified_user'
  )
    | {{ $t('documentVerifier.bannerText') }}

  BaseCard.doc-verifier__index.no-print(
    :title='$t("documentVerifier.indexStatus.label")',
    :subtitle='indexStatusSubtitle'
  )
    template(#actions)
      BaseBadge(:variant='indexStatusView.variant') {{ indexStatusView.label }}

    .doc-verifier__metrics
      .doc-verifier__metric
        .doc-verifier__metric-label {{ $t('documentVerifier.indexStatus.accountsMetric') }}
        q-skeleton.doc-verifier__metric-skel(v-if='indexFirstLoad', type='text', width='64px')
        .doc-verifier__metric-val(v-else) {{ accountsDisplay }}

      .doc-verifier__metric
        .doc-verifier__metric-label {{ $t('documentVerifier.indexStatus.recordsMetric') }}
        q-skeleton.doc-verifier__metric-skel(v-if='indexFirstLoad', type='text', width='64px')
        .doc-verifier__metric-val(v-else) {{ recordsDisplay }}

      .doc-verifier__metric
        .doc-verifier__metric-label {{ $t('documentVerifier.indexStatus.blockMetric') }}
        q-skeleton.doc-verifier__metric-skel(v-if='indexFirstLoad', type='text', width='112px')
        template(v-else)
          .doc-verifier__metric-val.t-mono {{ blockDisplay }}
          .doc-verifier__metric-sub(v-if='blockSubDisplay') {{ blockSubDisplay }}

  BaseBanner.no-print(v-if='errorMessage', variant='neg')
    template(#icon)
      q-icon(name='error', size='18px')
    | {{ errorMessage }}

  BaseCard.doc-verifier__upload.no-print(v-if='reports.length === 0')
    FileUploader(
      :model-value='selectedFiles',
      multiple,
      accept='.pdf,.coopsig,.zip',
      :disabled='verifying',
      :title='$t("documentVerifier.upload.title")',
      :hint='$t("documentVerifier.upload.hint")',
      @update:model-value='onFilesSelected',
      @error='onUploadError'
    )
    .doc-verifier__progress(v-if='verifying')
      q-spinner(color='primary', size='20px')
      span.t-sm.t-muted {{ $t('documentVerifier.upload.checking') }}

  .doc-verifier__results(v-else)
    .doc-verifier__results-bar.no-print
      .doc-verifier__summary
        template(v-if='reports.length > 1')
          | {{ $t('documentVerifier.report.packageSummary', { count: reports.length }) }}
      .doc-verifier__actions
        BaseButton(variant='secondary', size='sm', @click='printReports')
          template(#icon-left)
            q-icon(name='print', size='16px')
          | {{ $t('documentVerifier.report.printLabel') }}
        BaseButton(variant='primary', size='sm', @click='resetVerification')
          template(#icon-left)
            q-icon(name='refresh', size='16px')
          | {{ $t('documentVerifier.report.newCheckLabel') }}

    DocumentVerificationReport(
      v-for='(report, idx) in reports',
      :key='`${report.name}-${idx}`',
      :report='report'
    )
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseCard,
  PageHint,
  useFirstLoad,
  type BaseBadgeVariant,
} from '@coopenomics/ui-kit';
import { FileUploader, type FileUploaderError } from 'src/shared/ui/domain';
import { t, uiLocale } from 'src/shared/i18n';
import { useLiveReload } from 'src/shared/lib/realtime';
import { parseUploadedFiles, type DocumentVerification } from 'src/shared/lib/document-verifier';
import {
  documentVerifierApi,
  formatParseError,
  verifyDocument,
  type IPermissionIndexStatusOutput,
} from 'src/features/DocumentVerifier';
import DocumentVerificationReport from './DocumentVerificationReport.vue';

const indexStatus = ref<IPermissionIndexStatusOutput | null>(null);
const indexStatusLoading = ref(true);
const indexStatusFailed = ref(false);
const indexFirstLoad = useFirstLoad(indexStatusLoading);

const selectedFiles = ref<File[]>([]);
const verifying = ref(false);
const errorMessage = ref<string | null>(null);
const reports = ref<DocumentVerification[]>([]);

function formatNumber(value: number): string {
  return new Intl.NumberFormat(uiLocale()).format(value);
}

function formatBlockTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(uiLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

async function loadIndexStatus(): Promise<void> {
  try {
    indexStatus.value = await documentVerifierApi.getPermissionIndexStatus();
    indexStatusFailed.value = false;
  } catch {
    indexStatusFailed.value = true;
  } finally {
    indexStatusLoading.value = false;
  }
}

const indexStatusView = computed((): { label: string; variant: BaseBadgeVariant } => {
  if (indexFirstLoad.value) {
    return { label: t('documentVerifier.indexStatus.loading'), variant: 'neutral' };
  }
  if (indexStatusFailed.value || !indexStatus.value) {
    return { label: t('documentVerifier.indexStatus.offline'), variant: 'neg' };
  }
  switch (indexStatus.value.status) {
    case Zeus.PermissionIndexSyncStatus.SYNCED:
      return { label: t('documentVerifier.indexStatus.synced'), variant: 'pos' };
    case Zeus.PermissionIndexSyncStatus.LAGGING:
      return { label: t('documentVerifier.indexStatus.lagging'), variant: 'warn' };
    default:
      return { label: t('documentVerifier.indexStatus.offline'), variant: 'neg' };
  }
});

const indexStatusSubtitle = computed((): string => {
  if (indexFirstLoad.value) {
    return t('documentVerifier.indexStatus.subtitleSynced');
  }
  if (indexStatusFailed.value || !indexStatus.value) {
    return t('documentVerifier.indexStatus.subtitleOffline');
  }
  if (indexStatus.value.status === Zeus.PermissionIndexSyncStatus.LAGGING) {
    return t('documentVerifier.indexStatus.subtitleLagging');
  }
  if (indexStatus.value.status === Zeus.PermissionIndexSyncStatus.OFFLINE) {
    return t('documentVerifier.indexStatus.subtitleOffline');
  }
  return t('documentVerifier.indexStatus.subtitleSynced');
});

const accountsDisplay = computed((): string =>
  indexStatus.value && !indexStatusFailed.value ? formatNumber(indexStatus.value.indexed_accounts_count) : '—'
);

const recordsDisplay = computed((): string =>
  indexStatus.value && !indexStatusFailed.value ? formatNumber(indexStatus.value.total_records_count) : '—'
);

const blockDisplay = computed((): string => {
  if (!indexStatus.value || indexStatusFailed.value || !indexStatus.value.current_block) return '—';
  return `#${formatNumber(indexStatus.value.current_block)}`;
});

const blockSubDisplay = computed((): string => {
  const s = indexStatus.value;
  if (!s || indexStatusFailed.value) return '';
  if (s.status === Zeus.PermissionIndexSyncStatus.LAGGING && s.stream_lag != null) {
    return t('documentVerifier.indexStatus.lagHint', { lag: formatNumber(s.stream_lag) });
  }
  return formatBlockTime(s.current_block_time);
});

function onUploadError(err: FileUploaderError): void {
  errorMessage.value = err.message;
}

function detectPartialSingleFileError(files: File[]): string | null {
  if (files.length !== 1) return null;
  const name = files[0].name;
  if (/\.pdf$/i.test(name)) return t('documentVerifier.errors.missingSig');
  if (/\.coopsig$/i.test(name)) return t('documentVerifier.errors.missingPdf');
  return null;
}

async function onFilesSelected(value: File | File[] | null): Promise<void> {
  const files = value == null ? [] : Array.isArray(value) ? value : [value];
  selectedFiles.value = files;
  errorMessage.value = null;

  if (files.length === 0) return;

  const partialError = detectPartialSingleFileError(files);
  if (partialError) {
    errorMessage.value = partialError;
    return;
  }

  verifying.value = true;
  try {
    const parsed = await parseUploadedFiles(files);
    const verified: DocumentVerification[] = [];
    for (const doc of parsed.documents) {
      verified.push(await verifyDocument(doc));
    }
    reports.value = verified;
  } catch (error) {
    errorMessage.value = formatParseError(error);
    reports.value = [];
  } finally {
    verifying.value = false;
  }
}

function resetVerification(): void {
  selectedFiles.value = [];
  reports.value = [];
  errorMessage.value = null;
}

function printReports(): void {
  if (typeof window !== 'undefined') {
    window.print();
  }
}

useLiveReload([{ code: 'core', table: 'permission_history' }], loadIndexStatus);

onMounted(() => {
  void loadIndexStatus();
});

defineExpose({
  refreshStatus: loadIndexStatus,
});
</script>

<style lang="scss" scoped>
.doc-verifier {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.doc-verifier__metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-top: 1px solid var(--p-line);
  margin-top: var(--p-1);
}

.doc-verifier__metric {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
  padding: var(--p-4) var(--p-5) var(--p-1) 0;
  border-right: 1px solid var(--p-line);
  min-width: 0;
}

.doc-verifier__metric:not(:first-child) {
  padding-left: var(--p-5);
}

.doc-verifier__metric:last-child {
  border-right: none;
  padding-right: 0;
}

.doc-verifier__metric-label {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.doc-verifier__metric-val {
  font-size: var(--p-fs-h2);
  line-height: var(--p-lh-h2);
  font-weight: 600;
  color: var(--p-ink);
  font-variant-numeric: tabular-nums;
}

.doc-verifier__metric-sub {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
}

.doc-verifier__metric-skel {
  height: var(--p-lh-h2);
}

.doc-verifier__progress {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  margin-top: var(--p-4);
}

.doc-verifier__results {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.doc-verifier__results-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-3);
}

.doc-verifier__actions {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

.doc-verifier__summary {
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  color: var(--p-ink-2);
}

@media (max-width: 680px) {
  .doc-verifier__metrics {
    grid-template-columns: 1fr;
  }

  .doc-verifier__metric {
    border-right: none;
    border-bottom: 1px solid var(--p-line);
    padding: var(--p-3) 0;
  }

  .doc-verifier__metric:not(:first-child) {
    padding-left: 0;
  }

  .doc-verifier__metric:last-child {
    border-bottom: none;
    padding-bottom: 0;
  }

  .doc-verifier__results-bar {
    flex-direction: column;
    align-items: stretch;
  }

  .doc-verifier__actions {
    flex-wrap: wrap;
  }
}

@media print {
  .no-print {
    display: none !important;
  }
}
</style>
