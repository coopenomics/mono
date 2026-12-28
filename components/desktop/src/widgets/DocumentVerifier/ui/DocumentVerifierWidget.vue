<template lang="pug">
.doc-verifier
  //- Зона 1: строка состояния локального индекса ключей и действия при готовом отчёте
  .doc-verifier__topbar.no-print
    .doc-verifier__status
      span.doc-verifier__status-label {{ $t('documentVerifier.indexStatus.label') }}
      BaseBadge(:variant='indexStatusView.variant') {{ indexStatusView.label }}
      span.doc-verifier__status-meta(v-if='indexStatusMeta') {{ indexStatusMeta }}

    .doc-verifier__actions(v-if='reports.length > 0')
      BaseButton(variant='secondary', size='sm', @click='printReports')
        template(#icon-left)
          q-icon(name='print', size='16px')
        | {{ $t('documentVerifier.report.printLabel') }}
      BaseButton(variant='primary', size='sm', @click='resetVerification')
        template(#icon-left)
          q-icon(name='refresh', size='16px')
        | {{ $t('documentVerifier.report.newCheckLabel') }}

  //- Зона 2: единая карточка-подсказка о локальной проверке без передачи файлов на сервер
  .banner.banner--info.no-print
    q-icon.banner__icon(name='verified_user', size='20px')
    .banner__body {{ $t('documentVerifier.bannerText') }}

  //- Зона 3: ошибка формата/разбора файлов
  .banner.banner--neg.no-print(v-if='errorMessage')
    q-icon.banner__icon(name='error', size='20px')
    .banner__body {{ errorMessage }}

  //- Зона 4: загрузка файлов (скрывается при печати и когда отчёт уже сформирован)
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

  //- Зона 5: результаты проверки по каждому документу
  .doc-verifier__results(v-else)
    .doc-verifier__summary(v-if='reports.length > 1')
      | {{ $t('documentVerifier.report.packageSummary', { count: reports.length }) }}
    DocumentVerificationReport(
      v-for='(report, idx) in reports',
      :key='`${report.name}-${idx}`',
      :report='report'
    )
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { BaseBadge, BaseButton, BaseCard, type BaseBadgeVariant } from '@coopenomics/ui-kit';
import { FileUploader, type FileUploaderError } from 'src/shared/ui/domain';
import { t } from 'src/shared/i18n';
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

const selectedFiles = ref<File[]>([]);
const verifying = ref(false);
const errorMessage = ref<string | null>(null);
const reports = ref<DocumentVerification[]>([]);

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
  if (indexStatusLoading.value) {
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

const indexStatusMeta = computed((): string => {
  if (indexStatusLoading.value) return '';
  if (indexStatusFailed.value || !indexStatus.value) {
    return t('documentVerifier.indexStatus.metaOffline');
  }
  const s = indexStatus.value;
  if (s.status === Zeus.PermissionIndexSyncStatus.LAGGING && s.stream_lag != null) {
    return t('documentVerifier.indexStatus.metaLag', {
      accounts: s.indexed_accounts_count,
      lag: s.stream_lag,
    });
  }
  return t('documentVerifier.indexStatus.meta', {
    accounts: s.indexed_accounts_count,
    records: s.total_records_count,
    block: s.current_block,
  });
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

.doc-verifier__topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-3);
}

.doc-verifier__status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2);
}

.doc-verifier__status-label {
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  color: var(--p-ink);
}

.doc-verifier__status-meta {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
}

.doc-verifier__actions {
  display: flex;
  align-items: center;
  gap: var(--p-2);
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

.doc-verifier__summary {
  font-size: var(--p-fs-body-sm);
  font-weight: 500;
  color: var(--p-ink-2);
}

@media (max-width: 600px) {
  .doc-verifier__topbar {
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
