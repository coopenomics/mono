<template lang="pug">
BaseButton(variant="danger" size="sm" @click="showDialog=true")
  template(#icon-left)
    q-icon(name="cancel" size="15px")
  | {{ $t('payment.setOrderRefundedStatusButton.title') }}

BaseDialog(
  v-model='showDialog',
  :title='$t("payment.setOrderRefundedStatusButton.dialogTitle")',
  size='sm',
  @update:model-value='(v) => !v && close()'
)
  .status-dialog__body
    p.status-dialog__text {{ $t('payment.setOrderRefundedStatusButton.confirmText') }}
    BaseInput(
      v-model='reason',
      :label='$t("payment.setOrderRefundedStatusButton.reasonLabel")',
      :placeholder='$t("payment.setOrderRefundedStatusButton.reasonPlaceholder")',
      :hint='$t("payment.setOrderRefundedStatusButton.reasonHint")'
    )

  template(#footer)
    BaseButton(variant='ghost', :disabled='isSubmitting', @click='close')
      | {{ $t('payment.setOrderRefundedStatusButton.cancel') }}
    BaseButton(variant='danger', :loading='isSubmitting', @click='setRefund')
      | {{ $t('payment.setOrderRefundedStatusButton.confirm') }}
</template>
<script lang="ts" setup>
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { useSetStatus } from '../../model';
import { ref } from 'vue';
import { BaseDialog, BaseButton, BaseInput } from '@coopenomics/ui-kit';
import { t } from 'src/shared/i18n';
const {setCancelledStatus} = useSetStatus()
const isSubmitting = ref(false)
const showDialog = ref(false)
const reason = ref('')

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

const setRefund = async() => {
  isSubmitting.value = true
  try {
    await setCancelledStatus(props.id, reason.value || undefined)
    SuccessAlert(t('payment.setOrderRefundedStatusButton.updateSuccess'))
    close()
  } catch(e: any) {
    FailAlert(t('payment.setOrderRefundedStatusButton.updateError', { message: e.message }))
    close()
  } finally {
    isSubmitting.value = false
  }
}
</script>

<style scoped>
.status-dialog__body {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}
.status-dialog__text {
  margin: 0;
  color: var(--p-ink-2);
  line-height: var(--p-lh-body);
}
</style>
