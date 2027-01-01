<template lang="pug">
BaseButton(variant="primary" size="sm" @click="showDialog=true")
  template(#icon-left)
    q-icon(name="check_circle_outline" size="16px")
  | {{ $t('common.action.confirm') }}

BaseDialog(
  v-model='showDialog',
  :title='$t("payment.setOrderPaidStatusButton.title")',
  size='sm',
  @update:model-value='(v) => !v && close()'
)
  p.status-dialog__text {{ $t('payment.setOrderPaidStatusButton.confirmText') }}

  template(#footer)
    BaseButton(variant='ghost', :disabled='isSubmitting', @click='close')
      | {{ $t('payment.setOrderPaidStatusButton.cancel') }}
    BaseButton(variant='primary', :loading='isSubmitting', @click='setPaid')
      | {{ $t('payment.setOrderPaidStatusButton.confirm') }}
</template>
<script lang="ts" setup>
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useSetStatus } from '../../model';
import { ref } from 'vue';
import { BaseDialog, BaseButton } from '@coopenomics/ui-kit';
import { t } from 'src/shared/i18n';

const {setPaidStatus} = useSetStatus()
const isSubmitting = ref(false)
const showDialog = ref(false)

const emit = defineEmits(['close'])

const props = defineProps({
  id: {
    type: String,
    required: true
  },
})

const close = () => {
  showDialog.value = false
  emit('close')
}

const setPaid = async() => {
  isSubmitting.value = true
  try {
    await setPaidStatus(props.id)
    SuccessAlert(t('payment.setOrderPaidStatusButton.updateSuccess'))
    close()
  } catch(e: any) {
    FailAlert(t('payment.setOrderPaidStatusButton.updateError', { message: e.message }))
    close()
  } finally {
    isSubmitting.value = false
  }
}
</script>

<style scoped>
.status-dialog__text {
  margin: 0;
  color: var(--p-ink-2);
  line-height: var(--p-lh-body);
}
</style>
