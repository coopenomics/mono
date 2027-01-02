<template lang="pug">
BaseButton(
  v-if='mode === "danger"',
  variant='danger',
  size='sm',
  :loading='isSubmitting',
  @click='onDelete'
)
  | {{ $t('common.action.delete') }}

BaseButton.pm-more-btn(
  v-else-if='mode === "menu"',
  variant='ghost',
  size='sm',
  icon-only,
  :loading='isSubmitting',
  :aria-label='$t("user.paymentMethods.actionsColumnLabel")',
  :title='$t("user.paymentMethods.actionsColumnLabel")'
)
  template(#icon-left)
    q-icon(name='more_horiz', size='18px')
  template(#menu)
    q-menu(auto-close, anchor='bottom right', self='top right', :offset='[0, 6]')
      q-list(style='min-width: 156px')
        q-item(clickable, @click='onDelete')
          q-item-section.text-negative {{ $t('common.action.delete') }}

button.pm-delete-btn(
  v-else,
  type='button',
  :disabled='isSubmitting',
  :aria-label='$t("paymentMethod.deletePaymentMethodButton.label")',
  :title='$t("paymentMethod.deletePaymentMethodButton.label")',
  @click='onDelete'
)
  q-spinner(v-if='isSubmitting', size='14px')
  q-icon(v-else, name='close', size='16px')
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import type { PropType } from 'vue';
import { BaseButton } from '@coopenomics/ui-kit';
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
  mode: {
    type: String as PropType<'menu' | 'danger' | 'close'>,
    default: 'close',
  },
});

const emit = defineEmits<{ deleted: [] }>();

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
    emit('deleted');
  } catch (e: unknown) {
    FailAlert(e);
  } finally {
    isSubmitting.value = false;
  }
}
</script>

<style scoped lang="scss">
.pm-delete-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--p-r-xs, 6px);
  background: transparent;
  color: var(--p-ink-3);
  cursor: pointer;
  transition: color var(--p-dur-fast, 120ms), background var(--p-dur-fast, 120ms);

  &:hover:not(:disabled) {
    color: var(--p-neg);
    background: var(--p-neg-soft);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--p-focus-ring);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}
</style>
