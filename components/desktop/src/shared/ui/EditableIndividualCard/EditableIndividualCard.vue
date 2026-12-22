<template lang="pug">
BaseForm.editable-card(ref='form', v-if='data', @submit='saveChanges')
  section.editable-card__section
    h4.editable-card__section-title {{ $t('participants.participantDetails.personalSection') }}
    BaseInput(
      v-model='data.last_name',
      :label='$t("ui.editableIndividualCard.lastNameLabel")',
      :readonly='readonly',
      :error='fieldError("last_name")',
      autocomplete='off'
    )
    .editable-card__grid
      BaseInput(
        v-model='data.first_name',
        :label='$t("ui.editableIndividualCard.firstNameLabel")',
        :readonly='readonly',
        :error='fieldError("first_name")',
        autocomplete='off'
      )
      BaseInput(
        v-model='data.middle_name',
        :label='$t("ui.editableIndividualCard.middleNameLabel")',
        :readonly='readonly',
        :error='fieldError("middle_name")',
        autocomplete='off'
      )
    .editable-card__grid
      BaseInput(
        v-model='data.birthdate',
        mask='date',
        :label='$t("ui.editableIndividualCard.birthDateLabel")',
        :placeholder='$t("ui.editableIndividualCard.birthDatePlaceholder")',
        :readonly='readonly',
        :error='fieldError("birthdate")',
        autocomplete='off'
      )
        template(#append)
          q-icon.cursor-pointer(v-if='!readonly', name='event', size='18px')
            q-popup-proxy(cover, transition-show='scale', transition-hide='scale')
              q-date(v-model='data.birthdate')
                .row.items-center.justify-end
                  BaseButton(v-close-popup, variant='ghost', size='sm') {{ $t('common.action.close') }}
      BaseInput(
        v-model='data.phone',
        :label='$t("ui.editableIndividualCard.phoneLabel")',
        :readonly='readonly',
        :error='fieldError("phone")',
        autocomplete='off'
      )
    BaseInput(
      v-model='data.email',
      type='email',
      label='Email',
      :readonly='readonly',
      :error='fieldError("email")',
      autocomplete='off'
    )
    AddressInput(
      dense,
      v-model='data.full_address',
      v-model:address-id='addressId',
      :label='$t("ui.editableIndividualCard.addressLabel")',
      :readonly='readonly'
    )

  section.editable-card__section(v-if='data.passport')
    h4.editable-card__section-title {{ $t('participants.participantDetails.passportSection') }}
    .editable-card__grid
      BaseInput(
        :model-value='data.passport.series',
        mask='####',
        mono,
        :label='$t("ui.editableIndividualCard.passportSeriesLabel")',
        :readonly='readonly',
        :error='fieldError("passport_series")',
        autocomplete='off',
        @update:model-value='onPassportNumber("series", $event)'
      )
      BaseInput(
        :model-value='data.passport.number',
        mask='######',
        mono,
        :label='$t("ui.editableIndividualCard.passportNumberLabel")',
        :readonly='readonly',
        :error='fieldError("passport_number")',
        autocomplete='off',
        @update:model-value='onPassportNumber("number", $event)'
      )
    .editable-card__grid
      BaseInput(
        v-model='data.passport.code',
        mask='###-###',
        mono,
        :label='$t("ui.editableIndividualCard.deptCodeLabel")',
        :readonly='readonly',
        :error='fieldError("passport_code")',
        autocomplete='off'
      )
      BaseInput(
        v-model='data.passport.issued_at',
        mask='date',
        :label='$t("ui.editableIndividualCard.issueDateLabel")',
        :readonly='readonly',
        :error='fieldError("passport_issued_at")',
        autocomplete='off'
      )
        template(#append)
          q-icon.cursor-pointer(v-if='!readonly', name='event', size='18px')
            q-popup-proxy(cover, transition-show='scale', transition-hide='scale')
              q-date(v-model='data.passport.issued_at')
                .row.items-center.justify-end
                  BaseButton(v-close-popup, variant='ghost', size='sm') {{ $t('common.action.close') }}
    BaseInput(
      v-model='data.passport.issued_by',
      :label='$t("ui.editableIndividualCard.issuedByLabel")',
      :readonly='readonly',
      :error='fieldError("passport_issued_by")',
      autocomplete='off'
    )

  EditableActions(
    v-if='!readonly',
    :is-editing='isEditing',
    :is-disabled='isDisabled',
    :loading='isSaving',
    sticky,
    @save='saveChanges',
    @cancel='cancelChanges'
  )
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import { BaseButton, BaseForm, BaseInput } from '@coopenomics/ui-kit';
import { AddressInput } from 'src/shared/ui/AddressInput';
import { useEditableData } from 'src/shared/lib/composables/useEditableData';
import { validEmail } from 'src/shared/lib/utils/validEmailRule';
import { validatePersonalName, notEmpty, runFieldRules, validSlashDate } from 'src/shared/lib/utils';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { type IUpdateAccountInput, useUpdateAccount } from 'src/features/Account/UpdateAccount/model';
import { EditableActions } from 'src/shared/ui/EditableActions';
import { type IIndividualData } from 'src/entities/Account/types';
import { t } from 'src/shared/i18n';

const { updateAccount } = useUpdateAccount();

const props = defineProps({
  participantData: {
    type: Object as () => IIndividualData,
    required: true,
  },
  readonly: {
    type: Boolean,
    default: false,
  },
});

const localParticipantData = ref(props.participantData);
const form = ref();
const emit = defineEmits(['update']);

// Код адреса из подсказок реестра: изменённый адрес сервер сверяет с реестром.
const addressId = ref<string | null>(null);

const handleSave = async (): Promise<boolean> => {
  try {
    const account_data: IUpdateAccountInput = {
      username: props.participantData.username,
      individual_data: data.value,
      ...(addressId.value ? { address_id: addressId.value } : {}),
    };
    await updateAccount(account_data);
    emit('update', JSON.parse(JSON.stringify(data.value)));
    SuccessAlert(t('ui.editableIndividualCard.updatedText'));
    return true;
  } catch (e: unknown) {
    FailAlert(e);
    return false;
  }
};

const validateFields = (): boolean => Object.values(errors.value).every((err) => !err);

const {
  editableData: data,
  isEditing,
  isDisabled,
  isSaving,
  saveChanges,
  cancelChanges,
} = useEditableData(localParticipantData.value, handleSave, form, validateFields);

const errors = computed<Record<string, string | undefined>>(() => {
  const d = data.value;
  const passport = d.passport;
  return {
    email: runFieldRules(d.email, [validEmail]),
    last_name: runFieldRules(d.last_name, [notEmpty, validatePersonalName]),
    first_name: runFieldRules(d.first_name, [notEmpty]),
    middle_name: runFieldRules(d.middle_name, [validatePersonalName]),
    birthdate: runFieldRules(d.birthdate, [notEmpty, validSlashDate]),
    phone: runFieldRules(d.phone, [notEmpty]),
    passport_code: passport
      ? runFieldRules(passport.code, [
          notEmpty,
          (val: string) => val.length === 7 || t('ui.editableIndividualCard.deptCodeError'),
        ])
      : undefined,
    passport_series: passport
      ? runFieldRules(String(passport.series ?? ''), [
          notEmpty,
          (val: string) => val.length === 4 || t('ui.editableIndividualCard.passportSeriesError'),
        ])
      : undefined,
    passport_number: passport
      ? runFieldRules(String(passport.number ?? ''), [
          notEmpty,
          (val: string) => val.length === 6 || t('ui.editableIndividualCard.passportNumberError'),
        ])
      : undefined,
    passport_issued_at: passport ? runFieldRules(passport.issued_at, [notEmpty, validSlashDate]) : undefined,
    passport_issued_by: passport ? runFieldRules(passport.issued_by, [notEmpty]) : undefined,
  };
});

const fieldError = (key: string): string | undefined =>
  isEditing.value ? errors.value[key] : undefined;

const onPassportNumber = (field: 'series' | 'number', val: string): void => {
  if (!data.value.passport) return;
  const num = Number(val);
  data.value.passport[field] = Number.isNaN(num) ? 0 : num;
};
</script>

<style lang="scss" scoped>
@use 'src/shared/ui/EditableActions/editable-card';
</style>
