<template lang="pug">
BaseForm.editable-card(ref='form', v-if='data', @submit='saveChanges')
  section.editable-card__section
    h4.editable-card__section-title {{ $t('participants.participantDetails.organizationSection') }}
    BaseSelect(
      v-model='data.type',
      :label='$t("ui.editableOrganizationCard.typeLabel")',
      :options='orgTypeOptions',
      :disabled='readonly',
      :error='fieldError("type")'
    )
    BaseInput(
      v-model='data.short_name',
      :label='$t("ui.editableOrganizationCard.shortNameLabel")',
      :readonly='readonly',
      :error='fieldError("short_name")',
      autocomplete='off'
    )
    BaseInput(
      v-model='data.full_name',
      :label='$t("ui.editableOrganizationCard.fullNameLabel")',
      :readonly='readonly',
      :error='fieldError("full_name")',
      autocomplete='off'
    )
    .editable-card__grid
      BaseInput(
        v-model='data.email',
        type='email',
        label='Email',
        :readonly='readonly',
        :error='fieldError("email")',
        autocomplete='off'
      )
      BaseInput(
        v-model='data.phone',
        mask='+7 (###) ###-##-##',
        :label='$t("ui.editableOrganizationCard.phoneLabel")',
        :readonly='readonly',
        :error='fieldError("phone")',
        autocomplete='off'
      )

  section.editable-card__section
    h4.editable-card__section-title {{ $t('participants.participantDetails.representativeSection') }}
    BaseInput(
      v-model='data.represented_by.last_name',
      :label='$t("ui.editableOrganizationCard.repLastNameLabel")',
      :readonly='readonly',
      :error='fieldError("rep_last_name")',
      autocomplete='off'
    )
    .editable-card__grid
      BaseInput(
        v-model='data.represented_by.first_name',
        :label='$t("ui.editableOrganizationCard.repFirstNameLabel")',
        :readonly='readonly',
        :error='fieldError("rep_first_name")',
        autocomplete='off'
      )
      BaseInput(
        v-model='data.represented_by.middle_name',
        :label='$t("ui.editableOrganizationCard.repMiddleNameLabel")',
        :readonly='readonly',
        :error='fieldError("rep_middle_name")',
        autocomplete='off'
      )
    .editable-card__grid
      BaseInput(
        v-model='data.represented_by.position',
        :label='$t("ui.editableOrganizationCard.repPositionLabel")',
        :readonly='readonly',
        :error='fieldError("rep_position")',
        autocomplete='off'
      )
      BaseInput(
        v-model='data.represented_by.based_on',
        :label='$t("ui.editableOrganizationCard.basisLabel")',
        :readonly='readonly',
        :error='fieldError("rep_based_on")',
        autocomplete='off'
      )

  section.editable-card__section
    h4.editable-card__section-title {{ $t('participants.participantDetails.requisitesSection') }}
    .editable-card__grid
      BaseInput(
        v-model='data.country',
        :label='$t("ui.editableOrganizationCard.countryLabel")',
        :readonly='readonly',
        :error='fieldError("country")',
        autocomplete='off'
      )
      BaseInput(
        v-model='data.city',
        :label='$t("ui.editableOrganizationCard.cityLabel")',
        :readonly='readonly',
        :error='fieldError("city")',
        autocomplete='off'
      )
    AddressInput(
      dense,
      v-model='data.full_address',
      v-model:address-id='addressId',
      :country='data.country',
      :label='$t("ui.editableOrganizationCard.legalAddressLabel")',
      :readonly='readonly'
    )
    AddressInput(
      dense,
      v-model='data.fact_address',
      v-model:address-id='factAddressId',
      :country='data.country',
      :label='$t("ui.editableOrganizationCard.actualAddressLabel")',
      :readonly='readonly'
    )
    .editable-card__grid
      BaseInput(
        v-model='data.details.inn',
        mask='############',
        mono,
        :label='$t("ui.editableOrganizationCard.innLabel")',
        :readonly='readonly',
        :error='fieldError("inn")',
        autocomplete='off'
      )
      BaseInput(
        v-model='data.details.ogrn',
        mask='###############',
        mono,
        :label='$t("ui.editableOrganizationCard.ogrnLabel")',
        :readonly='readonly',
        :error='fieldError("ogrn")',
        autocomplete='off'
      )
    BaseInput(
      v-model='data.details.kpp',
      mask='#########',
      mono,
      :label='$t("ui.editableOrganizationCard.kppLabel")',
      :readonly='readonly',
      :error='fieldError("kpp")',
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
import { BaseForm, BaseInput, BaseSelect } from '@coopenomics/ui-kit';
import { AddressInput } from 'src/shared/ui/AddressInput';
import { useEditableData } from 'src/shared/lib/composables/useEditableData';
import {
  notEmpty,
  notEmptyPhone,
  runFieldRules,
  validatePersonalName,
} from 'src/shared/lib/utils';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { EditableActions } from 'src/shared/ui/EditableActions';
import {
  type IUpdateAccountInput,
  useUpdateAccount,
} from 'src/features/Account/UpdateAccount/model';
import { type IOrganizationData } from 'src/entities/Account/types';
import { validEmail } from 'src/shared/lib/utils/validEmailRule';
import { Zeus } from '@coopenomics/sdk';
import { t } from 'src/shared/i18n';

const emit = defineEmits(['update']);
const { updateAccount } = useUpdateAccount();

const props = defineProps({
  participantData: {
    type: Object as () => IOrganizationData,
    required: true,
  },
  readonly: {
    type: Boolean,
    default: false,
  },
});

const localOrganizationData = ref(props.participantData);
const form = ref();
const addressId = ref<string | null>(null);
const factAddressId = ref<string | null>(null);

const orgTypeOptions = computed(() => [
  { label: t('ui.editableOrganizationCard.typeConsumerOption'), value: Zeus.OrganizationType.COOP },
  { label: t('ui.editableOrganizationCard.typeProductionOption'), value: Zeus.OrganizationType.PRODCOOP },
  { label: t('ui.editableOrganizationCard.typeLlcOption'), value: Zeus.OrganizationType.OOO },
]);

const handleSave = async (): Promise<boolean> => {
  try {
    const account_data: IUpdateAccountInput = {
      username: props.participantData.username,
      organization_data: data.value,
      ...(addressId.value ? { address_id: addressId.value } : {}),
    };
    await updateAccount(account_data);
    emit('update', JSON.parse(JSON.stringify(data.value)));
    SuccessAlert(t('ui.editableOrganizationCard.updatedText'));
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
} = useEditableData(localOrganizationData.value, handleSave, form, validateFields);

const errors = computed<Record<string, string | undefined>>(() => {
  const d = data.value;
  return {
    email: runFieldRules(d.email, [validEmail]),
    type: runFieldRules(d.type, [notEmpty]),
    short_name: runFieldRules(d.short_name, [notEmpty]),
    full_name: runFieldRules(d.full_name, [notEmpty]),
    rep_last_name: runFieldRules(d.represented_by.last_name, [notEmpty, validatePersonalName]),
    rep_first_name: runFieldRules(d.represented_by.first_name, [notEmpty, validatePersonalName]),
    rep_middle_name: runFieldRules(d.represented_by.middle_name, [validatePersonalName]),
    rep_based_on: runFieldRules(d.represented_by.based_on, [notEmpty]),
    rep_position: runFieldRules(d.represented_by.position, [notEmpty]),
    phone: runFieldRules(d.phone, [notEmpty, notEmptyPhone]),
    country: runFieldRules(d.country, [notEmpty]),
    city: runFieldRules(d.city, [notEmpty]),
    inn: runFieldRules(d.details.inn, [
      notEmpty,
      (val: string) => val.length === 10 || val.length === 12 || t('ui.editableOrganizationCard.innError'),
    ]),
    ogrn: runFieldRules(d.details.ogrn, [
      notEmpty,
      (val: string) => val.length === 13 || val.length === 15 || t('ui.editableOrganizationCard.ogrnError'),
    ]),
    kpp: runFieldRules(d.details.kpp, [
      notEmpty,
      (val: string) => val.length === 9 || t('ui.editableOrganizationCard.kppError'),
    ]),
  };
});

const fieldError = (key: string): string | undefined =>
  isEditing.value ? errors.value[key] : undefined;
</script>

<style lang="scss" scoped>
@use 'src/shared/ui/EditableActions/editable-card';
</style>
