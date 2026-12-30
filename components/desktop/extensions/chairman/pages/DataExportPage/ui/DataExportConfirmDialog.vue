<template lang="pug">
BaseDialog(
  :model-value='modelValue'
  :title='$t("chairman.dataExportPage.confirmDialog.title")'
  size='sm'
  :close-on-backdrop='!submitting'
  :close-on-escape='!submitting'
  @update:model-value='onVisibleChange'
)
  .export-confirm
    p.export-confirm__lead(v-if='isTotp')
      | {{ $t('chairman.dataExportPage.confirmDialog.totpLead') }}
    p.export-confirm__lead(v-else)
      | {{ $t('chairman.dataExportPage.confirmDialog.emailLead', { email: challenge?.maskedEmail ?? '' }) }}

    .export-confirm__summary
      DataRow(
        align='spread'
        :label='$t("chairman.dataExportPage.confirmDialog.sectionsCountLabel")'
        :value='String(sectionsCount)'
      )
      DataRow(
        align='spread'
        :label='$t("chairman.dataExportPage.confirmDialog.formatLabel")'
        :value='formatLabel'
      )

    .export-confirm__otp
      OtpInput(
        v-model='code'
        :length='6'
        :error='errorText'
        :disabled='submitting'
        autofocus
        name='data-export-otp'
        @complete='onSubmit'
      )

    .export-confirm__resend(v-if='!isTotp')
      BaseButton(
        variant='secondary'
        size='sm'
        :disabled='cooldown > 0 || resending || submitting'
        :loading='resending'
        @click='onResend'
      )
        | {{ resendLabel }}

  template(#footer)
    .export-confirm__actions
      BaseButton(
        variant='ghost'
        :disabled='submitting'
        @click='onClose'
      ) {{ $t('common.action.cancel') }}
      BaseButton(
        variant='primary'
        :disabled='code.length !== 6 || submitting'
        :loading='submitting'
        @click='onSubmit'
      ) {{ $t('chairman.dataExportPage.confirmDialog.submitLabel') }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { BaseButton, BaseDialog, DataRow } from '@coopenomics/ui-kit';
import { OtpInput } from 'src/shared/ui/domain';
import { Zeus } from '@coopenomics/sdk';
import { t } from 'app/extensions/chairman/i18n';
import type { IDataExportChallenge } from 'app/extensions/chairman/entities/DataExport';
import { useResendCountdown } from 'app/extensions/chairman/entities/DataExport/model/useResendCountdown';

const props = defineProps<{
  modelValue: boolean;
  challenge: IDataExportChallenge | null;
  sectionsCount: number;
  formatLabel: string;
  submitting: boolean;
  resending: boolean;
  errorText: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  confirm: [code: string];
  resend: [];
}>();

const code = ref('');
const { seconds: cooldown, start: startCooldown, stop: stopTimer } = useResendCountdown();

const isTotp = computed(() => props.challenge?.method === Zeus.DataExportChallengeMethod.TOTP);

const resendLabel = computed(() =>
  cooldown.value > 0
    ? t('chairman.dataExportPage.confirmDialog.resendCountdown', { seconds: cooldown.value })
    : t('chairman.dataExportPage.confirmDialog.resendAction'),
);

watch(
  () => props.challenge,
  (next) => {
    if (!next) {
      stopTimer();
      code.value = '';
      cooldown.value = 0;
      return;
    }
    startCooldown(next.cooldownSeconds ?? 0);
  },
  { immediate: true },
);

watch(
  () => props.modelValue,
  (opened) => {
    if (opened) {
      code.value = '';
    } else {
      stopTimer();
    }
  },
);

watch(
  () => props.errorText,
  (next) => {
    if (next) {
      code.value = '';
    }
  },
);

function onVisibleChange(value: boolean): void {
  emit('update:modelValue', value);
}

function onClose(): void {
  emit('update:modelValue', false);
}

function onSubmit(): void {
  if (code.value.length !== 6 || props.submitting) return;
  emit('confirm', code.value);
}

function onResend(): void {
  emit('resend');
}
</script>

<style scoped lang="scss">
.export-confirm {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.export-confirm__lead {
  margin: 0;
  color: var(--p-ink-2);
  font-size: var(--p-fs-body-sm);
  line-height: var(--p-lh-body);
}

.export-confirm__summary {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  padding: var(--p-3) 0;
  border-top: 1px solid var(--p-line);
  border-bottom: 1px solid var(--p-line);
}

.export-confirm__otp {
  display: flex;
  justify-content: center;
  padding: var(--p-2) 0;
}

.export-confirm__resend {
  display: flex;
  justify-content: center;
}

.export-confirm__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--p-2);
  width: 100%;
}
</style>
