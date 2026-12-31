<template lang="pug">
.payment-details
  //- Причина отклонения платежа кассиром (CANCELLED).
  BaseBanner.q-mb-sm(v-if='!hideStatusBanners && props.payment.status === "CANCELLED"', variant='neg')
    template(#icon)
      q-icon(name='block', size='20px')
    .t-sm.t-muted {{ $t('ui.paymentDetails.rejectedReasonLabel') }}
    div {{ props.payment.message || $t('ui.paymentDetails.reasonNotSpecifiedText') }}

  //- Причина ошибки для неуспешных платежей (FAILED).
  BaseBanner.q-mb-sm(v-if='!hideStatusBanners && props.payment.status === "FAILED"', variant='neg')
    template(#icon)
      q-icon(name='error_outline', size='20px')
    div {{ props.payment.message || $t('ui.paymentDetails.noExtraInfoText') }}

  //- Платёж по ГОСТ QR-коду (ST00012|...): входящий платёж пайщика или исходящий возврат для кассира.
  template(v-if='gostQrData')
    .payment-details__qr-block(v-if='shouldShowQr')
      .t-sm.t-muted {{ isAwaitingOutgoing ? $t('ui.paymentDetails.outgoingQrScanHint') : $t('ui.paymentDetails.qrScanHint') }}
      canvas.payment-details__qr(ref='qrCanvas')
      .payment-details__qr-actions
        BaseButton(variant='secondary', size='sm', @click='downloadQr')
          template(#icon-left)
            q-icon(name='download', size='16px')
          | {{ $t('ui.paymentDetails.downloadQrLabel') }}
        BaseButton(variant='secondary', size='sm', @click='copyAllGostRequisites')
          template(#icon-left)
            q-icon(name='content_copy', size='16px')
          | {{ $t('ui.paymentDetails.copyAllRequisitesLabel') }}
      .t-sm.t-muted {{ isAwaitingOutgoing ? $t('ui.paymentDetails.outgoingQrConfirmationNote') : $t('ui.paymentDetails.qrConfirmationNote') }}

    .payment-details__rows
      DataRow(v-if='gostQrData.name', :label='$t("ui.paymentDetails.recipientLabel")', :value='gostQrData.name', align='vertical', copyable)
      DataRow(v-if='gostQrData.payeeinn', :label='$t("ui.paymentDetails.payeeInnLabel")', :value='gostQrData.payeeinn', align='spread', copyable, mono)
      DataRow(v-if='gostQrData.kpp', :label='$t("ui.paymentDetails.kppLabel")', :value='gostQrData.kpp', align='spread', copyable, mono)
      DataRow(v-if='gostQrData.bankname', :label='$t("ui.paymentDetails.bankLabel")', :value='gostQrData.bankname', align='vertical', copyable)
      DataRow(v-if='gostQrData.bic', :label='$t("ui.paymentDetails.bikLabel")', :value='gostQrData.bic', align='spread', copyable, mono)
      DataRow(v-if='gostQrData.personalacc', :label='$t("ui.paymentDetails.accountNumberLabel")', :value='gostQrData.personalacc', align='spread', copyable, mono)
      DataRow(v-if='gostQrData.correspacc', :label='$t("ui.paymentDetails.corrAccountLabel")', :value='gostQrData.correspacc', align='spread', copyable, mono)
      DataRow(v-if='!hideSubject && expenseDescription', :label='$t("ui.paymentDetails.purposeShortLabel")', :value='expenseDescription', align='vertical')
      DataRow(v-if='gostPurpose', :label='$t("ui.paymentDetails.purposeLabel")', :value='gostPurpose', align='vertical', copyable)
      DataRow(v-if='gostAmountLabel', :label='$t("ui.paymentDetails.amountLabel")', :value='gostAmountLabel', align='spread', copyable, mono)

  //- Структурированные реквизиты платежа (банк, СБП, контрагент, бюджет).
  template(v-else-if='props.payment.payment_details')
    .payment-details__rows
      DataRow(v-if='bankData?.bank_name', :label='$t("ui.paymentDetails.bankLabel")', :value='bankData.bank_name', align='vertical', copyable)
      DataRow(v-if='bankData?.details?.bik', :label='$t("ui.paymentDetails.bikLabel")', :value='bankData.details.bik', align='spread', copyable, mono)
      DataRow(v-if='bankData?.account_number', :label='$t("ui.paymentDetails.accountNumberLabel")', :value='bankData.account_number', align='spread', copyable, mono)
      DataRow(v-if='bankData?.details?.corr', :label='$t("ui.paymentDetails.corrAccountLabel")', :value='bankData.details.corr', align='spread', copyable, mono)
      DataRow(v-if='bankData?.card_number', :label='$t("ui.paymentDetails.cardNumberLabel")', :value='bankData.card_number', align='spread', copyable, mono)
      DataRow(v-if='bankData?.currency', :label='$t("ui.paymentDetails.currencyLabel")', :value='bankData.currency', align='spread')
      DataRow(v-if='sbpData?.phone', :label='$t("ui.paymentDetails.sbpPhoneLabel")', :value='sbpData.phone', align='spread', copyable, mono)
      DataRow(v-if='sbpData?.bank_name', :label='$t("ui.paymentDetails.sbpBankLabel")', :value='sbpData.bank_name', align='vertical', copyable)
      DataRow(v-if='freeData?.recipient_name', :label='$t("ui.paymentDetails.recipientLabel")', :value='freeData.recipient_name', align='vertical', copyable)
      DataRow(v-if='freeData?.requisites', :label='$t("ui.paymentDetails.detailsLabel")', :value='freeData.requisites', align='vertical', copyable, mono)
      DataRow(
        v-for='row in requisiteRows',
        :key='row.label',
        :label='row.label',
        :value='row.value',
        align='spread',
        copyable,
        mono
      )
      DataRow(v-if='!hideSubject && expenseDescription', :label='$t("ui.paymentDetails.purposeShortLabel")', :value='expenseDescription', align='vertical')
      DataRow(v-if='props.payment.memo', :label='$t("ui.paymentDetails.purposeLabel")', :value='props.payment.memo', align='vertical', copyable)
      DataRow(
        v-if='amountToPayLabel',
        :label='$t("ui.paymentDetails.amountLabel")',
        :value='amountToPayLabel',
        align='spread',
        copyable,
        mono
      )
      DataRow(
        v-if='props.payment.payment_details.fee_amount && props.payment.payment_details.fee_amount !== "0"',
        :label='$t("ui.paymentDetails.feeLabel")',
        :value='props.payment.payment_details.fee_amount',
        align='spread',
        mono
      )

  //- Назначение платежа без банковских реквизитов.
  template(v-else-if='props.payment.memo || expenseDescription')
    .payment-details__rows
      DataRow(v-if='!hideSubject && expenseDescription', :label='$t("ui.paymentDetails.purposeShortLabel")', :value='expenseDescription', align='vertical')
      DataRow(v-if='props.payment.memo', :label='$t("ui.paymentDetails.purposeLabel")', :value='props.payment.memo', align='vertical', copyable)

  //- Сообщение по умолчанию.
  .t-sm.t-muted(v-else) {{ $t('ui.paymentDetails.noExtraInfoText') }}
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import QRCode from 'qrcode';
import { copyToClipboard } from 'quasar';
import { Zeus } from '@coopenomics/sdk';
import { BaseBanner, BaseButton, DataRow } from '@coopenomics/ui-kit';
import { FailAlert, SuccessAlert } from 'src/shared/api';
import { formatAsset2Digits } from 'src/shared/lib/utils';
import { formatGostQrAmount, isGostQrString, parseGostQrString } from 'src/shared/lib/payment';
import { t } from 'src/shared/i18n';
import type { IPayment, IBankAccount, ISbpAccount } from 'src/entities/Payment';

interface Props {
  payment: IPayment;
  /** Показывать QR-код для ожидающих входящих ГОСТ-платежей (по умолчанию true). */
  showQr?: boolean;
  /** Показывать QR-код для исходящих обратных платежей (только кассир/председатель, по умолчанию false). */
  allowOutgoingQr?: boolean;
  /** Скрыть баннеры причины отказа/ошибки, если они уже показаны шапкой дровера. */
  hideStatusBanners?: boolean;
  /** Скрыть строку «Что оплачиваем», если она уже показана в секции сведений. */
  hideSubject?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  showQr: true,
  allowOutgoingQr: false,
  hideStatusBanners: false,
  hideSubject: false,
});

const qrCanvas = ref<HTMLCanvasElement | null>(null);

const gostQrRaw = computed<string | null>(() => {
  const data = props.payment.payment_details?.data;
  return isGostQrString(data) ? data : null;
});

const gostQrData = computed(() => (gostQrRaw.value ? parseGostQrString(gostQrRaw.value) : null));

const isAwaitingIncoming = computed(
  () =>
    props.payment.direction === Zeus.PaymentDirection.INCOMING &&
    props.payment.status === Zeus.PaymentStatus.PENDING,
);

const isAwaitingOutgoing = computed(
  () =>
    props.payment.direction === Zeus.PaymentDirection.OUTGOING &&
    props.payment.status === Zeus.PaymentStatus.PENDING,
);

const shouldShowQr = computed(() =>
  Boolean(
    gostQrRaw.value &&
      ((props.showQr && isAwaitingIncoming.value) || (props.allowOutgoingQr && isAwaitingOutgoing.value)),
  ),
);

const gostPurpose = computed(() => gostQrData.value?.purpose || props.payment.memo || '');

const gostAmountLabel = computed(() => {
  if (gostQrData.value?.sum) {
    return formatGostQrAmount(gostQrData.value.sum, props.payment.symbol);
  }
  return amountToPayLabel.value;
});

async function renderQr(): Promise<void> {
  if (!shouldShowQr.value || !gostQrRaw.value) return;
  await nextTick();
  if (!qrCanvas.value) return;
  try {
    await QRCode.toCanvas(qrCanvas.value, gostQrRaw.value, {
      width: 240,
      margin: 2,
    });
  } catch (error) {
    console.error('[PaymentDetails] QR render failed', error);
  }
}

onMounted(() => {
  void renderQr();
});

watch([gostQrRaw, shouldShowQr], () => {
  void renderQr();
});

function downloadQr(): void {
  if (!qrCanvas.value) return;
  const link = document.createElement('a');
  link.href = qrCanvas.value.toDataURL('image/png');
  link.download = `payment-qr-${String(props.payment.hash ?? props.payment.id).slice(0, 8)}.png`;
  link.click();
}

function copyAllGostRequisites(): void {
  const d = gostQrData.value;
  if (!d) return;
  const text = t('ui.bank.detailsCopyText', {
    payeeInn: d.payeeinn ?? '',
    recipientName: d.name ?? '',
    bic: d.bic ?? '',
    bankName: d.bankname ?? '',
    kpp: d.kpp ?? '',
    corrAccount: d.correspacc ?? '',
    accountNumber: d.personalacc ?? '',
    amount: gostAmountLabel.value,
    purpose: gostPurpose.value,
  }).trim();
  void copyToClipboard(text)
    .then(() => {
      SuccessAlert(t('ui.paymentDetails.copiedAllText'));
    })
    .catch((error) => {
      FailAlert(error);
    });
}

// Типизированные computed для объектных данных платёжных методов.
const bankData = computed(() => {
  const data = props.payment.payment_details?.data;
  if (data && typeof data === 'object' && 'account_number' in data) {
    return data as IBankAccount;
  }
  return null;
});

const sbpData = computed(() => {
  const data = props.payment.payment_details?.data;
  if (data && typeof data === 'object' && 'phone' in data) {
    return data as ISbpAccount;
  }
  return null;
});

const freeData = computed(() => {
  const data = props.payment.payment_details?.data;
  if (data && typeof data === 'object' && ('requisites' in data || 'recipient_name' in data)) {
    const raw = data as { recipient_name?: string; name?: string; requisites?: unknown };
    const requisites =
      raw.requisites && typeof raw.requisites === 'object'
        ? Object.values(raw.requisites as Record<string, unknown>).filter(Boolean).join(', ')
        : typeof raw.requisites === 'string'
          ? raw.requisites
          : '';
    return { recipient_name: raw.recipient_name || raw.name || '', requisites };
  }
  return null;
});

const requisiteRows = computed<{ label: string; value: string }[]>(() => {
  const data = props.payment.payment_details?.data;
  if (data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).requisite_rows)) {
    return (data as { requisite_rows: { label: string; value: string }[] }).requisite_rows;
  }
  return [];
});

const expenseDescription = computed(() => {
  const data = props.payment.blockchain_data;
  if (data && typeof data === 'object' && 'description' in data) {
    return (data as { description?: string }).description || null;
  }
  return null;
});

const amountToPayLabel = computed(() => {
  const raw = props.payment.payment_details?.amount_without_fee;
  if (!raw) return '';
  const currency = bankData.value?.currency || props.payment.symbol || '';
  return formatAsset2Digits(`${raw} ${currency}`.trim());
});
</script>

<style lang="scss" scoped>
.payment-details {
  display: flex;
  flex-direction: column;
  gap: var(--p-4);
}

.payment-details__qr-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--p-3);
  padding-bottom: var(--p-4);
  border-bottom: 1px solid var(--p-line);
  text-align: center;
}

.payment-details__qr {
  display: block;
  width: 216px !important;
  height: 216px !important;
  border-radius: var(--p-r-sm);
}

.payment-details__qr-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--p-2);
}

.payment-details__rows {
  display: flex;
  flex-direction: column;
  gap: var(--p-1);
}
</style>
