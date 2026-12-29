<template lang="pug">
q-page.sberpoll-page
  .sberpoll-page__content
    //- Скелетон первой загрузки: исключает мигание мастера онбординга на подключённом роботе
    BaseCard.sberpoll-section(v-if='firstLoad && !status')
      q-skeleton(type='text', width='240px', height='24px')
      q-skeleton(type='rect', height='96px')
      q-skeleton(type='rect', height='96px')

    //- Режим первичной настройки или редактирования ключей: только чистый пошаговый онбординг
    SberpollOnboardingWizard(
      v-else-if='showWizard',
      :status='status',
      :coopname='coopname',
      :initial-step='wizardInitialStep',
      :can-cancel='Boolean(status?.configured)',
      @updated='onWizardUpdated',
      @cancel='wizardOpen = false'
    )

    //- Режим подключённого робота: сводка карточек, управление и ручная сверка
    template(v-else)
      PageHint(storage-key='sberpoll:settings-page:banner-dismissed')
        | {{ $t('sberpoll.settingsPage.hint') }}

      //- Предупреждения безопасности и срока сертификата
      BaseBanner(v-if='status?.hasExcessiveScopes', variant='neg')
        | {{ $t('sberpoll.settingsPage.excessiveScopesWarning') }}

      BaseBanner(v-if='certBannerVariant', :variant='certBannerVariant')
        | {{ certBannerText }}

      BaseBanner(v-if='status?.lastErrorCode', variant='warn')
        | {{ $t('sberpoll.settingsPage.lastErrorBanner', { code: status.lastErrorCode, date: formatDateTime(status.lastErrorAt) }) }}

      //- Показатели состояния робота (строго WalletCard в .wallet-grid)
      .wallet-grid
        WalletCard(
          program='wallet',
          icon='account_balance',
          :title='$t("sberpoll.settingsPage.metric.connectionTitle")',
          :subtitle='connectionSubtitle',
          :balance='$t("sberpoll.settingsPage.metric.connected")',
          symbol='',
          :balance-label='envLabel',
          :loading='firstLoad'
        )
        WalletCard(
          program='blagorost',
          icon='verified_user',
          :title='$t("sberpoll.settingsPage.metric.certificateTitle")',
          :subtitle='status?.certificateSubjectCn || $t("sberpoll.settingsPage.metric.certificateMissingSub")',
          :balance='status?.p12ExpiresAt ? formatDate(status.p12ExpiresAt) : $t("sberpoll.settingsPage.metric.certificateMissing")',
          symbol='',
          :balance-label='status?.p12ExpiresAt ? $t("sberpoll.settingsPage.metric.certificateLabel") : $t("sberpoll.settingsPage.metric.certificateRequired")',
          :loading='firstLoad'
        )
        WalletCard(
          program='generator',
          icon='sync',
          :title='$t("sberpoll.settingsPage.metric.lastSyncTitle")',
          :subtitle='lastNightlySubtitle',
          :balance='status?.lastSuccessAt ? formatDateTime(status.lastSuccessAt) : $t("sberpoll.settingsPage.metric.never")',
          symbol='',
          :balance-label='$t("sberpoll.settingsPage.metric.pollInterval", { minutes: status?.pollIntervalMinutes ?? 5 })',
          :loading='firstLoad'
        )
        WalletCard(
          program='wallet',
          icon='receipt_long',
          clickable,
          :title='$t("sberpoll.settingsPage.metric.unmatchedTitle")',
          :subtitle='$t("sberpoll.settingsPage.metric.unmatchedSub")',
          :balance='String(status?.openUnmatchedCount ?? 0)',
          symbol='',
          :balance-label='$t("sberpoll.settingsPage.metric.openCountLabel")',
          :loading='firstLoad',
          @click='openPaymentsRegistry'
        )

      BaseCard.sberpoll-section
        .sberpoll-section__head
          .sberpoll-section__title {{ $t('sberpoll.settingsPage.manageSectionTitle') }}
          .sberpoll-section__sub {{ $t('sberpoll.settingsPage.manageSectionSub') }}

        .sberpoll-row
          .sberpoll-row__label
            .sberpoll-row__name {{ $t('sberpoll.settingsPage.pollIntervalLabel') }}
            .sberpoll-row__hint {{ $t('sberpoll.settingsPage.pollIntervalHint') }}
          .sberpoll-row__control.sberpoll-inline-control
            BaseInput(
              v-model.number='pollIntervalMinutes',
              type='number',
              :suffix='$t("sberpoll.settingsPage.minutesSuffix")'
            )
            BaseButton(
              variant='secondary',
              :loading='savingInterval',
              @click='savePollInterval'
            ) {{ $t('sberpoll.settingsPage.saveIntervalBtn') }}

        .sberpoll-section__actions
          BaseButton(
            variant='secondary',
            :loading='testing',
            @click='runTestConnection'
          ) {{ $t('sberpoll.settingsPage.testConnectionBtn') }}
          BaseButton(
            variant='secondary',
            :loading='reauthorizing',
            @click='reauthorizeWithSber'
          )
            template(#icon-left)
              q-icon(name='login', size='16px')
            | {{ $t('sberpoll.settingsPage.reauthorizeBtn') }}
          BaseButton(
            variant='secondary',
            @click='openCredentialsEditor'
          ) {{ $t('sberpoll.settingsPage.editCredentialsBtn') }}

      //- Ручная синхронизация выписки и сверка за прошлую дату
      BaseCard.sberpoll-section
        .sberpoll-section__head
          .sberpoll-section__title {{ $t('sberpoll.settingsPage.syncSectionTitle') }}
          .sberpoll-section__sub {{ $t('sberpoll.settingsPage.syncSectionSub') }}

        .sberpoll-row
          .sberpoll-row__label
            .sberpoll-row__name {{ $t('sberpoll.settingsPage.syncDateLabel') }}
            .sberpoll-row__hint {{ $t('sberpoll.settingsPage.syncDateHint') }}
          .sberpoll-row__control.sberpoll-inline-control
            BaseInput(v-model='syncDate', type='date')
            BaseButton(
              variant='secondary',
              :loading='syncing',
              @click='runManualSync'
            )
              template(#icon-left)
                q-icon(name='sync', size='16px')
              | {{ $t('sberpoll.settingsPage.syncBtn') }}
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Zeus } from '@coopenomics/sdk';
import { BaseBanner, BaseButton, BaseCard, BaseInput } from '@coopenomics/ui-kit';
import { PageHint, WalletCard } from 'src/shared/ui/domain';
import { extractGraphQLErrorMessages, FailAlert, SuccessAlert } from 'src/shared/api';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useSystemStore } from 'src/entities/System/model';
import { sberpollApi } from '../api/sberpollApi';
import { formatSberpollDate, formatSberpollDateTime } from '../model/format';
import { buildSberpollRedirectUri } from '../model/redirectUri';
import type { ISberpollStatus } from '../model/types';
import SberpollOnboardingWizard from '../ui/SberpollOnboardingWizard.vue';
import { t } from '../i18n';

const router = useRouter();
const route = useRoute();
const systemStore = useSystemStore();

const firstLoad = ref(true);
const status = ref<ISberpollStatus | null>(null);
const wizardOpen = ref(false);
const wizardInitialStep = ref<'prepare' | 'credentials' | 'oauth' | undefined>(undefined);
const pollIntervalMinutes = ref(5);
const savingInterval = ref(false);
const testing = ref(false);
const reauthorizing = ref(false);
const syncing = ref(false);
const syncDate = ref('');

const coopname = computed(() => String(route.params.coopname || systemStore.info?.coopname || ''));

const showWizard = computed(() => !status.value?.configured || wizardOpen.value);

const envLabel = computed(() =>
  status.value?.env === Zeus.SberEnvironment.SANDBOX
    ? t('sberpoll.settingsPage.envSandbox')
    : t('sberpoll.settingsPage.envProduction'),
);

const connectionSubtitle = computed(() => {
  const acc = status.value?.accountNumber;
  if (!acc) return t('sberpoll.settingsPage.metric.accountUnset');
  return t('sberpoll.settingsPage.metric.accountMask', { last4: acc.slice(-4) });
});

const lastNightlySubtitle = computed(() => {
  if (!status.value?.lastFullReconcileDate) {
    return t('sberpoll.settingsPage.metric.noNightlyYet');
  }
  return t('sberpoll.settingsPage.metric.nightlyDate', { date: status.value.lastFullReconcileDate });
});

const certBannerVariant = computed<'neg' | 'warn' | null>(() => {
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
  const date = formatDate(status.value?.p12ExpiresAt);
  if (level === Zeus.SberpollCertificateAlertLevel.EXPIRED) {
    return t('sberpoll.settingsPage.certExpiredBanner', { date });
  }
  if (level === Zeus.SberpollCertificateAlertLevel.EXPIRING_7D) {
    return t('sberpoll.settingsPage.certExpiring7dBanner', { date });
  }
  if (level === Zeus.SberpollCertificateAlertLevel.EXPIRING_30D) {
    return t('sberpoll.settingsPage.certExpiring30dBanner', { date });
  }
  return '';
});

function formatDate(val?: unknown): string {
  return formatSberpollDate(val);
}

function formatDateTime(val?: unknown): string {
  return formatSberpollDateTime(val);
}

function applyStatus(next: ISberpollStatus): void {
  status.value = next;
  pollIntervalMinutes.value = next.pollIntervalMinutes;
}

async function fetchStatus(): Promise<void> {
  try {
    applyStatus(await sberpollApi.loadStatus());
  } catch (err: unknown) {
    FailAlert(extractGraphQLErrorMessages(err));
  } finally {
    firstLoad.value = false;
  }
}

function onWizardUpdated(updated: ISberpollStatus): void {
  applyStatus(updated);
}

function openCredentialsEditor(): void {
  wizardInitialStep.value = 'credentials';
  wizardOpen.value = true;
}

async function savePollInterval(): Promise<void> {
  if (!status.value) return;
  const parsed = Math.round(Number(pollIntervalMinutes.value));
  const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(59, parsed)) : 5;
  pollIntervalMinutes.value = clamped;
  savingInterval.value = true;
  try {
    const updated = await sberpollApi.configureCredentials({
      env: status.value.env,
      accountNumber: status.value.accountNumber,
      pollIntervalMinutes: clamped,
    });
    applyStatus(updated);
    SuccessAlert(t('sberpoll.settingsPage.savedSuccess'));
  } catch (err: unknown) {
    FailAlert(extractGraphQLErrorMessages(err));
  } finally {
    savingInterval.value = false;
  }
}

async function reauthorizeWithSber(): Promise<void> {
  reauthorizing.value = true;
  try {
    const res = await sberpollApi.createOAuthUrl({
      redirectUri: buildSberpollRedirectUri(coopname.value),
    });
    window.location.assign(res.authorizeUrl);
  } catch (err: unknown) {
    reauthorizing.value = false;
    FailAlert(extractGraphQLErrorMessages(err));
  }
}

async function runTestConnection(): Promise<void> {
  testing.value = true;
  try {
    const res = await sberpollApi.testConnection();
    if (res.ok) {
      SuccessAlert(
        t('sberpoll.settingsPage.testConnectionOk', {
          account: res.accountNumber,
          count: res.transactionsSampleCount,
        }),
      );
    } else {
      FailAlert(
        t('sberpoll.settingsPage.testConnectionFailed', {
          code: res.errorCode ?? 'ERROR',
          message: res.message,
        }),
      );
    }
    await fetchStatus();
  } catch (err: unknown) {
    FailAlert(extractGraphQLErrorMessages(err));
  } finally {
    testing.value = false;
  }
}

async function runManualSync(): Promise<void> {
  syncing.value = true;
  try {
    const res = await sberpollApi.triggerSync(
      syncDate.value ? { statementDate: syncDate.value } : undefined,
    );
    if (res.skipped) {
      FailAlert(t('sberpoll.settingsPage.syncSkipped'));
    } else {
      SuccessAlert(
        t('sberpoll.settingsPage.syncDone', {
          matched: res.matchedCount,
          unmatched: res.unmatchedCount,
        }),
      );
    }
    await fetchStatus();
  } catch (err: unknown) {
    FailAlert(extractGraphQLErrorMessages(err));
  } finally {
    syncing.value = false;
  }
}

function openPaymentsRegistry(): void {
  if (!status.value?.configured) return;
  void router.push({ name: 'sberpoll-payments', params: { coopname: coopname.value } });
}

useLiveReload(
  [
    { code: 'sberpoll', table: 'sberpoll_credentials' },
    { code: 'sberpoll', table: 'sberpoll_sync_state' },
    { code: 'sberpoll', table: 'sberpoll_unmatched_transactions' },
  ],
  fetchStatus,
);

onMounted(() => {
  void fetchStatus();
});
</script>

<style scoped lang="scss">
.sberpoll-page {
  background: var(--p-canvas);
  padding: var(--p-5) var(--p-6);

  @media (max-width: 767px) {
    padding: var(--p-3);
  }
}

.sberpoll-page__content {
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.sberpoll-section {
  padding: var(--p-5);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.sberpoll-section__head {
  padding-bottom: var(--p-2);
  border-bottom: 1px solid var(--p-line);
}

.sberpoll-section__title {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
}

.sberpoll-section__sub {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  margin-top: var(--p-1);
}

.sberpoll-row {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) minmax(260px, 1.15fr);
  gap: var(--p-4);
  align-items: start;
  padding: var(--p-2) 0;

  @media (max-width: 767px) {
    grid-template-columns: 1fr;
    gap: var(--p-2);
  }
}

.sberpoll-row__name {
  font-size: var(--p-fs-body);
  font-weight: 500;
  color: var(--p-ink);
}

.sberpoll-row__hint {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  margin-top: var(--p-1);
}

.sberpoll-inline-control {
  display: flex;
  align-items: center;
  gap: var(--p-3);
  flex-wrap: wrap;
}

.sberpoll-section__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2);
  flex-wrap: wrap;
  padding-top: var(--p-2);
  border-top: 1px solid var(--p-line);
}
</style>
