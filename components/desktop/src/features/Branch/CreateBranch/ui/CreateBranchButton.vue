<template lang="pug">
BaseButton(
  variant='primary',
  size='sm',
  @click='show = true'
)
  template(#icon-left)
    q-icon(name='add', size='18px')
  | {{ $t('branch.createBranchButton.addLabel') }}

BaseDialog(
  v-model='show',
  :title='$t("branch.createBranchButton.dialogTitle")',
  size='lg',
  :close-on-backdrop='false',
  :close-on-escape='false'
)
  Form(
    :handler-submit='create',
    :is-submitting='isSubmitting',
    :showSubmit='!isLoading',
    :showCancel='true',
    :button-submit-txt='$t("common.action.create")',
    @cancel='clear'
  )
    UserSearchSelector(
      v-model='createBranchInput.trustee',
      :label='$t("branch.createBranchButton.trusteeLabel")',
      :rules='[(val) => notEmpty(val)]',
      dense,
      standout='bg-teal text-white'
    )

    q-input(
      dense,
      v-model='createBranchInput.short_name',
      standout='bg-teal text-white',
      :placeholder='$t("branch.createBranchButton.namePlaceholder")',
      :label='$t("branch.createBranchButton.nameLabel")',
      :rules='[(val) => notEmpty(val)]',
      autocomplete='off'
    )
    q-input(
      dense,
      v-model='createBranchInput.phone',
      standout='bg-teal text-white',
      :label='$t("branch.createBranchButton.phoneLabel")',
      mask='+7 (###) ###-##-##',
      fill-mask,
      placeholder='',
      :rules='[(val) => notEmpty(val), (val) => notEmptyPhone(val)]',
      autocomplete='off'
    )
    q-input(
      dense,
      v-model='createBranchInput.fact_address',
      standout='bg-teal text-white',
      placeholder='',
      :label='$t("branch.createBranchButton.addressLabel")',
      :rules='[(val) => notEmpty(val)]',
      autocomplete='off'
    )
    q-input(
      dense,
      v-model='createBranchInput.email',
      standout='bg-teal text-white',
      type='email',
      :label='$t("branch.createBranchButton.emailLabel")',
      color='primary',
      :rules='[validEmail, notEmpty]'
    )

    q-input(
      dense,
      v-model='createBranchInput.based_on',
      standout='bg-teal text-white',
      :label='$t("branch.createBranchButton.basedOnLabel")',
      :placeholder='$t("branch.createBranchButton.basedOnPlaceholder")',
      :rules='[(val) => notEmpty(val)]',
      autocomplete='off'
    )
</template>

<script lang="ts" setup>
import { BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { Form } from 'src/shared/ui/Form';
import { UserSearchSelector } from 'src/shared/ui';
import { ref } from 'vue';
import { useCreateBranch } from '../model';
import {
  extractGraphQLErrorMessages,
  FailAlert,
  SuccessAlert,
} from 'src/shared/api';
import { notEmpty } from 'src/shared/lib/utils';
import { validEmail } from 'src/shared/lib/utils/validEmailRule';
import { notEmptyPhone } from 'src/shared/lib/utils';
import { t } from 'src/shared/i18n';

const show = ref(false);
const isSubmitting = ref(false);
const isLoading = ref(false);
const { createBranchInput, createBranch } = useCreateBranch();

const create = async () => {
  try {
    isSubmitting.value = true;
    await createBranch(createBranchInput.value);
    isSubmitting.value = false;
    show.value = false;
    SuccessAlert(t('branch.createBranchButton.addSuccess'));
  } catch (e) {
    isSubmitting.value = false;
    FailAlert(t('branch.createBranchButton.addError', { message: extractGraphQLErrorMessages(e) }));
  }
};

const clear = () => {
  show.value = false;
};
</script>
