<template lang="pug">
BaseButton(
  variant='danger'
  size='sm'
  :loading='loading'
  :disabled='loading'
  @click='handleDeleteBranch'
)
  template(#icon-left)
    q-icon(name='delete_outline' size='16px')
  | {{ $t('branch.deleteBranchButton.triggerLabel') }}
</template>

<script lang="ts" setup>
import type { IBranch } from 'src/entities/Branch/model/types';
import { BaseButton } from '@coopenomics/ui-kit';
import { useConfirm } from 'src/shared/lib/composables';
import { t } from 'src/shared/i18n';
import { useDeleteBranch } from '../model';

const props = defineProps<{
  branch: IBranch;
}>();

const emit = defineEmits<{
  deleted: [];
}>();

const { confirm } = useConfirm();
const { deleteBranch, loading } = useDeleteBranch();

const handleDeleteBranch = async (): Promise<void> => {
  const approved = await confirm({
    title: t('branch.deleteBranchButton.dialogTitle'),
    message: t('branch.deleteBranchButton.confirmText', { shortName: props.branch?.short_name }),
    note: t('branch.deleteBranchButton.confirmDetail'),
    confirmLabel: t('common.action.delete'),
    danger: true,
  });
  if (!approved) return;

  const success = await deleteBranch({
    coopname: props.branch.coopname,
    braname: props.branch.braname,
    short_name: props.branch.short_name,
  });

  if (success) {
    emit('deleted');
  }
};
</script>
