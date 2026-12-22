<template lang="pug">
BaseForm.editable-card(ref='form', v-if='data', @submit='saveChanges')
  section.editable-card__section
    h4.editable-card__section-title {{ $t('participants.participantDetails.personalSection') }}
    BaseInput(
      v-model='data.last_name',
      :label='$t("ui.editableEntrepreneurCard.lastNameLabel")',
      :readonly='readonly',
      :error='fieldError("last_name")',
      autocomplete='off'
    )
    .editable-card__grid
      BaseInput(
        v-model='data.first_name',
        :label='$t("ui.editableEntrepreneurCard.firstNameLabel")',
        :readonly='readonly',
        :error='fieldError("first_name")',
        autocomplete='off'
      )
      BaseInput(
        v-model='data.middle_name',
        :label='$t("ui.editableEntrepreneurCard.middleNameLabel")',
        :readonly='readonly',
        :error='fieldError("middle_name")',
        autocomplete='off'
      )
    .editable-card__grid
      BaseInput(
        v-model='data.birthdate',
        mask='date',
        :label='$t("ui.editableEntrepreneurCard.birthDateLabel")',
        :placeholder='$t("ui.editableEntrepreneurCard.birthDatePlaceholder")',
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
        mask='+7 (###) ###-##-##',
        :label='$t("ui.editableEntrepreneurCard.phoneLabel")',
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

  section.editable-card__section
    h4.editable-card__section-title {{ $t('participants.participantDetails.requisitesSection') }}
    .editable-card__grid
      BaseSelect(
        v-model='data.country',
        :label='$t("ui.editableEntrepreneurCard.countryLabel")',
        :options='countryOptions',
        :disabled='readonly',
        :error='fieldError("country")'
      )
      BaseInput(
        v-model='data.city',
        :label='$t("ui.editableEntrepreneurCard.cityLabel")',
        :readonly='readonly',
        :error='fieldError("city")',
        autocomplete='off'
      )
    AddressInput(
      dense,
      v-model='data.full_address',
      v-model:address-id='addressId',
      :country='data.country',
      :label='$t("ui.editableEntrepreneurCard.addressLabel")',
      :readonly='readonly'
    )
    .editable-card__grid
      BaseInput(
        v-model='data.details.inn',
        mask='############',
        mono,
        :label='$t("ui.editableEntrepreneurCard.innLabel")',
        :readonly='readonly',
        :error='fieldError("inn")',
        autocomplete='off'
      )
      BaseInput(
        v-model='data.details.ogrn',
        mask='###############',
        mono,
        :label='$t("ui.editableEntrepreneurCard.ogrnipLabel")',
        :readonly='readonly',
        :error='fieldError("ogrn")',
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

<script setup lang="ts">
import { computed, ref } from 'vue';
import { BaseButton, BaseForm, BaseInput, BaseSelect } from '@coopenomics/ui-kit';
import { AddressInput } from 'src/shared/ui/AddressInput';
import { useEditableData } from 'src/shared/lib/composables/useEditableData';
import { validEmail } from 'src/shared/lib/utils/validEmailRule';
import {
  notEmpty,
  notEmptyPhone,
  runFieldRules,
  validatePersonalName,
  validSlashDate,
} from 'src/shared/lib/utils';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { EditableActions } from 'src/shared/ui/EditableActions';
import { type IUpdateAccountInput, useUpdateAccount } from 'src/features/Account/UpdateAccount/model';
import { type IEntrepreneurData } from 'src/entities/Account/types';
import { t } from 'src/shared/i18n';

const emit = defineEmits(['update']);
const { updateAccount } = useUpdateAccount();

const props = defineProps({
  participantData: {
    type: Object as () => IEntrepreneurData,
    required: true,
  },
  readonly: {
    type: Boolean,
    default: false,
  },
});

const localEntrepreneurData = ref(props.participantData);
const form = ref();
const addressId = ref<string | null>(null);

const countryOptions = computed(() => [
  {
    label: t('ui.editableEntrepreneurCard.russiaOptionLabel'),
    value: t('ui.editableEntrepreneurCard.russiaOptionLabel'),
  },
]);

const handleSave = async (): Promise<boolean> => {
  try {
    const account_data: IUpdateAccountInput = {
      username: props.participantData.username,
      entrepreneur_data: data.value as IUpdateAccountInput['entrepreneur_data'],
      ...(addressId.value ? { address_id: addressId.value } : {}),
    };
    await updateAccount(account_data);
    emit('update', JSON.parse(JSON.stringify(data.value)));
    SuccessAlert(t('ui.editableEntrepreneurCard.updatedText'));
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
} = useEditableData(localEntrepreneurData.value, handleSave, form, validateFields);

const errors = computed<Record<string, string | undefined>>(() => {
  const d = data.value;
  return {
    email: runFieldRules(d.email, [validEmail]),
    last_name: runFieldRules(d.last_name, [notEmpty, validatePersonalName]),
    first_name: runFieldRules(d.first_name, [notEmpty, validatePersonalName]),
    middle_name: runFieldRules(d.middle_name, [validatePersonalName]),
    birthdate: runFieldRules(d.birthdate, [notEmpty, validSlashDate]),
    phone: runFieldRules(d.phone, [notEmpty, notEmptyPhone]),
    country: runFieldRules(d.country, [notEmpty]),
    city: runFieldRules(d.city, [notEmpty]),
    inn: runFieldRules(d.details.inn, [
      notEmpty,
      (val: string) => val.length === 10 || val.length === 12 || t('ui.editableEntrepreneurCard.innError'),
    ]),
    ogrn: runFieldRules(d.details.ogrn, [
      notEmpty,
      (val: string) => val.length === 13 || val.length === 15 || t('ui.editableEntrepreneurCard.ogrnipError'),
    ]),
  };
});

const fieldError = (key: string): string | undefined =>
  isEditing.value ? errors.value[key] : undefined;
</script>

<style lang="scss" scoped>
@use 'src/shared/ui/EditableActions/editable-card';
</style>
