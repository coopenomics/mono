<template lang="pug">
BaseButton(
  variant='primary',
  size='sm',
  @click='openDialog'
)
  template(#icon-left)
    q-icon(name='add', size='18px')
  | {{ $t('paymentMethod.addPaymentButton.buttonLabel') }}

BaseDialog(
  v-model='showDialog',
  :title='$t("paymentMethod.addPaymentButton.title")',
  size='md',
  @update:model-value='(v) => !v && reset()'
)
  .add-pm-form
    BaseSelect(
      v-model='methodType',
      :options='methodOptions',
      :label='$t("paymentMethod.addPaymentButton.methodLabel")',
      required
    )

    template(v-if='methodType === "sbp"')
      BaseInput(
        v-model='sbp.phone',
        type='tel',
        mask='+7 (###) ###-##-##',
        placeholder='+7 (999) 123-45-67',
        :label='$t("paymentMethod.addPaymentButton.phoneLabel")',
        :hint='$t("paymentMethod.addPaymentButton.recipientNameHint")',
        :error='errors.phone',
        required,
        autocomplete='off',
        @update:model-value='errors.phone = ""'
      )
      BaseInput(
        v-model='sbp.bank_name',
        :label='$t("paymentMethod.addPaymentButton.sbpBankLabel")',
        :hint='$t("paymentMethod.addPaymentButton.sbpBankHint")',
        :error='errors.sbpBank',
        required,
        autocomplete='off',
        @update:model-value='errors.sbpBank = ""'
      )

    template(v-else-if='methodType === "bank_transfer"')
      BaseSelect(
        v-model='bank.currency',
        :options='currencyOptions',
        :label='$t("paymentMethod.addPaymentButton.currencyLabel")',
        required
      )
      BaseInput(
        v-model='bank.bank_name',
        :label='$t("paymentMethod.addPaymentButton.bankNameLabel")',
        :error='errors.bankName',
        required,
        autocomplete='off',
        @update:model-value='errors.bankName = ""'
      )
      BaseInput(
        v-model='bank.account_number',
        mask='####################',
        mono,
        :label='$t("paymentMethod.addPaymentButton.accountNumberLabel")',
        :hint='$t("paymentMethod.addPaymentButton.recipientNameHint")',
        :error='errors.accountNumber',
        required,
        autocomplete='off',
        @update:model-value='errors.accountNumber = ""'
      )
      BaseInput(
        v-model='bank.details.bik',
        mask='#########',
        mono,
        :label='$t("paymentMethod.addPaymentButton.bikLabel")',
        :error='errors.bik',
        required,
        autocomplete='off',
        @update:model-value='errors.bik = ""'
      )
      BaseInput(
        v-model='bank.details.corr',
        mask='####################',
        mono,
        :label='$t("paymentMethod.addPaymentButton.correspondentAccountLabel")',
        :error='errors.corr',
        required,
        autocomplete='off',
        @update:model-value='errors.corr = ""'
      )

  template(#footer)
    BaseButton(variant='ghost', :disabled='isSubmitting', @click='showDialog = false')
      | {{ $t('paymentMethod.addPaymentButton.cancel') }}
    BaseButton(variant='primary', :loading='isSubmitting', @click='handlerSubmit')
      | {{ $t('common.action.save') }}
</template>

<script lang="ts" setup>
import { reactive, ref } from 'vue';
import { BaseButton, BaseDialog, BaseInput, BaseSelect } from '@coopenomics/ui-kit';
import type { BaseSelectOption } from '@coopenomics/ui-kit';
import { FailAlert } from 'src/shared/api';
import { t } from 'src/shared/i18n';
import { useAddPaymentMethod } from '../model';

const props = defineProps({
  username: {
    type: String,
    required: true,
  },
  micro: {
    type: Boolean,
    default: false,
  },
});

const methodType = ref<'sbp' | 'bank_transfer'>('sbp');
const showDialog = ref(false);
const isSubmitting = ref(false);

const methodOptions: BaseSelectOption[] = [
  { value: 'sbp', label: t('paymentMethod.addPaymentButton.methodSbp') },
  { value: 'bank_transfer', label: t('paymentMethod.addPaymentButton.methodBankTransfer') },
];

const currencyOptions: BaseSelectOption[] = [
  { value: 'RUB', label: 'RUB' },
];

const sbp = reactive({ phone: '', bank_name: '' });
const bank = reactive({
  account_number: '',
  bank_name: '',
  currency: 'RUB',
  details: { bik: '', corr: '' },
});

const errors = reactive({
  phone: '',
  sbpBank: '',
  bankName: '',
  accountNumber: '',
  bik: '',
  corr: '',
});

function clearErrors(): void {
  errors.phone = '';
  errors.sbpBank = '';
  errors.bankName = '';
  errors.accountNumber = '';
  errors.bik = '';
  errors.corr = '';
}

function reset(): void {
  methodType.value = 'sbp';
  sbp.phone = '';
  sbp.bank_name = '';
  bank.account_number = '';
  bank.bank_name = '';
  bank.currency = 'RUB';
  bank.details.bik = '';
  bank.details.corr = '';
  clearErrors();
}

function openDialog(): void {
  reset();
  showDialog.value = true;
}

function validate(): boolean {
  clearErrors();
  const req = t('paymentMethod.addPaymentButton.requiredFieldError');
  if (methodType.value === 'sbp') {
    const digits = sbp.phone.replace(/\D/g, '');
    if (digits.length < 11) errors.phone = req;
    if (!sbp.bank_name.trim()) errors.sbpBank = req;
    return !errors.phone && !errors.sbpBank;
  }
  if (!bank.bank_name.trim()) errors.bankName = req;
  if (!bank.account_number.trim()) errors.accountNumber = req;
  else if (bank.account_number.trim().length !== 20) errors.accountNumber = t('paymentMethod.addPaymentButton.expect20DigitsError');
  if (!bank.details.bik.trim()) errors.bik = req;
  else if (bank.details.bik.trim().length !== 9) errors.bik = t('paymentMethod.addPaymentButton.expect9DigitsError');
  if (!bank.details.corr.trim()) errors.corr = req;
  else if (bank.details.corr.trim().length !== 20) errors.corr = t('paymentMethod.addPaymentButton.expect20DigitsError');
  return !errors.bankName && !errors.accountNumber && !errors.bik && !errors.corr;
}

const { addPaymentMethod } = useAddPaymentMethod();

async function handlerSubmit(): Promise<void> {
  if (!validate()) return;
  isSubmitting.value = true;
  try {
    const paymentData: Record<string, unknown> = {
      username: props.username,
      is_default: false,
    };

    if (methodType.value === 'sbp') {
      paymentData.sbp_data = {
        phone: sbp.phone,
        bank_name: sbp.bank_name.trim(),
      };
    } else {
      paymentData.bank_transfer_data = {
        account_number: bank.account_number.trim(),
        bank_name: bank.bank_name.trim(),
        currency: bank.currency,
        details: {
          bik: bank.details.bik.trim(),
          corr: bank.details.corr.trim(),
        },
      };
    }

    await addPaymentMethod(paymentData as never);
    showDialog.value = false;
    reset();
  } catch (e: unknown) {
    FailAlert(e);
  } finally {
    isSubmitting.value = false;
  }
}
</script>

<style scoped lang="scss">
.add-pm-form {
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
  padding-bottom: var(--p-2, 8px);
}
</style>
