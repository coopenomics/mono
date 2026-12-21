<template lang="pug">
DetailsDrawer(
  :model-value='modelValue',
  :title='drawerTitle',
  :width='540',
  resizable,
  storage-key='mp:payments:drawer-width',
  @update:model-value='$emit("update:modelValue", $event)'
)
  .pmt-drawer(v-if='payment')
    //- 1. Шапка: крупная сумма, направление, дата и статусы (без серых плашек).
    .pmt-drawer__hero
      .pmt-drawer__amount-row
        q-icon(
          :name='isIncoming ? "arrow_downward" : "arrow_upward"',
          :class='isIncoming ? "pmt-dir--in" : "pmt-dir--out"',
          size='22px'
        )
        span.pmt-drawer__amount {{ amountLabel }}
      .pmt-drawer__meta {{ metaLine }}
      .pmt-drawer__badges
        BaseBadge(:variant='statusVariant') {{ payment.status_label }}
        BaseBadge(v-if='reportBadge', :variant='reportBadge.variant') {{ reportBadge.label }}

    //- 2. Причина отказа или ошибки — сразу под шапкой.
    BaseBanner(v-if='payment.status === "CANCELLED"', variant='neg')
      template(#icon)
        q-icon(name='block', size='20px')
      .t-sm.t-muted {{ $t('ui.paymentDetails.rejectedReasonLabel') }}
      div {{ payment.message || $t('ui.paymentDetails.reasonNotSpecifiedText') }}

    BaseBanner(v-else-if='payment.status === "FAILED"', variant='neg')
      template(#icon)
        q-icon(name='error_outline', size='20px')
      div {{ payment.message || $t('ui.paymentDetails.noExtraInfoText') }}

    //- 3А. Приоритетная секция для пайщика: аванс ждёт отчёта — форма сразу наверху.
    section.pmt-drawer__section(v-if='showPriorityAdvanceReport')
      h4.pmt-drawer__section-title {{ $t('cooperative.listOfPaymentsWidget.drawerReportSection') }}
      ReportExpenseAdvancePanel(
        :key='`report-priority-${payment.id}`',
        :proposal-hash='advanceReportRef?.proposal_hash ?? ""',
        :item-hash='advanceReportRef?.item_hash ?? ""',
        :report-state='reportState',
        :reported-amount='reportedAmount',
        @reported='$emit("reported", $event)'
      )

    //- 3Б. Приоритетная секция (личный стол пайщика): ожидающий входящий платёж (возврат аванса / взнос по QR).
    section.pmt-drawer__section(v-if='showPriorityIncomingPayment')
      h4.pmt-drawer__section-title {{ $t('cooperative.listOfPaymentsWidget.drawerPaymentSection') }}
      PaymentDetails(:payment='payment', :show-qr='hideActions', hide-status-banners, hide-subject)

    //- 3В. Если отчёт уже подан и создан расчётный платёж (возврат/доплата) —
    //- даём прямую кнопку перейти к нему (к QR-коду возврата или к доплате).
    .pmt-drawer__settlement-cta(v-if='relatedSettlementPayment')
      BaseButton(
        :variant='relatedSettlementPayment.isReturn && relatedSettlementPayment.isPending ? "primary" : "secondary"',
        size='sm',
        @click='$emit("open-payment", relatedSettlementPayment.id)'
      ) {{ settlementCtaLabel }}

    //- 4. Основание расчёта (для возврата остатка и доплаты перерасхода).
    section.pmt-drawer__section(v-if='settlementRef')
      ExpenseSettlementBasisPanel(
        :key='`settlement-${payment.id}`',
        :proposal-hash='settlementRef.proposal_hash',
        :item-hash='settlementRef.item_hash',
        :settlement-amount='`${payment.quantity} ${payment.symbol}`',
        :is-return='settlementRef.isReturn',
        :description='settlementRef.description',
        @open-source='$emit("open-source", $event)'
      )

    //- 5. Сведения о платеже.
    section.pmt-drawer__section
      h4.pmt-drawer__section-title {{ $t('cooperative.listOfPaymentsWidget.drawerDetailsSection') }}
      .pmt-drawer__rows
        DataRow(
          v-if='!hideActions',
          :label='$t("cooperative.listOfPaymentsWidget.column.username")',
          :value='participantName',
          align='spread'
        )
        DataRow(
          :label='$t("cooperative.listOfPaymentsWidget.typeHeader")',
          :value='payment.type_label',
          align='spread'
        )
        DataRow(
          v-if='expenseDescription',
          :label='$t("cooperative.listOfPaymentsWidget.drawerSubjectLabel")',
          :value='expenseDescription',
          align='vertical'
        )
        DataRow(
          :label='$t("cooperative.listOfPaymentsWidget.column.createdAt")',
          :value='formatDateToHumanDateTime(payment.created_at)',
          align='spread'
        )
        DataRow(
          v-if='payment.completed_at',
          :label='$t("cooperative.listOfPaymentsWidget.drawerCompletedAtLabel")',
          :value='formatDateToHumanDateTime(payment.completed_at)',
          align='spread'
        )
        DataRow(
          v-if='paymentShortNumber',
          :label='$t("cooperative.listOfPaymentsWidget.drawerHashLabel")',
          :value='paymentShortNumber',
          align='spread',
          mono,
          copyable
        )

    //- 6. Реквизиты (если не показаны выше в приоритетном блоке оплаты).
    section.pmt-drawer__section(v-if='!showPriorityIncomingPayment')
      h4.pmt-drawer__section-title {{ $t('cooperative.listOfPaymentsWidget.drawerRequisitesSection') }}
      PaymentDetails(:payment='payment', :show-qr='hideActions', hide-status-banners, hide-subject)

    //- 7. Поданный или принятый отчёт пайщика (чтобы видеть чеки и приложить доп. документы).
    section.pmt-drawer__section(v-if='showSecondaryAdvanceReport')
      h4.pmt-drawer__section-title {{ $t('cooperative.listOfPaymentsWidget.drawerReportSection') }}
      ReportExpenseAdvancePanel(
        :key='`report-secondary-${payment.id}`',
        :proposal-hash='advanceReportRef?.proposal_hash ?? ""',
        :item-hash='advanceReportRef?.item_hash ?? ""',
        :report-state='reportState',
        :reported-amount='reportedAmount',
        @reported='$emit("reported", $event)'
      )

    //- 8. Стол кассира/совета: чек об оплате, закрывающие документы, отчёт за пайщика.
    section.pmt-drawer__section(v-if='!hideActions && (paymentProofHash || expenseProofRef)')
      h4.pmt-drawer__section-title {{ $t('cooperative.listOfPaymentsWidget.drawerProofsSection') }}
      .pmt-drawer__proofs
        AttachPaymentProofPanel(
          v-if='paymentProofHash',
          :key='`pay-proof-${payment.id}`',
          :payment-hash='paymentProofHash',
          :readonly='readOnly',
          :step='expenseProofRef ? { number: 1, title: $t("cooperative.listOfPaymentsWidget.confirmPaymentStep") } : undefined',
          @uploaded='$emit("proof-uploaded", payment)'
        )
        AttachExpenseProofPanel(
          v-if='expenseProofRef',
          :key='`exp-proof-${payment.id}`',
          :proposal-hash='expenseProofRef.proposal_hash',
          :item-hash='expenseProofRef.item_hash',
          :readonly='readOnly'
        )
        ReportExpenseAdvancePanel(
          v-if='expenseProofRef',
          :key='`exp-behalf-${payment.id}`',
          :proposal-hash='expenseProofRef.proposal_hash',
          :item-hash='expenseProofRef.item_hash',
          :on-behalf='true',
          :readonly='readOnly',
          :report-state='reportState',
          :reported-amount='reportedAmount',
          :step='{ number: 2, title: $t("cooperative.listOfPaymentsWidget.reportStep") }',
          @reported='$emit("reported", $event)'
        )

  template(#footer, v-if='canCashierActions && payment')
    .pmt-drawer__footer
      SetOrderPaidStatusButton(:id='payment.id')
      SetOrderRefundedStatusButton(v-if='!nonDeclinable', :id='payment.id')
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { Zeus } from '@coopenomics/sdk';
import { BaseBadge, BaseBanner, BaseButton, DataRow, DetailsDrawer } from '@coopenomics/ui-kit';
import type { BaseBadgeVariant } from '@coopenomics/ui-kit';
import { PaymentDetails } from 'src/shared/ui';
import { SetOrderPaidStatusButton } from 'src/features/Payment/SetStatus/ui/SetOrderPaidStatusButton';
import { SetOrderRefundedStatusButton } from 'src/features/Payment/SetStatus/ui/SetOrderRefundedStatusButton';
import { AttachExpenseProofPanel } from 'src/features/Payment/AttachExpenseProof';
import { AttachPaymentProofPanel } from 'src/features/Payment/AttachPaymentProof';
import { ReportExpenseAdvancePanel } from 'src/features/Payment/ReportExpenseAdvance';
import { ExpenseSettlementBasisPanel } from 'src/features/Payment/ExpenseSettlementBasis';
import { formatAsset2Digits } from 'src/shared/lib/utils';
import { formatDateToHumanDateTime } from 'src/shared/lib/utils/dates/formatDateToHumanDateTime';
import { getShortNameFromCertificate } from 'src/shared/lib/utils/getNameFromCertificate';
import { ExpenseReportState } from 'src/shared/lib/expenses';
import { paymentStatusVariant } from 'src/shared/lib/payment';
import { t } from 'src/shared/i18n';
import type { IPayment } from 'src/entities/Payment/model/types';

export type IPaymentRow = Omit<IPayment, 'id'> & { id: string };

const props = defineProps<{
  modelValue: boolean;
  payment: IPaymentRow | null;
  hideActions: boolean;
  readOnly: boolean;
  nonDeclinable: boolean;
  paymentProofHash: string | null;
  expenseProofRef: { proposal_hash: string; item_hash: string } | null;
  advanceReportRef: { proposal_hash: string; item_hash: string } | null;
  settlementRef: { proposal_hash: string; item_hash: string; isReturn: boolean; description: string } | null;
  reportState: string;
  reportedAmount: string;
  reportBadge: { label: string; variant: BaseBadgeVariant } | null;
  relatedSettlementPayment?: { id: string; isReturn: boolean; isPending: boolean } | null;
}>();

defineEmits<{
  (e: 'update:modelValue', value: boolean): void;
  (e: 'reported', settlementHash?: string): void;
  (e: 'open-source', itemHash: string): void;
  (e: 'open-payment', paymentId: string): void;
  (e: 'proof-uploaded', row: IPaymentRow): void;
}>();

const isIncoming = computed(() => props.payment?.direction === Zeus.PaymentDirection.INCOMING);

const drawerTitle = computed(() => props.payment?.type_label || '');

const amountLabel = computed(() =>
  props.payment ? formatAsset2Digits(`${props.payment.quantity} ${props.payment.symbol}`) : '',
);

const statusVariant = computed<BaseBadgeVariant>(() =>
  props.payment ? paymentStatusVariant(props.payment.status) : 'neutral',
);

const participantName = computed(() =>
  props.payment
    ? getShortNameFromCertificate(props.payment.username_certificate) || props.payment.username
    : '',
);

const expenseDescription = computed(() => {
  const data = props.payment?.blockchain_data as { description?: string } | null | undefined;
  return data?.description || '';
});

const paymentShortNumber = computed(() =>
  props.payment?.hash ? `№ ${props.payment.hash.slice(0, 8)}` : '',
);

const metaLine = computed(() => {
  if (!props.payment) return '';
  const dir = isIncoming.value
    ? t('cooperative.listOfPaymentsWidget.directionIncoming')
    : t('cooperative.listOfPaymentsWidget.directionOutgoing');
  const date = formatDateToHumanDateTime(props.payment.created_at);
  return [dir, date].filter(Boolean).join(' · ');
});

const canCashierActions = computed(() => {
  if (!props.payment || props.hideActions || props.readOnly) return false;
  return [
    Zeus.PaymentStatus.EXPIRED,
    Zeus.PaymentStatus.PENDING,
    Zeus.PaymentStatus.FAILED,
  ].includes(props.payment.status);
});

// Аванс ждёт отчёта от пайщика — поднимаем форму отчёта на первый экран дровера.
const hasOwnAdvanceReport = computed(
  () => Boolean(props.advanceReportRef) && props.reportState !== ExpenseReportState.NOT_REQUIRED,
);

const isAwaitingOwnReport = computed(() => {
  if (!hasOwnAdvanceReport.value) return false;
  return (
    props.reportState !== ExpenseReportState.SETTLEMENT_PENDING &&
    props.reportState !== ExpenseReportState.CLOSED
  );
});

const showPriorityAdvanceReport = computed(() => isAwaitingOwnReport.value);

const showSecondaryAdvanceReport = computed(
  () => hasOwnAdvanceReport.value && !isAwaitingOwnReport.value,
);

const settlementCtaLabel = computed(() => {
  const rel = props.relatedSettlementPayment;
  if (!rel) return '';
  if (!rel.isReturn) return t('cooperative.listOfPaymentsWidget.openOverspendPaymentLabel');
  return rel.isPending
    ? t('cooperative.listOfPaymentsWidget.openReturnPaymentLabel')
    : t('cooperative.listOfPaymentsWidget.openReturnPaymentClosedLabel');
});

// На личном столе пайщика входящий платёж, ожидающий оплаты (возврат остатка аванса
// или взнос), поднимаем на первый экран дровера вместе с QR-кодом и реквизитами.
const showPriorityIncomingPayment = computed(() => {
  if (!props.hideActions || !props.payment || !isIncoming.value) return false;
  return props.payment.status === Zeus.PaymentStatus.PENDING;
});
</script>

<style lang="scss" scoped>
.pmt-drawer {
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}

.pmt-drawer__hero {
  display: flex;
  flex-direction: column;
  gap: var(--p-2);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.pmt-drawer__amount-row {
  display: flex;
  align-items: center;
  gap: var(--p-2);
}

.pmt-drawer__amount {
  font-size: 28px;
  line-height: 1.15;
  font-weight: 700;
  color: var(--p-ink);
  font-variant-numeric: tabular-nums;
}

.pmt-drawer__meta {
  font-size: var(--p-fs-body-sm);
  color: var(--p-ink-3);
}

.pmt-drawer__badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-2);
  margin-top: var(--p-1);
}

.pmt-drawer__settlement-cta {
  display: flex;
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
}

.pmt-drawer__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-3);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);

  &:last-child {
    padding-bottom: 0;
    border-bottom: none;
  }
}

.pmt-drawer__section-title {
  margin: 0;
  font-size: var(--p-fs-body-sm);
  font-weight: 600;
  color: var(--p-ink-2);
}

.pmt-drawer__rows {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}

.pmt-drawer__proofs {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.pmt-drawer__footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--p-2);
  width: 100%;
}

.pmt-dir--in {
  color: var(--p-pos);
}

.pmt-dir--out {
  color: var(--p-neg);
}
</style>
