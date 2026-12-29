<template lang="pug">
q-page.sberpoll-page
  .sberpoll-page__content
    PageHint(storage-key='chairman:sberpoll-settings:banner-dismissed')
      | {{ $t('chairman.sberpollPage.hint') }}

    //- Предупреждения безопасности и срока сертификата
    BaseBanner(v-if='status?.hasExcessiveScopes', variant='neg')
      | {{ $t('chairman.sberpollPage.excessiveScopesWarning') }}

    BaseBanner(v-if='certBannerVariant', :variant='certBannerVariant')
      | {{ certBannerText }}

    BaseBanner(v-if='status?.lastErrorCode', variant='warn')
      | {{ $t('chairman.sberpollPage.lastErrorBanner', { code: status.lastErrorCode, date: formatDateTime(status.lastErrorAt) }) }}

    //- Показатели состояния робота (строго WalletCard в .wallet-grid)
    .wallet-grid
      WalletCard(
        program='wallet',
        icon='account_balance',
        :title='$t("chairman.sberpollPage.metric.connectionTitle")',
        :subtitle='connectionSubtitle',
        :balance='status?.configured ? $t("chairman.sberpollPage.metric.connected") : $t("chairman.sberpollPage.metric.notConfigured")',
        symbol='',
        :balance-label='envLabel',
        :loading='firstLoad'
      )
      WalletCard(
        program='blagorost',
        icon='verified_user',
        :title='$t("chairman.sberpollPage.metric.certificateTitle")',
        :subtitle='status?.certificateSubjectCn || $t("chairman.sberpollPage.metric.certificateMissingSub")',
        :balance='status?.p12ExpiresAt ? formatDate(status.p12ExpiresAt) : $t("chairman.sberpollPage.metric.certificateMissing")',
        symbol='',
        :balance-label='$t("chairman.sberpollPage.metric.certificateLabel")',
        :loading='firstLoad'
      )
      WalletCard(
        program='generator',
        icon='sync',
        :title='$t("chairman.sberpollPage.metric.lastSyncTitle")',
        :subtitle='lastNightlySubtitle',
        :balance='status?.lastSuccessAt ? formatDateTime(status.lastSuccessAt) : $t("chairman.sberpollPage.metric.never")',
        symbol='',
        :balance-label='$t("chairman.sberpollPage.metric.pollInterval", { minutes: status?.pollIntervalMinutes ?? 5 })',
        :loading='firstLoad'
      )
      WalletCard(
        program='wallet',
        icon='receipt_long',
        clickable,
        :title='$t("chairman.sberpollPage.metric.unmatchedTitle")',
        :subtitle='$t("chairman.sberpollPage.metric.unmatchedSub")',
        :balance='String(status?.openUnmatchedCount ?? 0)',
        symbol='',
        :balance-label='$t("chairman.sberpollPage.metric.openCountLabel")',
        :loading='firstLoad',
        @click='openUnmatched'
      )

    //- Секция 1: Подключение и ключи Sber API (Read-Only)
    BaseCard.sberpoll-section
      .sberpoll-section__head
        .sberpoll-section__title {{ $t('chairman.sberpollPage.credentialsSectionTitle') }}
        .sberpoll-section__sub {{ $t('chairman.sberpollPage.credentialsSectionSub') }}

      .sberpoll-row
        .sberpoll-row__label
          .sberpoll-row__name {{ $t('chairman.sberpollPage.envLabel') }}
          .sberpoll-row__hint {{ $t('chairman.sberpollPage.envHint') }}
        .sberpoll-row__control
          BaseSelect(v-model='form.env', :options='envOptions')

      .sberpoll-row
        .sberpoll-row__label
          .sberpoll-row__name {{ $t('chairman.sberpollPage.accountNumberLabel') }}
          .sberpoll-row__hint {{ $t('chairman.sberpollPage.accountNumberHint') }}
        .sberpoll-row__control
          BaseInput(
            v-model='form.accountNumber',
            mono,
            :placeholder='$t("chairman.sberpollPage.accountNumberPlaceholder")'
          )

      .sberpoll-row
        .sberpoll-row__label
          .sberpoll-row__name {{ $t('chairman.sberpollPage.pollIntervalLabel') }}
          .sberpoll-row__hint {{ $t('chairman.sberpollPage.pollIntervalHint') }}
        .sberpoll-row__control
          BaseInput(
            v-model.number='form.pollIntervalMinutes',
            type='number',
            :suffix='$t("chairman.sberpollPage.minutesSuffix")'
          )

      .sberpoll-row
        .sberpoll-row__label
          .row.items-center.q-gutter-xs
            span.sberpoll-row__name {{ $t('chairman.sberpollPage.clientIdLabel') }}
            BaseBadge(:variant='status?.hasClientId ? "pos" : "neutral"')
              | {{ status?.hasClientId ? $t('chairman.sberpollPage.secretSet') : $t('chairman.sberpollPage.secretUnset') }}
          .sberpoll-row__hint {{ $t('chairman.sberpollPage.clientIdHint') }}
        .sberpoll-row__control
          BaseInput(
            v-model='form.clientId',
            type='password',
            :placeholder='status?.hasClientId ? $t("chairman.sberpollPage.secretReplacePlaceholder") : $t("chairman.sberpollPage.secretEnterPlaceholder")'
          )

      .sberpoll-row
        .sberpoll-row__label
          .row.items-center.q-gutter-xs
            span.sberpoll-row__name {{ $t('chairman.sberpollPage.clientSecretLabel') }}
            BaseBadge(:variant='status?.hasClientSecret ? "pos" : "neutral"')
              | {{ status?.hasClientSecret ? $t('chairman.sberpollPage.secretSet') : $t('chairman.sberpollPage.secretUnset') }}
          .sberpoll-row__hint {{ secretRotationHint }}
        .sberpoll-row__control
          BaseInput(
            v-model='form.clientSecret',
            type='password',
            :placeholder='status?.hasClientSecret ? $t("chairman.sberpollPage.secretReplacePlaceholder") : $t("chairman.sberpollPage.secretEnterPlaceholder")'
          )

      .sberpoll-row
        .sberpoll-row__label
          .row.items-center.q-gutter-xs
            span.sberpoll-row__name {{ $t('chairman.sberpollPage.accessTokenLabel') }}
            BaseBadge(:variant='status?.hasAccessToken ? "pos" : "neutral"')
              | {{ status?.hasAccessToken ? $t('chairman.sberpollPage.secretSet') : $t('chairman.sberpollPage.secretUnset') }}
          .sberpoll-row__hint {{ $t('chairman.sberpollPage.accessTokenHint') }}
        .sberpoll-row__control
          BaseInput(
            v-model='form.accessToken',
            type='password',
            :placeholder='status?.hasAccessToken ? $t("chairman.sberpollPage.secretReplacePlaceholder") : $t("chairman.sberpollPage.secretEnterPlaceholder")'
          )

      .sberpoll-row
        .sberpoll-row__label
          .row.items-center.q-gutter-xs
            span.sberpoll-row__name {{ $t('chairman.sberpollPage.refreshTokenLabel') }}
            BaseBadge(:variant='status?.hasRefreshToken ? "pos" : "neutral"')
              | {{ status?.hasRefreshToken ? $t('chairman.sberpollPage.secretSet') : $t('chairman.sberpollPage.secretUnset') }}
          .sberpoll-row__hint {{ $t('chairman.sberpollPage.refreshTokenHint') }}
        .sberpoll-row__control
          BaseInput(
            v-model='form.refreshToken',
            type='password',
            :placeholder='status?.hasRefreshToken ? $t("chairman.sberpollPage.secretReplacePlaceholder") : $t("chairman.sberpollPage.secretEnterPlaceholder")'
          )

      .sberpoll-row
        .sberpoll-row__label
          .sberpoll-row__name {{ $t('chairman.sberpollPage.tokenScopeLabel') }}
          .sberpoll-row__hint {{ $t('chairman.sberpollPage.tokenScopeHint') }}
        .sberpoll-row__control
          BaseInput(
            v-model='form.tokenScope',
            mono,
            placeholder='openid GET_STATEMENT_ACCOUNT'
          )

      BaseBanner(v-if='testResult', :variant='testResult.ok ? "pos" : "neg"')
        template(v-if='testResult.ok')
          | {{ $t('chairman.sberpollPage.testOk', { account: testResult.accountNumber, count: testResult.transactionsSampleCount }) }}
        template(v-else)
          | {{ $t('chairman.sberpollPage.testFail', { code: testResult.errorCode || 'ERROR', message: testResult.message }) }}

      .sberpoll-section__actions
        BaseButton(
          variant='secondary',
          :loading='testing',
          :disabled='!status?.configured',
          @click='onTestConnection'
        ) {{ $t('chairman.sberpollPage.testBtn') }}
        BaseButton(
          variant='primary',
          :loading='saving',
          @click='onSaveCredentials'
        ) {{ $t('chairman.sberpollPage.saveBtn') }}

    //- Секция 2: Клиентский mTLS-сертификат .p12
    BaseCard.sberpoll-section
      .sberpoll-section__head
        .sberpoll-section__title {{ $t('chairman.sberpollPage.certificateSectionTitle') }}
        .sberpoll-section__sub {{ $t('chairman.sberpollPage.certificateSectionSub') }}

      .sberpoll-row
        .sberpoll-row__label
          .row.items-center.q-gutter-xs
            span.sberpoll-row__name {{ $t('chairman.sberpollPage.p12FileLabel') }}
            BaseBadge(:variant='status?.hasCertificate ? "pos" : "neutral"')
              | {{ status?.hasCertificate ? $t('chairman.sberpollPage.secretSet') : $t('chairman.sberpollPage.secretUnset') }}
          .sberpoll-row__hint {{ p12FileName || $t('chairman.sberpollPage.p12FileHint') }}
        .sberpoll-row__control.sberpoll-row__control--start
          input.sberpoll-file-input(
            ref='fileInputRef',
            type='file',
            accept='.p12,.pfx',
            @change='onSelectP12File'
          )
          BaseButton(variant='secondary', size='sm', @click='openFilePicker')
            q-icon(name='upload_file', size='16px')
            span.q-ml-xs {{ $t('chairman.sberpollPage.chooseP12Btn') }}

      .sberpoll-row
        .sberpoll-row__label
          .sberpoll-row__name {{ $t('chairman.sberpollPage.p12PassphraseLabel') }}
          .sberpoll-row__hint {{ $t('chairman.sberpollPage.p12PassphraseHint') }}
        .sberpoll-row__control.sberpoll-row__control--inline
          BaseInput(
            v-model='p12Passphrase',
            type='password',
            :placeholder='$t("chairman.sberpollPage.p12PassphrasePlaceholder")'
          )
          BaseButton(
            variant='secondary',
            :loading='uploadingCert',
            :disabled='!p12Base64 || !p12Passphrase',
            @click='onUploadCertificate'
          ) {{ $t('chairman.sberpollPage.uploadCertBtn') }}

    //- Секция 3: Ручная синхронизация выписки (включая сверку за историческую дату)
    BaseCard.sberpoll-section
      .sberpoll-section__head
        .sberpoll-section__title {{ $t('chairman.sberpollPage.syncSectionTitle') }}
        .sberpoll-section__sub {{ $t('chairman.sberpollPage.syncSectionSub') }}

      .sberpoll-row
        .sberpoll-row__label
          .sberpoll-row__name {{ $t('chairman.sberpollPage.statementDateLabel') }}
          .sberpoll-row__hint {{ $t('chairman.sberpollPage.statementDateHint') }}
        .sberpoll-row__control.sberpoll-row__control--inline
          BaseInput(
            v-model='syncStatementDate',
            type='date',
            clearable
          )
          BaseButton(
            variant='secondary',
            :loading='syncing',
            :disabled='!status?.configured',
            @click='onTriggerSync'
          )
            q-icon(name='sync', size='16px')
            span.q-ml-xs {{ $t('chairman.sberpollPage.syncBtn') }}

      BaseBanner(v-if='lastSyncResult', :variant='lastSyncResult.skipped ? "warn" : "pos"')
        | {{ formatSyncSummary(lastSyncResult) }}
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Zeus } from '@coopenomics/sdk';
import {
  BaseBadge,
  BaseBanner,
  BaseButton,
  BaseCard,
  BaseInput,
  BaseSelect,
} from '@coopenomics/ui-kit';
import type { BaseBannerVariant } from '@coopenomics/ui-kit';
import { PageHint, WalletCard } from 'src/shared/ui/domain';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useFirstLoad } from 'src/shared/lib/composables';
import {
  api as sberpollApi,
  type ISberpollStatus,
  type ISberpollSyncResult,
  type ISberpollTestConnectionResult,
} from 'src/entities/Sberpoll';
import { t } from '../../../i18n';

const route = useRoute();
const router = useRouter();

const loading = ref(false);
const firstLoad = useFirstLoad(loading);
const saving = ref(false);
const uploadingCert = ref(false);
const testing = ref(false);
const syncing = ref(false);

const status = ref<ISberpollStatus | null>(null);
const testResult = ref<ISberpollTestConnectionResult | null>(null);
const lastSyncResult = ref<ISberpollSyncResult | null>(null);

const fileInputRef = ref<HTMLInputElement | null>(null);
const p12FileName = ref('');
const p12Base64 = ref('');
const p12Passphrase = ref('');
const syncStatementDate = ref('');

const form = reactive({
  env: Zeus.SberEnvironment.SANDBOX as Zeus.SberEnvironment,
  accountNumber: '',
  pollIntervalMinutes: 5,
  clientId: '',
  clientSecret: '',
  accessToken: '',
  refreshToken: '',
  tokenScope: 'openid GET_STATEMENT_ACCOUNT',
});

const envOptions = computed(() => [
  { label: t('chairman.sberpollPage.envSandbox'), value: Zeus.SberEnvironment.SANDBOX },
  { label: t('chairman.sberpollPage.envProduction'), value: Zeus.SberEnvironment.PRODUCTION },
]);

const envLabel = computed(() =>
  status.value?.env === Zeus.SberEnvironment.PRODUCTION
    ? t('chairman.sberpollPage.envProduction')
    : t('chairman.sberpollPage.envSandbox'),
);

const connectionSubtitle = computed(() => {
  const acc = status.value?.accountNumber;
  if (!acc) return t('chairman.sberpollPage.metric.accountUnset');
  return t('chairman.sberpollPage.metric.accountMask', { last4: acc.slice(-4) });
});

const lastNightlySubtitle = computed(() => {
  if (!status.value?.lastFullReconcileDate) {
    return t('chairman.sberpollPage.metric.noNightlyYet');
  }
  return t('chairman.sberpollPage.metric.nightlyDate', { date: status.value.lastFullReconcileDate });
});

const secretRotationHint = computed(() => {
  if (!status.value?.clientSecretRotatedAt) {
    return t('chairman.sberpollPage.clientSecretHint');
  }
  return t('chairman.sberpollPage.clientSecretRotatedHint', {
    date: formatDate(status.value.clientSecretRotatedAt),
  });
});

const certBannerVariant = computed<BaseBannerVariant | null>(() => {
  const level = status.value?.certificateAlertLevel;
  if (level === Zeus.SberpollCertificateAlertLevel.EXPIRED || level === Zeus.SberpollCertificateAlertLevel.EXPIRING_7D) {
    return 'neg';
  }
  if (level === Zeus.SberpollCertificateAlertLevel.EXPIRING_30D) {
    return 'warn';
  }
  return null;
});

const certBannerText = computed(() => {
  const level = status.value?.certificateAlertLevel;
  const dateStr = formatDate(status.value?.p12ExpiresAt);
  if (level === Zeus.SberpollCertificateAlertLevel.EXPIRED) {
    return t('chairman.sberpollPage.certExpiredBanner', { date: dateStr });
  }
  if (level === Zeus.SberpollCertificateAlertLevel.EXPIRING_7D) {
    return t('chairman.sberpollPage.certExpiring7dBanner', { date: dateStr });
  }
  if (level === Zeus.SberpollCertificateAlertLevel.EXPIRING_30D) {
    return t('chairman.sberpollPage.certExpiring30dBanner', { date: dateStr });
  }
  return '';
});

function formatDate(val?: string | Date | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

function formatDateTime(val?: string | Date | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(d)} ${hh}:${min}`;
}

function formatSyncSummary(res: ISberpollSyncResult): string {
  if (res.skipped) return t('chairman.sberpollPage.syncSkipped');
  return t('chairman.sberpollPage.syncSummary', {
    seen: res.transactionsSeen,
    matched: res.matchedCount,
    unmatched: res.unmatchedCount,
    duplicates: res.duplicateCount,
  });
}

async function loadStatus(): Promise<void> {
  loading.value = true;
  try {
    const res = await sberpollApi.loadStatus();
    status.value = res;
    form.env = res.env;
    if (res.accountNumber) {
      form.accountNumber = res.accountNumber;
    }
    form.pollIntervalMinutes = res.pollIntervalMinutes || 5;
  } catch (err) {
    FailAlert(err);
  } finally {
    loading.value = false;
  }
}

useLiveReload(
  [
    { code: 'sberpoll', table: 'sberpoll_credentials' },
    { code: 'sberpoll', table: 'sberpoll_sync_state' },
    { code: 'sberpoll', table: 'sberpoll_unmatched_transactions' },
  ],
  loadStatus,
);

function openFilePicker(): void {
  fileInputRef.value?.click();
}

function onSelectP12File(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  p12FileName.value = file.name;
  const reader = new FileReader();
  reader.onload = () => {
    const raw = typeof reader.result === 'string' ? reader.result : '';
    const commaIdx = raw.indexOf(',');
    p12Base64.value = commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw;
  };
  reader.readAsDataURL(file);
}

async function onSaveCredentials(): Promise<void> {
  saving.value = true;
  try {
    const updated = await sberpollApi.configureCredentials({
      env: form.env,
      accountNumber: form.accountNumber.trim(),
      pollIntervalMinutes: Number(form.pollIntervalMinutes) || 5,
      ...(form.clientId.trim() ? { clientId: form.clientId.trim() } : {}),
      ...(form.clientSecret.trim() ? { clientSecret: form.clientSecret.trim() } : {}),
      ...(form.accessToken.trim() ? { accessToken: form.accessToken.trim() } : {}),
      ...(form.refreshToken.trim() ? { refreshToken: form.refreshToken.trim() } : {}),
      ...(form.tokenScope.trim() ? { tokenScope: form.tokenScope.trim() } : {}),
    });
    status.value = updated;
    form.clientId = '';
    form.clientSecret = '';
    form.accessToken = '';
    form.refreshToken = '';
    SuccessAlert(t('chairman.sberpollPage.savedSuccess'));
  } catch (err) {
    FailAlert(err);
  } finally {
    saving.value = false;
  }
}

async function onUploadCertificate(): Promise<void> {
  if (!p12Base64.value || !p12Passphrase.value) return;
  uploadingCert.value = true;
  try {
    status.value = await sberpollApi.uploadCertificate({
      p12Base64: p12Base64.value,
      passphrase: p12Passphrase.value,
    });
    p12Base64.value = '';
    p12Passphrase.value = '';
    p12FileName.value = '';
    SuccessAlert(t('chairman.sberpollPage.certUploadedSuccess'));
  } catch (err) {
    FailAlert(err);
  } finally {
    uploadingCert.value = false;
  }
}

async function onTestConnection(): Promise<void> {
  testing.value = true;
  testResult.value = null;
  try {
    testResult.value = await sberpollApi.testConnection();
  } catch (err) {
    FailAlert(err);
  } finally {
    testing.value = false;
  }
}

async function onTriggerSync(): Promise<void> {
  syncing.value = true;
  lastSyncResult.value = null;
  try {
    lastSyncResult.value = await sberpollApi.triggerSync(
      syncStatementDate.value ? { statementDate: syncStatementDate.value } : undefined,
    );
    await loadStatus();
  } catch (err) {
    FailAlert(err);
  } finally {
    syncing.value = false;
  }
}

function openUnmatched(): void {
  const coopname = route.params.coopname as string;
  void router.push({ name: 'cashier-sberpoll-unmatched', params: { coopname } });
}
</script>

<style scoped lang="scss">
.sberpoll-page {
  background: var(--p-canvas);
  min-height: 100%;
  display: flex;
  flex-direction: column;
}

.sberpoll-page__content {
  padding: var(--p-6);
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
  max-width: 1120px;
  width: 100%;
}

@media (max-width: 768px) {
  .sberpoll-page__content {
    padding: var(--p-4);
  }
}

.sberpoll-section {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.sberpoll-section__head {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.sberpoll-section__title {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
}

.sberpoll-section__sub {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.sberpoll-row {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) minmax(260px, 420px);
  gap: var(--p-4);
  align-items: start;
  padding-top: var(--p-3);
  border-top: 1px solid var(--p-line);
}

@media (max-width: 768px) {
  .sberpoll-row {
    grid-template-columns: 1fr;
    gap: var(--p-2);
  }
}

.sberpoll-row__label {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.sberpoll-row__name {
  font-size: var(--p-fs-body);
  font-weight: 500;
  color: var(--p-ink);
}

.sberpoll-row__hint {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.sberpoll-row__control {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.sberpoll-row__control--start {
  align-items: flex-start;
}

.sberpoll-row__control--inline {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--p-2);
}

.sberpoll-section__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-3);
  padding-top: var(--p-3);
  border-top: 1px solid var(--p-line);
}

.sberpoll-file-input {
  display: none;
}
</style>
