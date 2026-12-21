<template lang="pug">
BaseButton.pm-delete-btn(
  variant='ghost',
  :size='size',
  icon-only,
  :loading='isSubmitting',
  :aria-label='$t("paymentMethod.deletePaymentMethodButton.label")',
  @click='onDelete'
)
  template(#icon-left)
    q-icon(name='delete_outline', size='18px')
</template>

<script lang="ts" setup>
import { ref, type PropType } from 'vue';
import { BaseButton } from '@coopenomics/ui-kit';
import type { BaseButtonSize } from '@coopenomics/ui-kit';
import { useConfirm } from 'src/shared/lib/composables';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { t } from 'src/shared/i18n';
import { useDeletePaymentMethod } from '../model';

const props = defineProps({
  username: {
    type: String,
    required: true,
  },
  method_id: {
    type: String,
    required: true,
  },
  size: {
    type: String as PropType<BaseButtonSize>,
    required: false,
    default: 'sm',
  },
});

const { confirm } = useConfirm();
const { deletePaymentMethod } = useDeletePaymentMethod();
const isSubmitting = ref(false);

async function onDelete(): Promise<void> {
  const ok = await confirm({
    title: t('paymentMethod.deletePaymentMethodButton.label'),
    message: t('paymentMethod.deletePaymentMethodButton.confirmText'),
    confirmLabel: t('common.action.delete'),
    danger: true,
  });
  if (!ok) return;

  isSubmitting.value = true;
  try {
    await deletePaymentMethod({
      username: props.username,
      method_id: props.method_id,
    });
    SuccessAlert(t('paymentMethod.deletePaymentMethodButton.deleteSuccess'));
  } catch (e: unknown) {
    FailAlert(e);
  } finally {
    isSubmitting.value = false;
  }
}
</script>

<style scoped lang="scss">
.pm-delete-btn {
  color: var(--p-ink-3) !important;

  &:hover {
    color: var(--p-neg) !important;
    background: var(--p-neg-soft) !important;
  }
}
</style>
