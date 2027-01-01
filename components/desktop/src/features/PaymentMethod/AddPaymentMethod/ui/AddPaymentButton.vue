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
  form.add-pm-form(@submit.prevent='handlerSubmit')
    //- Компактный переключатель способа: два варианта на виду без лишнего выпадающего списка.
    .add-pm-switch(role='tablist')
      button.add-pm-switch__btn(
        type='button',
        role='tab',
        :aria-selected='methodType === "sbp"',
        :class='{ "add-pm-switch__btn--active": methodType === "sbp" }',
        @click='selectType("sbp")'
      )
        q-icon(name='smartphone', size='16px')
        span {{ $t('user.paymentMethods.sbpShort') }}
      button.add-pm-switch__btn(
        type='button',
        role='tab',
        :aria-selected='methodType === "bank_transfer"',
        :class='{ "add-pm-switch__btn--active": methodType === "bank_transfer" }',
        @click='selectType("bank_transfer")'
      )
        q-icon(name='account_balance', size='16px')
        span {{ $t('paymentMethod.addPaymentButton.methodBankTransfer') }}

    //- Поля СБП: два компактных поля с ровным ритмом.
    .add-pm-fields(v-if='methodType === "sbp"')
      BaseInput(
        v-model='sbp.phone',
        type='tel',
        mask='+7 (###) ###-##-##',
        placeholder='+7 (999) 123-45-67',
        :label='$t("paymentMethod.addPaymentButton.phoneLabel")',
        :error='errors.phone',
        required,
        autocomplete='off',
        @update:model-value='errors.phone = ""'
      )
      BaseInput(
        v-model='sbp.bank_name',
        :label='$t("paymentMethod.addPaymentButton.sbpBankLabel")',
        :error='errors.sbpBank',
        required,
        autocomplete='off',
        @update:model-value='errors.sbpBank = ""'
      )

    //- Банковский перевод: три компактных ряда вместо шести этажей.
    .add-pm-fields(v-else)
      .add-pm-row.add-pm-row--bank
        BaseInput(
          v-model='bank.bank_name',
          :label='$t("paymentMethod.addPaymentButton.bankNameLabel")',
          :error='errors.bankName',
          required,
          autocomplete='off',
          @update:model-value='errors.bankName = ""'
        )
        BaseSelect(
          v-model='bank.currency',
          :options='currencyOptions',
          :label='$t("user.paymentMethods.currencyLabel")',
          required
        )
      BaseInput(
        v-model='bank.account_number',
        mask='####################',
        mono,
        :label='$t("paymentMethod.addPaymentButton.accountNumberLabel")',
        :error='errors.accountNumber',
        required,
        autocomplete='off',
        @update:model-value='errors.accountNumber = ""'
      )
      .add-pm-row.add-pm-row--codes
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

    p.add-pm-note {{ $t('paymentMethod.addPaymentButton.recipientNameHint') }}
    //- Кнопка в подвале диалога стоит вне <form>, поэтому скрытый submit
    //- сохраняет привычную отправку формы по Enter из любого поля ввода.
    button(type='submit', hidden)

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
import { useAddPaymentMethod, type IAddPaymentMethodInput } from '../model';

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

function selectType(next: 'sbp' | 'bank_transfer'): void {
  if (methodType.value === next) return;
  methodType.value = next;
  clearErrors();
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

function validateDigitField(value: string, expectedLength: number, lengthError: string): string {
  const trimmed = value.trim();
  if (!trimmed) return t('paymentMethod.addPaymentButton.requiredFieldError');
  if (trimmed.length !== expectedLength) return lengthError;
  return '';
}

function validateSbp(): boolean {
  const req = t('paymentMethod.addPaymentButton.requiredFieldError');
  const digits = sbp.phone.replace(/\D/g, '');
  if (digits.length < 11) errors.phone = req;
  if (!sbp.bank_name.trim()) errors.sbpBank = req;
  return !errors.phone && !errors.sbpBank;
}

function validateBank(): boolean {
  const req = t('paymentMethod.addPaymentButton.requiredFieldError');
  const expect20 = t('paymentMethod.addPaymentButton.expect20DigitsError');
  const expect9 = t('paymentMethod.addPaymentButton.expect9DigitsError');
  if (!bank.bank_name.trim()) errors.bankName = req;
  errors.accountNumber = validateDigitField(bank.account_number, 20, expect20);
  errors.bik = validateDigitField(bank.details.bik, 9, expect9);
  errors.corr = validateDigitField(bank.details.corr, 20, expect20);
  return !errors.bankName && !errors.accountNumber && !errors.bik && !errors.corr;
}

function validate(): boolean {
  clearErrors();
  return methodType.value === 'sbp' ? validateSbp() : validateBank();
}

const { addPaymentMethod } = useAddPaymentMethod();

async function handlerSubmit(): Promise<void> {
  if (isSubmitting.value || !validate()) return;
  isSubmitting.value = true;
  try {
    const paymentData: IAddPaymentMethodInput = {
      username: props.username,
      is_default: false,
      ...(methodType.value === 'sbp'
        ? {
            sbp_data: {
              phone: sbp.phone,
              bank_name: sbp.bank_name.trim(),
            },
          }
        : {
            bank_transfer_data: {
              account_number: bank.account_number.trim(),
              bank_name: bank.bank_name.trim(),
              currency: bank.currency,
              details: {
                bik: bank.details.bik.trim(),
                corr: bank.details.corr.trim(),
              },
            },
          }),
    };

    await addPaymentMethod(paymentData);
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
}

// Сегментированный переключатель способа: аккуратная плоская плашка по канону.
.add-pm-switch {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--p-1, 4px);
  padding: var(--p-1, 4px);
  border-radius: var(--p-r-sm, 8px);
  background: var(--p-surface-2);
  border: 1px solid var(--p-line);

  &__btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--p-2, 8px);
    height: 36px;
    padding: 0 var(--p-3, 12px);
    border: 1px solid transparent;
    border-radius: var(--p-r-xs, 6px);
    background: transparent;
    color: var(--p-ink-2);
    font-family: inherit;
    font-size: var(--p-fs-body-sm, 13px);
    font-weight: 500;
    cursor: pointer;
    transition: background var(--p-dur-fast, 120ms), color var(--p-dur-fast, 120ms), border-color var(--p-dur-fast, 120ms);

    &:hover:not(&--active) {
      color: var(--p-ink);
    }

    &:focus-visible {
      outline: none;
      box-shadow: var(--p-focus-ring);
    }

    &--active {
      background: var(--p-surface);
      color: var(--p-primary);
      border-color: var(--p-line-1);
      box-shadow: var(--p-shadow-card);
      font-weight: 600;
    }
  }
}

// BaseInput/BaseSelect уже держат 20px резерв под ошибку, поэтому gap минимальный.
.add-pm-fields {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
}

.add-pm-row {
  display: grid;
  gap: var(--p-3, 12px);
  align-items: start;

  &--bank {
    grid-template-columns: minmax(0, 1fr) 104px;
  }

  &--codes {
    grid-template-columns: 148px minmax(0, 1fr);
  }
}

.add-pm-note {
  margin: calc(-1 * var(--p-2, 8px)) 0 0;
  font-size: var(--p-fs-meta, 12px);
  line-height: var(--p-lh-meta, 1.4);
  color: var(--p-ink-3);
}

@media (max-width: 520px) {
  .add-pm-row--bank,
  .add-pm-row--codes {
    grid-template-columns: 1fr;
    gap: var(--p-1, 4px);
  }
}
</style>
