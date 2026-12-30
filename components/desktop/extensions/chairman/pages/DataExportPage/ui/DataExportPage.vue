<template lang="pug">
.data-export-page
  //- Зона 1: закрываемая подсказка по назначению раздела и сроку хранения (24 часа).
  PageHint(storage-key='chairman:data-export:hint-dismissed')
    | {{ $t('chairman.dataExportPage.hint') }}

  //- Зона 2: показатели готовности (только WalletCard в .wallet-grid, symbol='').
  .wallet-grid.data-export-page__metrics
    WalletCard(
      program='wallet'
      icon='verified_user'
      :title='$t("chairman.dataExportPage.metric.verificationTitle")'
      :subtitle='verificationSubtitle'
      :balance='verificationValue'
      symbol=''
      :loading='loadingConfig'
    )
    WalletCard(
      program='blagorost'
      icon='folder_zip'
      :title='$t("chairman.dataExportPage.metric.readyTitle")'
      :subtitle='$t("chairman.dataExportPage.metric.readySubtitle")'
      :balance='String(readyCount)'
      symbol=''
      :loading='firstLoad'
    )
    WalletCard(
      program='generator'
      icon='history'
      :title='$t("chairman.dataExportPage.metric.totalTitle")'
      :subtitle='$t("chairman.dataExportPage.metric.totalSubtitle")'
      :balance='String(totalJobsCount)'
      symbol=''
      :loading='firstLoad'
    )

  //- Предупреждение, если у председателя нет доступного канала 2FA.
  BaseBanner(
    v-if='exportConfig && !exportConfig.verificationAvailable'
    variant='warn'
  )
    .data-export-page__banner-row
      span {{ $t('chairman.dataExportPage.verificationUnavailableBanner') }}
      BaseButton(
        variant='secondary'
        size='sm'
        @click='goToProfileSecurity'
      ) {{ $t('chairman.dataExportPage.goToSecurityAction') }}

  //- Зона 3: история экспортов (BaseTable напрямую на странице, клик по строке открывает DetailsDrawer).
  BaseTable(
    v-if='firstLoad || jobs.length > 0'
    :columns='columns'
    :rows='jobs'
    row-key='id'
    :loading='firstLoad'
    :clickable-rows='true'
    min-width='1040px'
    @row-click='openDrawer'
  )
    template(#cell-createdAt='{ row }')
      span.t-mono-sm {{ formatDate(row.createdAt) }}

    template(#cell-sections='{ row }')
      .export-history__sections
        .export-history__sections-title {{ formatSectionsSummary(row.sections) }}
        .export-history__sections-meta.t-sm.t-muted(v-if='row.summary')
          | {{ $t('chairman.dataExportPage.history.countsLine', { rows: row.summary.totalRows, pdfs: row.summary.pdfCount }) }}

    template(#cell-tableFormat='{ row }')
      span.t-mono-sm {{ formatLabel(row.tableFormat) }}

    template(#cell-status='{ row }')
      .export-history__status
        BaseBadge(:variant='statusMeta(row.status).variant') {{ statusMeta(row.status).label }}
        .export-history__status-note.t-sm.t-muted(v-if='row.status === Zeus.DataExportJobStatus.RUNNING')
          | {{ row.progressPercent }}% · {{ row.progressMessage || '' }}
        .export-history__status-note.t-sm.t-muted(v-else-if='row.status === Zeus.DataExportJobStatus.FAILED && row.errorMessage')
          | {{ row.errorMessage }}

    template(#cell-sizeBytes='{ row }')
      span.t-mono-sm {{ row.sizeBytes ? formatSize(row.sizeBytes) : '—' }}

    template(#cell-expiresAt='{ row }')
      span.t-mono-sm {{ row.expiresAt && row.status === Zeus.DataExportJobStatus.READY ? formatDate(row.expiresAt) : '—' }}

    template(#cell-actions='{ row }')
      .export-history__actions(@click.stop)
        BaseButton(
          v-if='row.status === Zeus.DataExportJobStatus.READY'
          variant='secondary'
          size='sm'
          :loading='downloadingJobId === row.id'
          @click='onDownload(row)'
        )
          template(#icon-left)
            q-icon(name='download', size='15px')
          | {{ $t('chairman.dataExportPage.action.download') }}
        BaseButton(
          v-if='row.status === Zeus.DataExportJobStatus.READY'
          variant='danger'
          size='sm'
          :loading='deletingJobId === row.id'
          @click='onDelete(row)'
        ) {{ $t('chairman.dataExportPage.action.deleteShort') }}

  EmptyState(
    v-else
    :title='$t("chairman.dataExportPage.history.emptyTitle")'
    :body='$t("chairman.dataExportPage.history.emptyBody")'
  )
    template(#icon)
      q-icon(name='folder_zip', size='44px')
    template(#action)
      BaseButton(
        variant='primary'
        :disabled='!canOpenBuilder'
        @click='openBuilderDialog'
      )
        template(#icon-left)
          q-icon(name='download', size='16px')
        | {{ $t('chairman.dataExportPage.headerAction') }}

  DataExportBuilderDialog(
    v-model='builderDialogOpen'
    :attachments-available='attachmentsAvailable'
    :submitting='requestingChallenge'
    :section-label='sectionLabel'
    @submit='onRequestExport'
  )

  DataExportConfirmDialog(
    v-model='confirmDialogOpen'
    :challenge='activeChallenge'
    :sections-count='pendingSummary.sectionsCount'
    :format-label='pendingSummary.formatLabel'
    :submitting='confirmingExport'
    :resending='resendingCode'
    :error-text='confirmError'
    @confirm='onConfirmCode'
    @resend='onResendCode'
  )

  DataExportJobDrawer(
    :job='selectedJob'
    :downloading='Boolean(selectedJob && downloadingJobId === selectedJob.id)'
    :deleting='Boolean(selectedJob && deletingJobId === selectedJob.id)'
    :status-meta-fn='statusMeta'
    :section-label='sectionLabel'
    :format-label='formatLabel'
    :verification-label='verificationLabel'
    :format-size='formatSize'
    :format-date='formatDate'
    @close='selectedJobId = null'
    @download='onDownload'
    @delete='onDelete'
  )
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseTable,
  EmptyState,
  PageHint,
  type BaseTableColumn,
} from '@coopenomics/ui-kit';
import { WalletCard } from 'src/shared/ui/domain';
import { Zeus } from '@coopenomics/sdk';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { extractErrorCodes, extractGraphQLErrorMessages } from 'src/shared/api/errors';
import { env } from 'src/shared/config';
import { useHeaderActions } from 'src/shared/hooks';
import { useConfirm, useFirstLoad } from 'src/shared/lib/composables';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useSystemStore } from 'src/entities/System/model';
import { t } from 'app/extensions/chairman/i18n';
import {
  api as dataExportApi,
  type IDataExportChallenge,
  type IDataExportConfig,
  type IDataExportJob,
} from 'app/extensions/chairman/entities/DataExport';
import DataExportBuilderDialog, { type IDataExportBuilderPayload } from './DataExportBuilderDialog.vue';
import DataExportConfirmDialog from './DataExportConfirmDialog.vue';
import DataExportHeaderAction from './DataExportHeaderAction.vue';
import DataExportJobDrawer from './DataExportJobDrawer.vue';

const ALL_SECTIONS_COUNT = Object.values(Zeus.DataExportSection).length;

const router = useRouter();
const systemStore = useSystemStore();
const { confirm } = useConfirm();
const { registerAction } = useHeaderActions();

const loadingConfig = ref(true);
const loadingJobs = ref(true);
const firstLoad = useFirstLoad(loadingJobs);

const exportConfig = ref<IDataExportConfig | null>(null);
const jobs = ref<IDataExportJob[]>([]);
const totalJobsCount = ref(0);
const selectedJobId = ref<string | null>(null);

const builderDialogOpen = ref(false);
const requestingChallenge = ref(false);
const confirmDialogOpen = ref(false);
const activeChallenge = ref<IDataExportChallenge | null>(null);
const pendingSummary = ref({ sectionsCount: 0, formatLabel: '' });
const confirmingExport = ref(false);
const resendingCode = ref(false);
const confirmError = ref('');

const downloadingJobId = ref<string | null>(null);
const deletingJobId = ref<string | null>(null);

const selectedJob = computed(
  () => jobs.value.find((item) => item.id === selectedJobId.value) ?? null,
);

const readyCount = computed(
  () => jobs.value.filter((item) => item.status === Zeus.DataExportJobStatus.READY).length,
);

const attachmentsAvailable = computed(() => Boolean(exportConfig.value?.attachmentsAvailable));

const canOpenBuilder = computed(() => Boolean(exportConfig.value?.verificationAvailable));

const verificationValue = computed(() => {
  if (!exportConfig.value?.verificationAvailable || !exportConfig.value.verificationMethod) {
    return t('chairman.dataExportPage.metric.verificationMissing');
  }
  return verificationLabel(exportConfig.value.verificationMethod);
});

const verificationSubtitle = computed(() => {
  if (!exportConfig.value?.verificationAvailable) {
    return t('chairman.dataExportPage.metric.verificationSetupHint');
  }
  if (exportConfig.value.verificationMethod === Zeus.DataExportChallengeMethod.EMAIL && exportConfig.value.maskedEmail) {
    return exportConfig.value.maskedEmail;
  }
  return t('chairman.dataExportPage.metric.verificationTotpHint');
});

const columns = computed<BaseTableColumn<IDataExportJob>[]>(() => [
  { key: 'createdAt', label: t('chairman.dataExportPage.column.createdAt'), width: '140px', nowrap: true },
  { key: 'sections', label: t('chairman.dataExportPage.column.sections') },
  { key: 'tableFormat', label: t('chairman.dataExportPage.column.format'), width: '105px', nowrap: true },
  { key: 'status', label: t('chairman.dataExportPage.column.status'), width: '130px', nowrap: true },
  { key: 'sizeBytes', label: t('chairman.dataExportPage.column.size'), width: '90px', numeric: true, nowrap: true },
  { key: 'expiresAt', label: t('chairman.dataExportPage.column.expiresAt'), width: '140px', nowrap: true },
  { key: 'actions', label: t('chairman.dataExportPage.column.actions'), width: '220px', align: 'right', nowrap: true },
]);

function openBuilderDialog(): void {
  if (!canOpenBuilder.value) return;
  builderDialogOpen.value = true;
}

function syncHeaderAction(): void {
  registerAction({
    id: 'chairman-data-export-start',
    component: DataExportHeaderAction,
    props: {
      disabled: !canOpenBuilder.value,
      onOpen: openBuilderDialog,
    },
    order: 1,
  });
}

watch(canOpenBuilder, () => {
  syncHeaderAction();
});

function sectionLabel(section: Zeus.DataExportSection): string {
  return t(`chairman.dataExportPage.section.${section}` as never);
}

function formatLabel(format: Zeus.DataExportTableFormat): string {
  return format === Zeus.DataExportTableFormat.XLSX
    ? t('chairman.dataExportPage.format.xlsx')
    : t('chairman.dataExportPage.format.csv');
}

function verificationLabel(method: Zeus.DataExportChallengeMethod): string {
  return method === Zeus.DataExportChallengeMethod.TOTP
    ? t('chairman.dataExportPage.verification.totp')
    : t('chairman.dataExportPage.verification.email');
}

function statusMeta(status: Zeus.DataExportJobStatus): { label: string; variant: 'pos' | 'neg' | 'warn' | 'info' | 'neutral' } {
  switch (status) {
    case Zeus.DataExportJobStatus.READY:
      return { label: t('chairman.dataExportPage.status.ready'), variant: 'pos' };
    case Zeus.DataExportJobStatus.RUNNING:
      return { label: t('chairman.dataExportPage.status.running'), variant: 'info' };
    case Zeus.DataExportJobStatus.QUEUED:
      return { label: t('chairman.dataExportPage.status.queued'), variant: 'warn' };
    case Zeus.DataExportJobStatus.FAILED:
      return { label: t('chairman.dataExportPage.status.failed'), variant: 'neg' };
    case Zeus.DataExportJobStatus.EXPIRED:
      return { label: t('chairman.dataExportPage.status.expired'), variant: 'neutral' };
    case Zeus.DataExportJobStatus.DELETED:
      return { label: t('chairman.dataExportPage.status.deleted'), variant: 'neutral' };
  }
}

function formatSectionsSummary(sections: Zeus.DataExportSection[]): string {
  if (sections.length === ALL_SECTIONS_COUNT) {
    return t('chairman.dataExportPage.history.allSections');
  }
  const labels = sections.map(sectionLabel);
  if (labels.length <= 2) return labels.join(', ');
  return `${labels.slice(0, 2).join(', ')} +${labels.length - 2}`;
}

function formatSize(rawBytes: string | null | undefined): string {
  const bytes = Number(rawBytes ?? 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = [
    t('chairman.dataExportPage.sizeUnits.b'),
    t('chairman.dataExportPage.sizeUnits.kb'),
    t('chairman.dataExportPage.sizeUnits.mb'),
    t('chairman.dataExportPage.sizeUnits.gb'),
  ];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

function formatDate(raw: unknown): string {
  if (!raw) return '—';
  const date = raw instanceof Date ? raw : new Date(String(raw));
  if (Number.isNaN(date.getTime())) return '—';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${hh}:${min}`;
}

async function loadConfig(): Promise<void> {
  try {
    loadingConfig.value = true;
    exportConfig.value = await dataExportApi.loadConfig();
  } catch (e) {
    FailAlert(e);
  } finally {
    loadingConfig.value = false;
  }
}

async function loadJobs(silent = false): Promise<void> {
  try {
    if (!silent) loadingJobs.value = true;
    const page = await dataExportApi.loadJobs({
      options: { page: 1, limit: 25, sortOrder: 'DESC' },
    });
    jobs.value = page.items;
    totalJobsCount.value = page.totalCount;
  } catch (e) {
    if (!silent) FailAlert(e);
  } finally {
    loadingJobs.value = false;
  }
}

useLiveReload([{ code: 'core', table: 'data_export_jobs' }], () => loadJobs(true));

onMounted(async () => {
  syncHeaderAction();
  await Promise.all([loadConfig(), loadJobs()]);
});

function goToProfileSecurity(): void {
  const coopname = systemStore.info?.coopname;
  if (!coopname) return;
  void router.push({ name: 'user-settings', params: { coopname } });
}

function openDrawer(job: IDataExportJob): void {
  selectedJobId.value = job.id;
}

async function onRequestExport(payload: IDataExportBuilderPayload): Promise<void> {
  if (!canOpenBuilder.value || requestingChallenge.value) return;
  confirmError.value = '';
  try {
    requestingChallenge.value = true;
    const challenge = await dataExportApi.requestChallenge({
      sections: payload.sections,
      tableFormat: payload.tableFormat,
      includeDocumentFiles: payload.includeDocumentFiles,
      includeAttachments: payload.includeAttachments,
      dateFrom: payload.dateFrom,
      dateTo: payload.dateTo,
    });
    pendingSummary.value = {
      sectionsCount: payload.sections.length,
      formatLabel: formatLabel(payload.tableFormat),
    };
    activeChallenge.value = challenge;
    builderDialogOpen.value = false;
    confirmDialogOpen.value = true;
  } catch (e) {
    FailAlert(e);
  } finally {
    requestingChallenge.value = false;
  }
}

async function onResendCode(): Promise<void> {
  if (!activeChallenge.value || resendingCode.value) return;
  confirmError.value = '';
  try {
    resendingCode.value = true;
    activeChallenge.value = await dataExportApi.resendChallengeCode({
      challengeToken: activeChallenge.value.challengeToken,
    });
    SuccessAlert(t('chairman.dataExportPage.confirmDialog.resendSuccess'));
  } catch (e) {
    const codes = extractErrorCodes(e);
    if (
      codes.includes('DATA_EXPORT_CHALLENGE_EXPIRED') ||
      codes.includes('DATA_EXPORT_CHALLENGE_RESEND_LIMIT')
    ) {
      confirmDialogOpen.value = false;
      activeChallenge.value = null;
    }
    FailAlert(e);
  } finally {
    resendingCode.value = false;
  }
}

async function onConfirmCode(verificationCode: string): Promise<void> {
  if (!activeChallenge.value || confirmingExport.value) return;
  confirmError.value = '';
  try {
    confirmingExport.value = true;
    await dataExportApi.confirmExport({
      challengeToken: activeChallenge.value.challengeToken,
      verificationCode,
    });
    confirmDialogOpen.value = false;
    activeChallenge.value = null;
    SuccessAlert(t('chairman.dataExportPage.confirmDialog.startedSuccess'));
    await loadJobs(true);
  } catch (e: unknown) {
    const codes = extractErrorCodes(e);
    if (
      codes.includes('DATA_EXPORT_CHALLENGE_TOO_MANY_ATTEMPTS') ||
      codes.includes('DATA_EXPORT_CHALLENGE_EXPIRED')
    ) {
      confirmDialogOpen.value = false;
      activeChallenge.value = null;
      FailAlert(e);
      return;
    }
    confirmError.value =
      extractGraphQLErrorMessages(e) || t('chairman.dataExportPage.confirmDialog.invalidCode');
  } finally {
    confirmingExport.value = false;
  }
}

function resolveDownloadUrl(downloadPath: string, fallbackUrl: string): string {
  const base = (env.BACKEND_URL || '').replace(/\/+$/, '');
  if (base) return `${base}${downloadPath}`;
  return fallbackUrl;
}

async function onDownload(job: IDataExportJob): Promise<void> {
  if (downloadingJobId.value) return;
  try {
    downloadingJobId.value = job.id;
    const token = await dataExportApi.issueDownloadToken(job.id);
    const url = resolveDownloadUrl(token.downloadPath, token.downloadUrl);
    if (typeof document !== 'undefined') {
      const link = document.createElement('a');
      link.href = url;
      link.rel = 'noopener noreferrer';
      link.download = job.fileName ?? 'export.zip';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
    SuccessAlert(t('chairman.dataExportPage.downloadStarted'));
  } catch (e) {
    FailAlert(e);
  } finally {
    downloadingJobId.value = null;
  }
}

async function onDelete(job: IDataExportJob): Promise<void> {
  if (deletingJobId.value) return;
  const approved = await confirm({
    title: t('chairman.dataExportPage.deleteConfirm.title'),
    message: t('chairman.dataExportPage.deleteConfirm.message'),
    confirmLabel: t('chairman.dataExportPage.action.deleteFile'),
    danger: true,
  });
  if (!approved) return;

  try {
    deletingJobId.value = job.id;
    await dataExportApi.deleteJob(job.id);
    SuccessAlert(t('chairman.dataExportPage.deleteSuccess'));
    await loadJobs(true);
  } catch (e) {
    FailAlert(e);
  } finally {
    deletingJobId.value = null;
  }
}
</script>

<style scoped lang="scss">
.data-export-page {
  width: 100%;
  min-height: 100%;
  background: var(--p-canvas);
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
  padding: var(--p-6);

  @media (max-width: 768px) {
    padding: var(--p-4);
  }
}

.data-export-page__metrics {
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
}

.data-export-page__banner-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-3);
}

.export-history__sections {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
  overflow-wrap: break-word;
  word-break: normal;
}

.export-history__sections-title {
  font-weight: 500;
  color: var(--p-ink);
  overflow-wrap: break-word;
  word-break: normal;
}

.export-history__sections-meta {
  overflow-wrap: break-word;
  word-break: normal;
}

.export-history__status {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--p-1);
}

.export-history__status-note {
  white-space: normal;
}

.export-history__actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--p-2);

  @media (max-width: 600px) {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
}
</style>
