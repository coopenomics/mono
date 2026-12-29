<template lang="pug">
q-page.sberpoll-page
  .sberpoll-page__content
    //- Скелетон первой загрузки: исключает мигание мастера онбординга на подключённом роботе
    BaseCard.sberpoll-section(v-if='firstLoad && !status')
      q-skeleton(type='text', width='240px', height='24px')
      q-skeleton(type='rect', height='96px')
      q-skeleton(type='rect', height='96px')

    //- Режим первичной настройки или обновления ключей: последовательный 5-шаговый мастер
    SberpollOnboardingWizard(
      v-else-if='showWizard',
      :status='status',
      :coopname='coopname',
      :initial-step='wizardInitialStep',
      :can-cancel='Boolean(status?.configured)',
      @updated='onWizardUpdated',
      @cancel='wizardOpen = false'
    )

    //- Режим подключённого робота: сводка карточек, диагностика выписки и настройки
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
          :balance-label='scopeSummaryLabel',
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
          :subtitle='$t("sberpoll.settingsPage.metric.pollInterval", { minutes: status?.pollIntervalMinutes ?? 5 })',
          :balance='status?.lastSuccessAt ? formatDateTime(status.lastSuccessAt) : $t("sberpoll.settingsPage.metric.never")',
          symbol='',
          :balance-label='lastSyncSeenLabel',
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

      //- Карточка 1: Живой результат получения выписки и ручная сверка
      BaseCard.sberpoll-section
        .sberpoll-section__head
          .sberpoll-section__title {{ $t('sberpoll.settingsPage.syncSectionTitle') }}
          .sberpoll-section__sub {{ $t('sberpoll.settingsPage.syncSectionSub') }}

        .sberpoll-sync-stats(v-if='status?.lastSuccessAt')
          DataRow(
            align='spread',
            :label='$t("sberpoll.settingsPage.syncStat.period")',
            :value='lastSyncPeriodValue'
          )
          DataRow(
            align='spread',
            :label='$t("sberpoll.settingsPage.syncStat.seen")',
            :value='String(status.lastSyncTransactionsSeen)',
            mono
          )
          DataRow(
            align='spread',
            :label='$t("sberpoll.settingsPage.syncStat.credit")',
            :value='String(status.lastSyncCreditProcessed)',
            mono
          )
          DataRow(
            align='spread',
            :label='$t("sberpoll.settingsPage.syncStat.debit")',
            :value='String(status.lastSyncDebitSkipped)',
            mono
          )
          DataRow(
            align='spread',
            :label='$t("sberpoll.settingsPage.syncStat.matched")',
            :value='String(status.lastSyncMatchedCount)',
            mono
          )
          DataRow(
            align='spread',
            :label='$t("sberpoll.settingsPage.syncStat.unmatched")',
            :value='String(status.lastSyncUnmatchedCount)',
            mono
          )
          DataRow(
            align='spread',
            :label='$t("sberpoll.settingsPage.syncStat.duplicate")',
            :value='String(status.lastSyncDuplicateCount)',
            mono
          )

        .sberpoll-sync-empty(v-else)
          | {{ $t('sberpoll.settingsPage.syncNoRunsYet') }}

        .sberpoll-setting-row.sberpoll-setting-row--top-border
          .sberpoll-setting-row__info
            .sberpoll-setting-row__name {{ $t('sberpoll.settingsPage.syncDateLabel') }}
            .sberpoll-setting-row__hint {{ $t('sberpoll.settingsPage.syncDateHint') }}
          .sberpoll-setting-row__control
            BaseInput.sberpoll-date-input(v-model='syncDate', type='date')
            BaseButton(
              variant='primary',
              size='sm',
              :loading='syncing',
              @click='runManualSync'
            )
              template(#icon-left)
                q-icon(name='sync', size='16px')
              | {{ $t('sberpoll.settingsPage.syncBtn') }}

      //- Карточка 2: Подключение, права токена и вертикальные строки обслуживания
      BaseCard.sberpoll-section
        .sberpoll-section__head
          .sberpoll-section__title {{ $t('sberpoll.settingsPage.manageSectionTitle') }}
          .sberpoll-section__sub {{ $t('sberpoll.settingsPage.manageSectionSub') }}

        .sberpoll-settings-list
          .sberpoll-setting-row
            .sberpoll-setting-row__info
              .sberpoll-setting-row__name {{ $t('sberpoll.settingsPage.scopeLabel') }}
              .sberpoll-setting-row__hint {{ tokenExpiryHint }}
              .sberpoll-scope-code.t-mono {{ tokenScopeDisplay }}
            .sberpoll-setting-row__control
              BaseBadge(:variant='status?.hasExcessiveScopes ? "neg" : "pos"')
                | {{ status?.hasExcessiveScopes ? $t('sberpoll.settingsPage.scopeBadgeExcessive') : $t('sberpoll.settingsPage.scopeBadgeReadonly') }}

          .sberpoll-setting-row
            .sberpoll-setting-row__info
              .sberpoll-setting-row__name {{ $t('sberpoll.settingsPage.testConnectionLabel') }}
              .sberpoll-setting-row__hint {{ $t('sberpoll.settingsPage.testConnectionHint') }}
            .sberpoll-setting-row__control
              BaseButton(
                variant='secondary',
                size='sm',
                :loading='testing',
                @click='runTestConnection'
              ) {{ $t('sberpoll.settingsPage.testConnectionBtn') }}

          .sberpoll-setting-row
            .sberpoll-setting-row__info
              .sberpoll-setting-row__name {{ $t('sberpoll.settingsPage.pollIntervalLabel') }}
              .sberpoll-setting-row__hint {{ $t('sberpoll.settingsPage.pollIntervalHint') }}
            .sberpoll-setting-row__control
              BaseInput.sberpoll-interval-input(
                v-model.number='pollIntervalMinutes',
                type='number',
                :suffix='$t("sberpoll.settingsPage.minutesSuffix")'
              )
              BaseButton(
                variant='secondary',
                size='sm',
                :loading='savingInterval',
                @click='savePollInterval'
              ) {{ $t('sberpoll.settingsPage.saveIntervalBtn') }}

          .sberpoll-setting-row
            .sberpoll-setting-row__info
              .sberpoll-setting-row__name {{ $t('sberpoll.settingsPage.reauthorizeLabel') }}
              .sberpoll-setting-row__hint {{ $t('sberpoll.settingsPage.reauthorizeHint') }}
            .sberpoll-setting-row__control
              BaseButton(
                variant='secondary',
                size='sm',
                :loading='reauthorizing',
                @click='reauthorizeWithSber'
              )
                template(#icon-left)
                  q-icon(name='login', size='16px')
                | {{ $t('sberpoll.settingsPage.reauthorizeBtn') }}

          .sberpoll-setting-row
            .sberpoll-setting-row__info
              .sberpoll-setting-row__name {{ $t('sberpoll.settingsPage.editCredentialsLabel') }}
              .sberpoll-setting-row__hint {{ $t('sberpoll.settingsPage.editCredentialsHint') }}
            .sberpoll-setting-row__control
              BaseButton(
                variant='secondary',
                size='sm',
                @click='openCredentialsEditor'
              ) {{ $t('sberpoll.settingsPage.editCredentialsBtn') }}
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Zeus } from '@coopenomics/sdk';
import { BaseBadge, BaseBanner, BaseButton, BaseCard, BaseInput } from '@coopenomics/ui-kit';
import { DataRow, PageHint, WalletCard } from 'src/shared/ui/domain';
import { extractGraphQLErrorMessages, FailAlert, SuccessAlert } from 'src/shared/api';
import { useLiveReload } from 'src/shared/lib/realtime';
import { useSystemStore } from 'src/entities/System/model';
import { sberpollApi } from '../api/sberpollApi';
import { formatSberpollDate, formatSberpollDateTime } from '../model/format';
import { buildSberpollRedirectUri } from '../model/redirectUri';
import type { ISberpollStatus } from '../model/types';
import SberpollOnboardingWizard, { type OnboardingStepKey } from '../ui/SberpollOnboardingWizard.vue';
import { t } from '../i18n';

const router = useRouter();
const route = useRoute();
const systemStore = useSystemStore();

const firstLoad = ref(true);
const status = ref<ISberpollStatus | null>(null);
const wizardOpen = ref(false);
const wizardInitialStep = ref<OnboardingStepKey | undefined>(undefined);
const pollIntervalMinutes = ref(5);
const savingInterval = ref(false);
const testing = ref(false);
const reauthorizing = ref(false);
const syncing = ref(false);
const syncDate = ref('');

const coopname = computed(() => String(route.params.coopname || systemStore.info?.coopname || ''));
const showWizard = computed(() => !status.value?.configured || wizardOpen.value);

const connectionSubtitle = computed(() => {
  const acc = status.value?.accountNumber;
  if (!acc) return t('sberpoll.settingsPage.metric.accountUnset');
  return t('sberpoll.settingsPage.metric.accountMask', { last4: acc.slice(-4) });
});

const scopeSummaryLabel = computed(() =>
  status.value?.hasExcessiveScopes
    ? t('sberpoll.settingsPage.metric.writeScopeWarningLabel')
    : t('sberpoll.settingsPage.metric.readonlyScopeLabel'),
);

const lastSyncSeenLabel = computed(() => {
  if (!status.value?.lastSuccessAt) return t('sberpoll.settingsPage.metric.never');
  return t('sberpoll.settingsPage.metric.seenOpsLabel', {
    seen: status.value.lastSyncTransactionsSeen ?? 0,
  });
});

const lastSyncPeriodValue = computed(() => {
  const date = status.value?.lastSyncStatementDate || '—';
  if (status.value?.lastSyncMode === 'full_date') {
    return t('sberpoll.settingsPage.syncStat.modeFull', { date });
  }
  return t('sberpoll.settingsPage.syncStat.modeIncrement', { date });
});

const tokenScopeDisplay = computed(() =>
  status.value?.tokenScope?.trim()
    ? status.value.tokenScope.trim()
    : t('sberpoll.settingsPage.scopeFallbackText'),
);

const tokenExpiryHint = computed(() =>
  t('sberpoll.settingsPage.scopeHint', {
    accessExp: formatDateTime(status.value?.accessTokenExpiresAt),
    refreshExp: formatDate(status.value?.refreshTokenExpiresAt),
  }),
);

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
  wizardInitialStep.value = 'keys';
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
          seen: res.transactionsSeen,
          credit: res.creditProcessed,
          debit: res.debitSkippedCount,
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
  padding-bottom: var(--p-3);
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

.sberpoll-sync-stats {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.sberpoll-sync-empty {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.sberpoll-settings-list {
  display: flex;
  flex-direction: column;
}

.sberpoll-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-5);
  padding: var(--p-4) 0;
  border-bottom: 1px solid var(--p-line);

  &:first-child {
    padding-top: var(--p-1);
  }

  &:last-child {
    border-bottom: none;
    padding-bottom: var(--p-1);
  }

  @media (max-width: 767px) {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--p-3);
  }
}

.sberpoll-setting-row--top-border {
  border-top: 1px solid var(--p-line);
  border-bottom: none;
  padding-top: var(--p-4);
  padding-bottom: 0;
}

.sberpoll-setting-row__info {
  flex: 1 1 auto;
  min-width: 0;
}

.sberpoll-setting-row__name {
  font-size: var(--p-fs-body);
  font-weight: 500;
  color: var(--p-ink);
}

.sberpoll-setting-row__hint {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  margin-top: var(--p-1);
}

.sberpoll-scope-code {
  margin-top: var(--p-2);
  font-size: var(--p-fs-mono-sm);
  color: var(--p-ink-2);
  overflow-wrap: anywhere;
}

.sberpoll-setting-row__control {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--p-2);
  flex-wrap: wrap;
}

.sberpoll-interval-input {
  width: 112px;
}

.sberpoll-date-input {
  width: 168px;
}
</style>
