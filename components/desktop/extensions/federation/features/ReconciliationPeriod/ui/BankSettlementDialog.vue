<template lang="pug">
BaseDialog(
  v-model='dialogOpen',
  size='md',
  :title='$t("federation.clearingPage.settlementDialogTitle")'
)
  .settlement-dialog
    BaseInput(
      v-model='periodId',
      mono,
      :label='$t("federation.clearingPage.periodIdLabel")',
      :placeholder='$t("federation.clearingPage.periodIdPlaceholder")',
      stack-label,
      required
    )
    BaseSelect(
      v-model='direction',
      :options='directionOptions',
      :label='$t("federation.clearingPage.settlementDirectionLabel")'
    )
    .row.q-col-gutter-md
      .col-8
        BaseInput(
          v-model='amount',
          mono,
          :label='$t("federation.clearingPage.settlementAmountLabel")',
          stack-label,
          required
        )
      .col-4
        BaseInput(
          v-model='unit',
          mono,
          :label='$t("federation.clearingPage.settlementUnitLabel")',
          stack-label,
          required
        )
    BaseInput(
      v-model='settlementReference',
      :label='$t("federation.clearingPage.settlementRefLabel")',
      :placeholder='$t("federation.clearingPage.settlementRefPlaceholder")',
      stack-label,
      required
    )

  template(#footer)
    BaseButton(variant='ghost', @click='dialogOpen = false') {{ $t('federation.common.cancel') }}
    BaseButton(
      variant='primary',
      :loading='submitting',
      :disabled='!canSubmit',
      @click='onSubmit'
    ) {{ $t('federation.clearingPage.saveSettlementBtn') }}
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { BaseButton, BaseDialog, BaseInput, BaseSelect } from '@coopenomics/ui-kit';
import type { BaseSelectOption } from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { federationApi } from '../../../entities/Federation/api';
import { currentPeriodId, directionLabel } from '../../../shared/lib/format';
import { t } from '../../../i18n';

const props = defineProps<{
  modelValue: boolean;
  edgeKey: string;
  initialPeriodId?: string;
  initialAmount?: string;
  initialUnit?: string;
  initialDirection?: Zeus.IntercoopObligationDirection | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [];
}>();

const dialogOpen = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
});

const periodId = ref(currentPeriodId());
const direction = ref<Zeus.IntercoopObligationDirection>(
  Zeus.IntercoopObligationDirection.OUTBOUND,
);
const amount = ref('');
const unit = ref('RUB');
const settlementReference = ref('');
const submitting = ref(false);

const directionOptions = computed<BaseSelectOption[]>(() => [
  {
    value: Zeus.IntercoopObligationDirection.OUTBOUND,
    label: directionLabel(Zeus.IntercoopObligationDirection.OUTBOUND),
  },
  {
    value: Zeus.IntercoopObligationDirection.INBOUND,
    label: directionLabel(Zeus.IntercoopObligationDirection.INBOUND),
  },
]);

const canSubmit = computed(
  () =>
    props.edgeKey.length > 0 &&
    periodId.value.trim().length > 0 &&
    amount.value.trim().length > 0 &&
    unit.value.trim().length > 0 &&
    settlementReference.value.trim().length > 0,
);

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    periodId.value = props.initialPeriodId || currentPeriodId();
    direction.value = props.initialDirection ?? Zeus.IntercoopObligationDirection.OUTBOUND;
    amount.value = props.initialAmount || '';
    unit.value = props.initialUnit || 'RUB';
    settlementReference.value = '';
  },
);

async function onSubmit(): Promise<void> {
  if (!canSubmit.value) return;
  submitting.value = true;
  try {
    const cleanPeriod = periodId.value.trim();
    await federationApi.recordBankSettlement({
      edgeKey: props.edgeKey,
      periodId: cleanPeriod,
      direction: direction.value,
      amount: amount.value.trim(),
      unit: unit.value.trim().toUpperCase(),
      settlementReference: settlementReference.value.trim(),
    });
    SuccessAlert(t('federation.clearingPage.saveSettlementSuccess', { period: cleanPeriod }));
    emit('saved');
    dialogOpen.value = false;
  } catch (err) {
    FailAlert(err);
  } finally {
    submitting.value = false;
  }
}
</script>

<style scoped lang="scss">
.settlement-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
}
</style>
