<template lang="pug">
BaseDialog(
  v-model='dialogOpen',
  size='md',
  :title='$t("federation.clearingPage.periodDialogTitle")'
)
  .period-dialog
    BaseInput(
      v-model='periodId',
      mono,
      :label='$t("federation.clearingPage.periodIdLabel")',
      :placeholder='$t("federation.clearingPage.periodIdPlaceholder")',
      :hint='$t("federation.clearingPage.periodIdHint")',
      stack-label,
      required
    )
    BaseCheckbox(
      v-model='notifyPeer',
      block,
      :label='$t("federation.clearingPage.notifyPeerLabel")'
    )

  template(#footer)
    BaseButton(variant='ghost', @click='dialogOpen = false') {{ $t('federation.common.cancel') }}
    BaseButton(
      variant='primary',
      :loading='submitting',
      :disabled='!periodId.trim()',
      @click='onSubmit'
    ) {{ $t('federation.clearingPage.initiatePeriodBtn') }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { BaseButton, BaseCheckbox, BaseDialog, BaseInput } from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { federationApi } from '../../../entities/Federation/api';
import { currentPeriodId } from '../../../shared/lib/format';
import { t } from '../../../i18n';

const props = defineProps<{
  modelValue: boolean;
  edgeKey: string;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  created: [periodId: string];
}>();

const dialogOpen = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
});

const periodId = ref(currentPeriodId());
const notifyPeer = ref(true);
const submitting = ref(false);

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      periodId.value = currentPeriodId();
      notifyPeer.value = true;
    }
  },
);

async function onSubmit(): Promise<void> {
  if (!props.edgeKey || !periodId.value.trim()) return;
  submitting.value = true;
  try {
    const cleanPeriod = periodId.value.trim();
    await federationApi.initiateReconciliation({
      edgeKey: props.edgeKey,
      periodId: cleanPeriod,
      notifyPeer: notifyPeer.value,
    });
    SuccessAlert(t('federation.clearingPage.initiatePeriodSuccess', { period: cleanPeriod }));
    emit('created', cleanPeriod);
    dialogOpen.value = false;
  } catch (err) {
    FailAlert(err);
  } finally {
    submitting.value = false;
  }
}
</script>

<style scoped lang="scss">
.period-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}
</style>
