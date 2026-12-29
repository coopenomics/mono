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
        variant='secondary',
        size='sm',
        @click='emit("cancel")'
      ) {{ $t('sberpoll.onboarding.cancelEditBtn') }}

  .sberpoll-wizard__stepper
    VerticalStepper(
      :steps='steps',
      :active-key='activeStep',
      :completed='completedSteps',
      @change='onStepChange'
    )
      template(#active='{ step }')
        //- Шаг 1: Проверка 20-значного расчётного счёта кооператива
        .sberpoll-step(v-if='step.key === "account"')
          .sberpoll-row
            .sberpoll-row__label
              .sberpoll-row__name {{ $t('sberpoll.settingsPage.accountNumberLabel') }}
              .sberpoll-row__hint {{ $t('sberpoll.settingsPage.accountNumberHint') }}
            .sberpoll-row__control
              BaseInput(
                v-model='form.accountNumber',
                mono,
                :placeholder='$t("sberpoll.settingsPage.accountNumberPlaceholder")',
                maxlength='20'
              )

          BaseBanner(variant='info')
            | {{ $t('sberpoll.onboarding.accountReadonlyNotice') }}

          .sberpoll-step__actions
            BaseButton(
              variant='primary',
              :disabled='!accountValid',
              @click='activeStep = "sberapi"'
            ) {{ $t('sberpoll.onboarding.nextToSberApiBtn') }}

        //- Шаг 2: Открытие Sber API в СберБизнесе и вставка Redirect URI
        .sberpoll-step(v-else-if='step.key === "sberapi"')
          .sberpoll-guide
            .sberpoll-guide__head
              BaseButton(variant='secondary', size='sm', @click='openSberBusiness')
                template(#icon-left)
                  q-icon(name='open_in_new', size='16px')
                | {{ $t('sberpoll.onboarding.openSberBusinessBtn') }}
            ol.sberpoll-guide__list
              li {{ $t('sberpoll.onboarding.sberApiStep1') }}
              li {{ $t('sberpoll.onboarding.sberApiStep2') }}
              li {{ $t('sberpoll.onboarding.sberApiStep3') }}
              li {{ $t('sberpoll.onboarding.sberApiStep4') }}

          CodeBlock(
            :value='redirectUri',
            :label='$t("sberpoll.onboarding.redirectUriLabel")',
            :note='$t("sberpoll.onboarding.redirectUriNote")',
            copyable
          )

          .sberpoll-step__actions
            BaseButton(variant='ghost', @click='activeStep = "account"')
              | {{ $t('sberpoll.onboarding.backBtn') }}
            BaseButton(variant='primary', @click='activeStep = "keys"')
              | {{ $t('sberpoll.onboarding.nextToKeysBtn') }}

        //- Шаг 3: Ввод Client ID и Client Secret из карточки Sber API
        .sberpoll-step(v-else-if='step.key === "keys"')
          .sberpoll-guide
            ol.sberpoll-guide__list
              li {{ $t('sberpoll.onboarding.keysGuideStep1') }}
              li {{ $t('sberpoll.onboarding.keysGuideStep2') }}
              li {{ $t('sberpoll.onboarding.keysGuideStep3') }}

          .sberpoll-row
            .sberpoll-row__label
              .sberpoll-row__name
                | {{ $t('sberpoll.settingsPage.clientIdLabel') }}
                BaseBadge(:variant='status?.hasClientId ? "pos" : "neutral"')
                  | {{ status?.hasClientId ? $t('sberpoll.settingsPage.secretSet') : $t('sberpoll.settingsPage.secretUnset') }}
              .sberpoll-row__hint {{ $t('sberpoll.settingsPage.clientIdHint') }}
            .sberpoll-row__control
              BaseInput(
                v-model='form.clientId',
                mono,
                :placeholder='secretPlaceholder(status?.hasClientId)'
              )

          .sberpoll-row
            .sberpoll-row__label
              .sberpoll-row__name
                | {{ $t('sberpoll.settingsPage.clientSecretLabel') }}
                BaseBadge(:variant='status?.hasClientSecret ? "pos" : "neutral"')
                  | {{ status?.hasClientSecret ? $t('sberpoll.settingsPage.secretSet') : $t('sberpoll.settingsPage.secretUnset') }}
              .sberpoll-row__hint {{ $t('sberpoll.settingsPage.clientSecretHint') }}
            .sberpoll-row__control
              BaseInput(
                v-model='form.clientSecret',
                type='password',
                :placeholder='secretPlaceholder(status?.hasClientSecret)'
              )

          .sberpoll-step__actions
            BaseButton(variant='ghost', @click='activeStep = "sberapi"')
              | {{ $t('sberpoll.onboarding.backBtn') }}
            BaseButton(
              variant='primary',
              :loading='savingKeys',
              :disabled='!canSubmitKeys',
              @click='saveKeysAndContinue'
            ) {{ $t('sberpoll.onboarding.nextToCertBtn') }}

        //- Шаг 4: Генерация и загрузка клиентского сертификата .p12
        .sberpoll-step(v-else-if='step.key === "cert"')
          .sberpoll-guide
            ol.sberpoll-guide__list
              li {{ $t('sberpoll.onboarding.certGuideStep1') }}
              li {{ $t('sberpoll.onboarding.certGuideStep2') }}
              li {{ $t('sberpoll.onboarding.certGuideStep3') }}

          .sberpoll-row
            .sberpoll-row__label
              .sberpoll-row__name
                | {{ $t('sberpoll.settingsPage.p12FileLabel') }}
                BaseBadge(:variant='status?.hasCertificate ? "pos" : "neutral"')
                  | {{ status?.hasCertificate ? $t('sberpoll.settingsPage.secretSet') : $t('sberpoll.settingsPage.secretUnset') }}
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

          .sberpoll-step__actions
            BaseButton(variant='ghost', @click='activeStep = "keys"')
              | {{ $t('sberpoll.onboarding.backBtn') }}
            BaseButton(
              variant='primary',
              :loading='uploadingCert',
              :disabled='!canSubmitCert',
              @click='uploadCertAndContinue'
            ) {{ certNextBtnLabel }}

        //- Шаг 5: Подтверждение Read-Only доступа через СберБизнес ID
        .sberpoll-step(v-else-if='step.key === "oauth"')
          BaseBanner(variant='info')
            | {{ $t('sberpoll.onboarding.oauthNotice') }}

          .sberpoll-oauth-summary
            DataRow(
              align='spread',
              :label='$t("sberpoll.onboarding.oauthSummaryAccount")',
              :value='status?.accountNumber || form.accountNumber',
              mono
            )
            DataRow(
              align='spread',
              :label='$t("sberpoll.onboarding.oauthSummaryKeys")',
              :value='$t("sberpoll.onboarding.oauthSummaryKeysReady")'
            )
            DataRow(
              align='spread',
              :label='$t("sberpoll.onboarding.oauthSummaryCert")',
              :value='certSummaryValue'
            )
            DataRow(
              align='spread',
              :label='$t("sberpoll.onboarding.oauthSummaryScope")',
              value='openid GET_STATEMENT_ACCOUNT',
              mono
            )

          .sberpoll-step__actions
            BaseButton(variant='ghost', @click='activeStep = "cert"')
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
import { BaseBadge, BaseBanner, BaseButton, BaseCard, BaseInput } from '@coopenomics/ui-kit';
import { CodeBlock, DataRow, VerticalStepper, type StepperStep } from 'src/shared/ui/domain';
import { extractGraphQLErrorMessages, FailAlert, SuccessAlert } from 'src/shared/api';
import { sberpollApi } from '../api/sberpollApi';
import { formatSberpollDate } from '../model/format';
import { buildSberpollRedirectUri } from '../model/redirectUri';
import type { ISberpollStatus } from '../model/types';
import { t } from '../i18n';

export type OnboardingStepKey = 'account' | 'sberapi' | 'keys' | 'cert' | 'oauth';

const SBER_BUSINESS_URL = 'https://sbi.sberbank.ru:9443';
const STEP_ORDER: readonly OnboardingStepKey[] = ['account', 'sberapi', 'keys', 'cert', 'oauth'];

const props = defineProps<{
  status: ISberpollStatus | null;
  coopname: string;
  initialStep?: OnboardingStepKey;
  canCancel?: boolean;
}>();

const emit = defineEmits<{
  updated: [status: ISberpollStatus];
  cancel: [];
}>();

const activeStep = ref<OnboardingStepKey>(props.initialStep ?? 'account');
const savingKeys = ref(false);
const uploadingCert = ref(false);
const startingOAuth = ref(false);

const p12InputRef = ref<HTMLInputElement | null>(null);
const selectedFileName = ref('');
const selectedP12Base64 = ref('');
const readingFile = ref(false);
const p12Passphrase = ref('');

const form = reactive({
  accountNumber: '',
  clientId: '',
  clientSecret: '',
});

const redirectUri = computed(() => buildSberpollRedirectUri(props.coopname));
const displayAccountNumber = computed(() => (form.accountNumber || props.status?.accountNumber || '').trim());
const accountValid = computed(() => /^\d{20}$/.test(form.accountNumber.trim()));
const keysSaved = computed(() => Boolean(props.status?.accountNumber && props.status?.hasClientId && props.status?.hasClientSecret));
const certSaved = computed(() => Boolean(props.status?.hasCertificate));
const readyForOAuth = computed(() => keysSaved.value && certSaved.value);

const steps = computed<StepperStep[]>(() => [
  {
    key: 'account',
    label: t('sberpoll.onboarding.step1Title'),
    description: t('sberpoll.onboarding.step1Desc'),
  },
  {
    key: 'sberapi',
    label: t('sberpoll.onboarding.step2Title'),
    description: t('sberpoll.onboarding.step2Desc'),
    disabled: !accountValid.value,
  },
  {
    key: 'keys',
    label: t('sberpoll.onboarding.step3Title'),
    description: t('sberpoll.onboarding.step3Desc'),
    disabled: !accountValid.value,
  },
  {
    key: 'cert',
    label: t('sberpoll.onboarding.step4Title'),
    description: t('sberpoll.onboarding.step4Desc'),
    disabled: !keysSaved.value,
  },
  {
    key: 'oauth',
    label: t('sberpoll.onboarding.step5Title'),
    description: t('sberpoll.onboarding.step5Desc'),
    disabled: !readyForOAuth.value,
  },
]);

const completedSteps = computed<string[]>(() => {
  const activeIdx = STEP_ORDER.indexOf(activeStep.value);
  const done: string[] = [];
  if (accountValid.value && activeIdx > 0) done.push('account');
  if (activeIdx > 1 || keysSaved.value) done.push('sberapi');
  if (keysSaved.value) done.push('keys');
  if (certSaved.value) done.push('cert');
  if (props.status?.configured) done.push('oauth');
  return done;
});

const certRowHint = computed(() => {
  if (props.status?.p12ExpiresAt) {
    return t('sberpoll.onboarding.certReady', { date: formatSberpollDate(props.status.p12ExpiresAt) });
  }
  return t('sberpoll.settingsPage.p12FileHint');
});

const certSummaryValue = computed(() => {
  if (!props.status?.p12ExpiresAt) return t('sberpoll.settingsPage.metric.certificateMissing');
  const cn = props.status.certificateSubjectCn ? `${props.status.certificateSubjectCn} · ` : '';
  return `${cn}${formatSberpollDate(props.status.p12ExpiresAt)}`;
});

const canSubmitKeys = computed(() => {
  const clientIdOk = Boolean(form.clientId.trim() || props.status?.hasClientId);
  const clientSecretOk = Boolean(form.clientSecret.trim() || props.status?.hasClientSecret);
  return accountValid.value && clientIdOk && clientSecretOk;
});

const canSubmitCert = computed(() => {
  if (readingFile.value) return false;
  if (selectedP12Base64.value) return p12Passphrase.value.length > 0;
  return certSaved.value;
});

const certNextBtnLabel = computed(() =>
  selectedP12Base64.value
    ? t('sberpoll.onboarding.nextToOAuthBtn')
    : t('sberpoll.onboarding.skipCertNextBtn'),
);

watch(
  () => props.status,
  (next) => {
    if (!next) return;
    if (!form.accountNumber && next.accountNumber) {
      form.accountNumber = next.accountNumber;
    }
    if (!props.initialStep && activeStep.value === 'account' && !next.configured) {
      if (readyForOAuth.value) {
        activeStep.value = 'oauth';
      } else if (keysSaved.value) {
        activeStep.value = 'cert';
      }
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
  if (STEP_ORDER.includes(key as OnboardingStepKey)) {
    activeStep.value = key as OnboardingStepKey;
  }
}

function openSberBusiness(): void {
  if (typeof window !== 'undefined') {
    window.open(SBER_BUSINESS_URL, '_blank', 'noopener,noreferrer');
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

async function saveKeysAndContinue(): Promise<void> {
  savingKeys.value = true;
  try {
    const updated = await sberpollApi.configureCredentials({
      accountNumber: form.accountNumber.trim(),
      clientId: form.clientId.trim() || undefined,
      clientSecret: form.clientSecret.trim() || undefined,
    });
    form.clientId = '';
    form.clientSecret = '';
    emit('updated', updated);
    SuccessAlert(t('sberpoll.settingsPage.savedSuccess'));
    activeStep.value = 'cert';
  } catch (err: unknown) {
    FailAlert(extractGraphQLErrorMessages(err));
  } finally {
    savingKeys.value = false;
  }
}

async function uploadCertAndContinue(): Promise<void> {
  if (!selectedP12Base64.value) {
    if (certSaved.value) activeStep.value = 'oauth';
    return;
  }
  uploadingCert.value = true;
  try {
    const updated = await sberpollApi.uploadCertificate({
      p12Base64: selectedP12Base64.value,
      passphrase: p12Passphrase.value,
    });
    selectedP12Base64.value = '';
    selectedFileName.value = '';
    p12Passphrase.value = '';
    emit('updated', updated);
    SuccessAlert(t('sberpoll.settingsPage.savedSuccess'));
    activeStep.value = 'oauth';
  } catch (err: unknown) {
    FailAlert(extractGraphQLErrorMessages(err));
  } finally {
    uploadingCert.value = false;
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
  padding: var(--p-6);
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}

.sberpoll-wizard__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-4);
  flex-wrap: wrap;
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.sberpoll-wizard__stepper {
  padding-top: var(--p-2);
}

.sberpoll-wizard__head-meta {
  display: flex;
  align-items: center;
  gap: var(--p-2);
  flex-wrap: wrap;
}

.sberpoll-wizard__title {
  font-size: var(--p-fs-h2);
  font-weight: 600;
  color: var(--p-ink);
}

.sberpoll-wizard__sub {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-2);
  margin-top: var(--p-1);
}

.sberpoll-step {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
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
  gap: var(--p-3);
  padding: var(--p-4);
  border-radius: var(--p-r-md);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
}

.sberpoll-guide__head {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

.sberpoll-guide__list {
  margin: 0;
  padding-left: var(--p-5);
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body-sm);
  color: var(--p-ink-1);
}

.sberpoll-oauth-summary {
  padding: var(--p-4);
  border-radius: var(--p-r-md);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);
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
