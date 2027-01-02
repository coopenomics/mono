<template lang="pug">
BaseForm(ref="form")
  BaseInput(
    v-model="data.data.bank_name"
    :label="$t('bankDetailsCard.bankDetailsCard.bankNameLabel')"
    :placeholder="$t('bankDetailsCard.bankDetailsCard.bankNamePlaceholder')"
    :error="errors.bank_name"
    autocomplete="off"
  )
  BaseInput(
    v-model="data.data.details.corr"
    mask="####################"
    :label="$t('bankDetailsCard.bankDetailsCard.corrAccountLabel')"
    :placeholder="$t('bankDetailsCard.bankDetailsCard.placeholder20Digits')"
    :error="errors.corr"
    mono
    autocomplete="off"
  )
  BaseInput(
    v-model="data.data.details.bik"
    mask="#########"
    :label="$t('bankDetailsCard.bankDetailsCard.bikLabel')"
    :placeholder="$t('bankDetailsCard.bankDetailsCard.placeholder9Digits')"
    :error="errors.bik"
    mono
    autocomplete="off"
  )
  BaseInput(
    v-model="data.data.account_number"
    mask="####################"
    :label="$t('bankDetailsCard.bankDetailsCard.accountNumberLabel')"
    :placeholder="$t('bankDetailsCard.bankDetailsCard.placeholder20Digits')"
    :error="errors.account_number"
    mono
    autocomplete="off"
  )
  BaseSelect(
    v-model="data.data.currency"
    :label="$t('bankDetailsCard.bankDetailsCard.currencyLabel')"
    :options="currencyOptions"
    :error="errors.currency"
  )

  EditableActions(
    :isEditing="isEditing"
    :isDisabled="isDisabled"
    @save="saveChanges"
    @cancel="cancelChanges"
  )
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import { BaseForm, BaseInput, BaseSelect } from '@coopenomics/ui-kit';
import { useEditableData } from 'src/shared/lib/composables/useEditableData';
import type { Zeus } from '@coopenomics/sdk';
import { EditableActions } from 'src/shared/ui/EditableActions';
import { notEmpty, runFieldRules } from 'src/shared/lib/utils';
import { useUpdateBranchBankAccount } from 'src/features/PaymentMethod/UpdateBankAccount/model';
import { FailAlert } from 'src/shared/api';
import { t } from 'src/shared/i18n';

const props = defineProps({
  bankDetails: {
    type: Object as () => Zeus.ModelTypes['BankPaymentMethod'],
    required: true,
  },
});

const currencyOptions = [{ label: 'RUB', value: 'RUB' }];
const form = ref();

const handleSave = async (payload: Zeus.ModelTypes['BankPaymentMethod']) => {
  try {
    const { updateBankAccount } = useUpdateBranchBankAccount();
    await updateBankAccount(payload);
  } catch (e) {
    FailAlert(e);
  }
};

const { editableData: data, isEditing, isDisabled, saveChanges, cancelChanges } = useEditableData(
  props.bankDetails,
  handleSave,
  form,
  validateBankDetails,
);

const errors = computed(() => {
  const details = data.value?.data;
  return {
    bank_name: runFieldRules(details?.bank_name, [notEmpty]),
    corr: runFieldRules(details?.details?.corr, [
      notEmpty,
      (val: string) => val.length === 20 || t('bankDetailsCard.bankDetailsCard.corrAccountLengthError'),
    ]),
    bik: runFieldRules(details?.details?.bik, [
      notEmpty,
      (val: string) => val.length === 9 || t('bankDetailsCard.bankDetailsCard.bikLengthError'),
    ]),
    account_number: runFieldRules(details?.account_number, [
      notEmpty,
      (val: string) => val.length === 20 || t('bankDetailsCard.bankDetailsCard.accountNumberLengthError'),
    ]),
    currency: runFieldRules(details?.currency, [notEmpty]),
  };
});

function validateBankDetails(): boolean {
  return !Object.values(errors.value).some(Boolean);
}
</script>
