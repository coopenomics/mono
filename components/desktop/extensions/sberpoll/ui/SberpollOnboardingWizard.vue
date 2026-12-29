<template lang="pug">
BaseCard.sberpoll-wizard
  .sberpoll-wizard__head
    .sberpoll-wizard__head-text
      .sberpoll-wizard__title {{ $t('sberpoll.onboarding.title') }}
      .sberpoll-wizard__sub {{ $t('sberpoll.onboarding.subtitle') }}
    .sberpoll-wizard__head-meta
      BaseBadge(v-if='displayAccountNumber', variant='neutral')
        | {{ $t('sberpoll.onboarding.accountBadge', { account: displayAccountNumber }) }}
      BaseButton(
        v-if='canCancel',
        variant='ghost',
        size='sm',
        @click='emit("cancel")'
      ) {{ $t('sberpoll.onboarding.cancelEditBtn') }}

  VerticalStepper(
    :steps='steps',
    :active-key='activeStep',
    :completed='completedSteps',
    @change='onStepChange'
  )
    template(#active='{ step }')
      //- Шаг 1: Подготовка в СберБизнесе и копирование Redirect URI
      .sberpoll-step(v-if='step.key === "prepare"')
        .sberpoll-row
          .sberpoll-row__label
            .sberpoll-row__name {{ $t('sberpoll.settingsPage.envLabel') }}
            .sberpoll-row__hint {{ $t('sberpoll.settingsPage.envHint') }}
          .sberpoll-row__control
            BaseSelect(v-model='form.env', :options='envOptions')

        .sberpoll-row
          .sberpoll-row__label
            .sberpoll-row__name {{ $t('sberpoll.onboarding.redirectUriLabel') }}
            .sberpoll-row__hint {{ $t('sberpoll.onboarding.redirectUriHint') }}
          .sberpoll-row__control.sberpoll-copy-control
            BaseInput(:model-value='redirectUri', readonly)
            BaseButton(variant='secondary', size='sm', @click='copyRedirectUri')
              template(#icon-left)
                q-icon(name='content_copy', size='16px')
              | {{ $t('sberpoll.onboarding.copyRedirectBtn') }}

        .sberpoll-guide
          BaseButton(
            variant='ghost',
            size='sm',
            @click='showPrepareGuide = !showPrepareGuide'
          )
            template(#icon-left)
              q-icon(:name='showPrepareGuide ? "expand_less" : "help_outline"', size='16px')
            | {{ $t('sberpoll.onboarding.guidePrepareToggle') }}
          ol.sberpoll-guide__list(v-if='showPrepareGuide')
            li {{ $t('sberpoll.onboarding.guidePrepareStep1') }}
            li {{ $t('sberpoll.onboarding.guidePrepareStep2') }}
            li {{ $t('sberpoll.onboarding.guidePrepareStep3') }}
            li {{ $t('sberpoll.onboarding.guidePrepareStep4') }}

        .sberpoll-step__actions
          BaseButton(variant='primary', @click='goToCredentialsStep')
            | {{ $t('sberpoll.onboarding.nextToCredentialsBtn') }}

      //- Шаг 2: Ввод расчётного счёта, Client ID, Client Secret и загрузка .p12
      .sberpoll-step(v-else-if='step.key === "credentials"')
        .sberpoll-row
          .sberpoll-row__label
            .sberpoll-row__name {{ $t('sberpoll.settingsPage.accountNumberLabel') }}
            .sberpoll-row__hint {{ $t('sberpoll.settingsPage.accountNumberHint') }}
          .sberpoll-row__control
            BaseInput(
              v-model='form.accountNumber',
              :placeholder='$t("sberpoll.settingsPage.accountNumberPlaceholder")',
              maxlength='20'
            )

        .sberpoll-row
          .sberpoll-row__label
            .sberpoll-row__name
              | {{ $t('sberpoll.settingsPage.clientIdLabel') }}
              BaseBadge.sberpoll-secret-badge(:variant='effectiveHasClientId ? "pos" : "neutral"')
                | {{ effectiveHasClientId ? $t('sberpoll.settingsPage.secretSet') : $t('sberpoll.settingsPage.secretUnset') }}
            .sberpoll-row__hint {{ $t('sberpoll.settingsPage.clientIdHint') }}
          .sberpoll-row__control
            BaseInput(
              v-model='form.clientId',
              type='password',
              :placeholder='secretPlaceholder(effectiveHasClientId)'
            )

        .sberpoll-row
          .sberpoll-row__label
            .sberpoll-row__name
              | {{ $t('sberpoll.settingsPage.clientSecretLabel') }}
              BaseBadge.sberpoll-secret-badge(:variant='effectiveHasClientSecret ? "pos" : "neutral"')
                | {{ effectiveHasClientSecret ? $t('sberpoll.settingsPage.secretSet') : $t('sberpoll.settingsPage.secretUnset') }}
            .sberpoll-row__hint {{ $t('sberpoll.settingsPage.clientSecretHint') }}
          .sberpoll-row__control
            BaseInput(
              v-model='form.clientSecret',
              type='password',
              :placeholder='secretPlaceholder(effectiveHasClientSecret)'
            )

        .sberpoll-row
          .sberpoll-row__label
            .sberpoll-row__name
              | {{ $t('sberpoll.settingsPage.p12FileLabel') }}
              BaseBadge.sberpoll-secret-badge(:variant='effectiveHasCertificate ? "pos" : "neutral"')
                | {{ effectiveHasCertificate ? $t('sberpoll.settingsPage.secretSet') : $t('sberpoll.settingsPage.secretUnset') }}
            .sberpoll-row__hint {{ certRowHint }}
          .sberpoll-row__control.sberpoll-cert-picker
            input.sberpoll-hidden-file(
              ref='p12InputRef',
              type='file',
              accept='.p12,.pfx,application/x-pkcs12',
              @change='onP12FileChange'
            )
            BaseButton(variant='secondary', size='sm', @click='openP12Picker')
              template(#icon-left)
                q-icon(name='upload_file', size='16px')
              | {{ selectedFileName || $t('sberpoll.settingsPage.chooseP12Btn') }}

        .sberpoll-row
          .sberpoll-row__label
            .sberpoll-row__name {{ $t('sberpoll.settingsPage.p12PassphraseLabel') }}
            .sberpoll-row__hint {{ $t('sberpoll.settingsPage.p12PassphraseHint') }}
          .sberpoll-row__control
            BaseInput(
              v-model='p12Passphrase',
              type='password',
              :placeholder='$t("sberpoll.settingsPage.p12PassphrasePlaceholder")'
            )

        .sberpoll-guide
          BaseButton(
            variant='ghost',
            size='sm',
            @click='showCredentialsGuide = !showCredentialsGuide'
          )
            template(#icon-left)
              q-icon(:name='showCredentialsGuide ? "expand_less" : "help_outline"', size='16px')
            | {{ $t('sberpoll.onboarding.guideCredentialsToggle') }}
          ol.sberpoll-guide__list(v-if='showCredentialsGuide')
            li {{ $t('sberpoll.onboarding.guideCredentialsStep1') }}
            li {{ $t('sberpoll.onboarding.guideCredentialsStep2') }}
            li {{ $t('sberpoll.onboarding.guideCredentialsStep3') }}
            li {{ $t('sberpoll.onboarding.guideCredentialsStep4') }}

        .sberpoll-step__actions
          BaseButton(variant='ghost', @click='activeStep = "prepare"')
            | {{ $t('sberpoll.onboarding.backBtn') }}
          BaseButton(
            variant='primary',
            :loading='savingCredentials',
            :disabled='!canSubmitCredentials',
            @click='saveCredentialsAndContinue'
          ) {{ $t('sberpoll.onboarding.saveAndNextBtn') }}

      //- Шаг 3: Вход через СберБизнес ID
      .sberpoll-step(v-else-if='step.key === "oauth"')
        p.sberpoll-oauth-desc {{ $t('sberpoll.onboarding.oauthDescription') }}

        .sberpoll-oauth-summary
          DataRow(
            :label='$t("sberpoll.onboarding.oauthSummaryEnv")',
            :value='envLabel'
          )
          DataRow(
            :label='$t("sberpoll.onboarding.oauthSummaryAccount")',
            :value='status?.accountNumber || form.accountNumber'
          )
          DataRow(
            :label='$t("sberpoll.onboarding.oauthSummaryCert")',
            :value='certSummaryValue'
          )
          DataRow(
            :label='$t("sberpoll.onboarding.oauthSummaryRedirect")',
            :value='redirectUri'
          )

        .sberpoll-step__actions
          BaseButton(variant='ghost', @click='activeStep = "credentials"')
            | {{ $t('sberpoll.onboarding.backBtn') }}
          BaseButton(
            variant='primary',
            :loading='startingOAuth',
            @click='startSberOAuth'
          )
            template(#icon-left)
              q-icon(name='login', size='18px')
            | {{ $t('sberpoll.onboarding.oauthActionBtn') }}
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { BaseBadge, BaseButton, BaseCard, BaseInput, BaseSelect } from '@coopenomics/ui-kit';
import { DataRow, VerticalStepper, type StepperStep } from 'src/shared/ui/domain';
import { extractGraphQLErrorMessages, FailAlert, SuccessAlert } from 'src/shared/api';
import { sberpollApi } from '../api/sberpollApi';
import { formatSberpollDate } from '../model/format';
import { buildSberpollRedirectUri } from '../model/redirectUri';
import type { ISberpollStatus } from '../model/types';
import { t } from '../i18n';

const props = defineProps<{
  status: ISberpollStatus | null;
  coopname: string;
  initialStep?: 'prepare' | 'credentials' | 'oauth';
  canCancel?: boolean;
}>();

const emit = defineEmits<{
  updated: [status: ISberpollStatus];
  cancel: [];
}>();

const activeStep = ref<'prepare' | 'credentials' | 'oauth'>(props.initialStep ?? 'prepare');
const showPrepareGuide = ref(false);
const showCredentialsGuide = ref(false);
const savingCredentials = ref(false);
const startingOAuth = ref(false);

const p12InputRef = ref<HTMLInputElement | null>(null);
const selectedFileName = ref('');
const selectedP12Base64 = ref('');
const readingFile = ref(false);
const p12Passphrase = ref('');

const form = reactive({
  env: Zeus.SberEnvironment.PRODUCTION as Zeus.SberEnvironment,
  accountNumber: '',
  clientId: '',
  clientSecret: '',
});

const envOptions = computed(() => [
  { label: t('sberpoll.settingsPage.envProduction'), value: Zeus.SberEnvironment.PRODUCTION },
  { label: t('sberpoll.settingsPage.envSandbox'), value: Zeus.SberEnvironment.SANDBOX },
]);

const envLabel = computed(() =>
  form.env === Zeus.SberEnvironment.PRODUCTION
    ? t('sberpoll.settingsPage.envProduction')
    : t('sberpoll.settingsPage.envSandbox'),
);

const redirectUri = computed(() => buildSberpollRedirectUri(props.coopname));
const displayAccountNumber = computed(() => (form.accountNumber || props.status?.accountNumber || '').trim());

const envInitialized = ref(false);
const envChanged = computed(() => Boolean(props.status && form.env !== props.status.env));
const effectiveHasClientId = computed(() => !envChanged.value && Boolean(props.status?.hasClientId));
const effectiveHasClientSecret = computed(() => !envChanged.value && Boolean(props.status?.hasClientSecret));
const effectiveHasCertificate = computed(() => !envChanged.value && Boolean(props.status?.hasCertificate));

const credentialsReady = computed(() => {
  const s = props.status;
  return Boolean(
    !envChanged.value &&
      s?.accountNumber &&
      s?.hasClientId &&
      s?.hasClientSecret &&
      s?.hasCertificate,
  );
});

const steps = computed<StepperStep[]>(() => [
  {
    key: 'prepare',
    label: t('sberpoll.onboarding.step1Title'),
    description: t('sberpoll.onboarding.step1Desc'),
  },
  {
    key: 'credentials',
    label: t('sberpoll.onboarding.step2Title'),
    description: t('sberpoll.onboarding.step2Desc'),
  },
  {
    key: 'oauth',
    label: t('sberpoll.onboarding.step3Title'),
    description: t('sberpoll.onboarding.step3Desc'),
    disabled: !credentialsReady.value,
  },
]);

const completedSteps = computed<string[]>(() => {
  const done: string[] = [];
  if (activeStep.value !== 'prepare' || credentialsReady.value) {
    done.push('prepare');
  }
  if (credentialsReady.value) {
    done.push('credentials');
  }
  if (props.status?.configured) {
    done.push('oauth');
  }
  return done;
});

const certRowHint = computed(() => {
  if (effectiveHasCertificate.value && props.status?.p12ExpiresAt) {
    return t('sberpoll.onboarding.certReady', { date: formatSberpollDate(props.status.p12ExpiresAt) });
  }
  return t('sberpoll.settingsPage.p12FileHint');
});

const certSummaryValue = computed(() => {
  if (!props.status?.p12ExpiresAt) return t('sberpoll.settingsPage.metric.certificateMissing');
  const cn = props.status.certificateSubjectCn ? `${props.status.certificateSubjectCn} · ` : '';
  return `${cn}${formatSberpollDate(props.status.p12ExpiresAt)}`;
});

const canSubmitCredentials = computed(() => {
  if (readingFile.value) return false;
  const accountOk = /^\d{20}$/.test(form.accountNumber.trim());
  const clientIdOk = Boolean(form.clientId.trim() || effectiveHasClientId.value);
  const clientSecretOk = Boolean(form.clientSecret.trim() || effectiveHasClientSecret.value);
  const newCertSelected = Boolean(selectedP12Base64.value);
  const certOk = newCertSelected
    ? Boolean(p12Passphrase.value.length > 0)
    : effectiveHasCertificate.value;
  return accountOk && clientIdOk && clientSecretOk && certOk;
});

watch(
  () => props.status,
  (next) => {
    if (!next) return;
    if (!envInitialized.value) {
      form.env = next.env;
      envInitialized.value = true;
    }
    if (!form.accountNumber && next.accountNumber) {
      form.accountNumber = next.accountNumber;
    }
    if (!props.initialStep && credentialsReady.value && !next.configured && activeStep.value === 'prepare') {
      activeStep.value = 'oauth';
    }
  },
  { immediate: true },
);

function secretPlaceholder(isSet?: boolean): string {
  return isSet
    ? t('sberpoll.settingsPage.secretKeepPlaceholder')
    : t('sberpoll.settingsPage.secretEnterPlaceholder');
}

function onStepChange(key: string): void {
  if (key === 'prepare' || key === 'credentials' || key === 'oauth') {
    activeStep.value = key;
  }
}

function goToCredentialsStep(): void {
  activeStep.value = 'credentials';
}

async function copyRedirectUri(): Promise<void> {
  try {
    await navigator.clipboard.writeText(redirectUri.value);
    SuccessAlert(t('sberpoll.onboarding.redirectCopied'));
  } catch (err: unknown) {
    FailAlert(extractGraphQLErrorMessages(err));
  }
}

function openP12Picker(): void {
  p12InputRef.value?.click();
}

function onP12FileChange(event: Event): void {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;
  selectedFileName.value = file.name;
  selectedP12Base64.value = '';
  readingFile.value = true;
  const reader = new FileReader();
  reader.onload = () => {
    const raw = typeof reader.result === 'string' ? reader.result : '';
    selectedP12Base64.value = raw.includes(',') ? raw.split(',')[1] : raw;
    readingFile.value = false;
  };
  reader.onerror = () => {
    readingFile.value = false;
    selectedFileName.value = '';
    selectedP12Base64.value = '';
    FailAlert(t('sberpoll.onboarding.certRequiredHint'));
  };
  reader.readAsDataURL(file);
}

async function saveCredentialsAndContinue(): Promise<void> {
  savingCredentials.value = true;
  try {
    let updated = await sberpollApi.configureCredentials({
      env: form.env,
      accountNumber: form.accountNumber.trim(),
      clientId: form.clientId.trim() || undefined,
      clientSecret: form.clientSecret.trim() || undefined,
    });
    // Сразу сообщаем родителю о сохранённых ключах, даже если загрузка .p12 ниже вернёт ошибку пароля.
    form.clientId = '';
    form.clientSecret = '';
    emit('updated', updated);

    if (selectedP12Base64.value) {
      updated = await sberpollApi.uploadCertificate({
        p12Base64: selectedP12Base64.value,
        passphrase: p12Passphrase.value,
      });
      selectedP12Base64.value = '';
      selectedFileName.value = '';
      p12Passphrase.value = '';
      emit('updated', updated);
    }

    SuccessAlert(t('sberpoll.settingsPage.savedSuccess'));
    if (updated.hasClientId && updated.hasClientSecret && updated.hasCertificate) {
      activeStep.value = 'oauth';
    }
  } catch (err: unknown) {
    FailAlert(extractGraphQLErrorMessages(err));
  } finally {
    savingCredentials.value = false;
  }
}

async function startSberOAuth(): Promise<void> {
  startingOAuth.value = true;
  try {
    const res = await sberpollApi.createOAuthUrl({ redirectUri: redirectUri.value });
    window.location.assign(res.authorizeUrl);
  } catch (err: unknown) {
    startingOAuth.value = false;
    FailAlert(extractGraphQLErrorMessages(err));
  }
}
</script>

<style scoped lang="scss">
.sberpoll-wizard {
  padding: var(--p-5);
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.sberpoll-wizard__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-3);
  flex-wrap: wrap;
  padding-bottom: var(--p-3);
  border-bottom: 1px solid var(--p-line);
}

.sberpoll-wizard__head-meta {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  flex-wrap: wrap;
}

.sberpoll-wizard__title {
  font-size: var(--p-fs-h3);
  font-weight: 600;
  color: var(--p-ink);
}

.sberpoll-wizard__sub {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  margin-top: var(--p-1);
}

.sberpoll-step {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding: var(--p-2) 0 var(--p-3);
}

.sberpoll-row {
  display: grid;
  grid-template-columns: minmax(220px, 1fr) minmax(280px, 1.15fr);
  gap: var(--p-4);
  align-items: start;
  padding: var(--p-2) 0;
  border-bottom: 1px solid var(--p-line);

  &:last-of-type {
    border-bottom: none;
  }

  @media (max-width: 820px) {
    grid-template-columns: 1fr;
    gap: var(--p-2);
  }
}

.sberpoll-row__name {
  font-size: var(--p-fs-body);
  font-weight: 500;
  color: var(--p-ink);
  display: flex;
  align-items: center;
  gap: var(--p-2);
  flex-wrap: wrap;
}

.sberpoll-row__hint {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
  margin-top: var(--p-1);
}

.sberpoll-copy-control {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--p-2);

  :deep(.base-input) {
    width: 100%;
  }
}

.sberpoll-cert-picker {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

.sberpoll-hidden-file {
  display: none;
}

.sberpoll-guide {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--p-2);
  padding: var(--p-2) var(--p-3);
  border-radius: var(--p-r-md);
  background: var(--p-surface-2);
}

.sberpoll-guide__list {
  margin: 0;
  padding-left: var(--p-5);
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
}

.sberpoll-oauth-desc {
  margin: 0;
  font-size: var(--p-fs-body);
  color: var(--p-ink-2);
}

.sberpoll-oauth-summary {
  padding: var(--p-3);
  border-radius: var(--p-r-md);
  background: var(--p-surface-2);
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
}

.sberpoll-step__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2);
  flex-wrap: wrap;
  padding-top: var(--p-2);
}
</style>
