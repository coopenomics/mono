<template lang="pug">
.payment-methods(:class='{ "payment-methods--dialog": dialog, "payment-methods--compact": compact }')
  //- Режим диалога (узкий контейнер ManagePaymentMethodsDialog): компактный список строк.
  template(v-if='dialog')
    .pm-dialog-list(v-if='firstLoad && !methods.length')
      .pm-dialog-item(v-for='n in 2', :key='n')
        q-skeleton(type='text', width='48%')
        q-skeleton(type='text', width='64%')

    .pm-dialog-list(v-else-if='methods.length')
      .pm-dialog-item(v-for='method in methods', :key='method.method_id')
        .pm-dialog-item__top
          .pm-cell-bank
            q-icon.pm-bank-icon(:name='methodIcon(method)', size='18px')
            .pm-cell-bank__text
              .pm-cell-bank__name {{ primaryTitle(method) }}
              .pm-cell-bank__sub {{ methodSubtitle(method) }}
          DeletePaymentButton(
            :username='username',
            :method_id='method.method_id',
            mode='close'
          )
        button.pm-copy-btn(
          type='button',
          :title='$t("common.action.copy")',
          @click='copyValue(primaryCopyValue(method))'
        )
          span.pm-copy-btn__val(:class='{ "pm-copy-btn__val--mono": method.method_type === "bank_transfer" }')
            | {{ primaryDisplayValue(method) }}
          q-icon.pm-copy-btn__ico(name='content_copy', size='14px')

    EmptyState(
      v-else,
      :title='$t("user.paymentMethods.emptyTitle")',
      :body='$t("user.paymentMethods.emptyBody")'
    )
      template(#icon)
        q-icon(name='credit_card', size='48px')

  //- Полноширинный реестр реквизитов (паттерн Mercury / Airwallex): BaseTable на десктопе + мобильная карточка Wise + DetailsDrawer.
  template(v-else)
    template(v-if='firstLoad || methods.length')
      .pm-desktop-table
        BaseTable(
          :columns='columns',
          :rows='methods',
          row-key='method_id',
          :loading='firstLoad',
          :skeleton-rows='3',
          clickable-rows,
          min-width='640px',
          @row-click='openDrawer'
        )
          template(#cell-bank='{ row }')
            .pm-cell-bank
              q-icon.pm-bank-icon(:name='methodIcon(row)', size='18px')
              .pm-cell-bank__text
                .pm-cell-bank__name {{ primaryTitle(row) }}
                .pm-cell-bank__sub(v-if='rowSubtitle(row)') {{ rowSubtitle(row) }}

          template(#cell-value='{ row }')
            span.pm-cell-value(:class='{ "pm-cell-value--mono": row.method_type === "bank_transfer" }')
              | {{ primaryDisplayValue(row) }}

          template(#cell-type='{ row }')
            span.pm-cell-type {{ methodBadge(row) }}

          template(#cell-actions='{ row }')
            .pm-cell-actions(@click.stop)
              BaseButton(
                variant='ghost',
                size='sm',
                icon-only,
                :aria-label='$t("common.action.copy")',
                :title='$t("common.action.copy")',
                @click='copyValue(primaryCopyValue(row))'
              )
                template(#icon-left)
                  q-icon(name='content_copy', size='16px')
              DeletePaymentButton(
                :username='username',
                :method_id='row.method_id',
                mode='menu'
              )

      //- Мобильная карточка (≤ 600px, паттерн Wise iOS): банк + «три точки» сверху, номер + копирование снизу.
      .pm-mobile-list
        template(v-if='firstLoad && !methods.length')
          .pm-mobile-card.pm-mobile-card--skel(v-for='n in 2', :key='n')
            .pm-mobile-card__head
              q-skeleton(type='text', width='52%')
              q-skeleton(type='text', width='24px')
            .pm-mobile-card__value-row
              q-skeleton(type='text', width='64%')
              q-skeleton(type='text', width='24px')

        template(v-else)
          article.pm-mobile-card(
            v-for='method in methods',
            :key='method.method_id',
            @click='openDrawer(method)'
          )
            .pm-mobile-card__head
              .pm-mobile-card__bank
                q-icon.pm-bank-icon(:name='methodIcon(method)', size='20px')
                .pm-mobile-card__bank-text
                  .pm-mobile-card__name {{ primaryTitle(method) }}
                  .pm-mobile-card__sub(v-if='rowSubtitle(method)') {{ rowSubtitle(method) }}
              .pm-mobile-card__menu(@click.stop)
                DeletePaymentButton(
                  :username='username',
                  :method_id='method.method_id',
                  mode='menu'
                )

            .pm-mobile-card__value-row
              span.pm-mobile-card__value(:class='{ "pm-mobile-card__value--mono": method.method_type === "bank_transfer" }')
                | {{ primaryDisplayValue(method) }}
              .pm-mobile-card__copy(@click.stop)
                BaseButton(
                  variant='ghost',
                  size='sm',
                  icon-only,
                  :aria-label='$t("common.action.copy")',
                  :title='$t("common.action.copy")',
                  @click='copyValue(primaryCopyValue(method))'
                )
                  template(#icon-left)
                    q-icon(name='content_copy', size='17px')

    EmptyState(
      v-else,
      :title='$t("user.paymentMethods.emptyTitle")',
      :body='$t("user.paymentMethods.emptyBody")'
    )
      template(#icon)
        q-icon(name='credit_card', size='48px')

    //- Правая панель с полными реквизитами выбранного способа.
    DetailsDrawer(
      v-model='drawerOpen',
      :title='selectedMethod ? primaryTitle(selectedMethod) : ""',
      :width='460'
    )
      .pm-drawer(v-if='selectedMethod')
        .pm-drawer__hero
          .pm-drawer__value(:class='{ "pm-drawer__value--mono": selectedMethod.method_type === "bank_transfer" }')
            | {{ primaryDisplayValue(selectedMethod) }}
          .pm-drawer__meta
            span {{ methodSubtitle(selectedMethod) }}
            span.pm-drawer__dot ·
            span {{ methodBadge(selectedMethod) }}

        BaseBanner(
          v-if='selectedMethod.method_type === "sbp" && isSBPData(selectedMethod.data) && !selectedMethod.data.bank_name',
          variant='info'
        )
          | {{ $t('user.paymentMethods.sbpBankMissingText') }}

        section.pm-drawer__section
          h4.pm-drawer__section-title {{ $t('user.paymentMethods.drawerDetailsTitle') }}
          .pm-drawer__rows
            DataRow(
              v-if='selectedMethod.method_type === "sbp" && isSBPData(selectedMethod.data) && selectedMethod.data.bank_name',
              align='spread',
              :label='$t("user.paymentMethods.bankLabel")',
              :value='selectedMethod.data.bank_name'
            )
            DataRow(
              v-if='selectedMethod.method_type === "sbp" && isSBPData(selectedMethod.data)',
              align='spread',
              :label='$t("user.paymentMethods.phoneLabel")',
              :value='selectedMethod.data.phone',
              mono,
              copyable
            )
            template(v-if='selectedMethod.method_type === "bank_transfer" && isBankTransferData(selectedMethod.data)')
              DataRow(
                v-if='selectedMethod.data.bank_name',
                align='spread',
                :label='$t("user.paymentMethods.bankLabel")',
                :value='selectedMethod.data.bank_name'
              )
              DataRow(
                v-if='selectedMethod.data.currency',
                align='spread',
                :label='$t("user.paymentMethods.currencyLabel")',
                :value='selectedMethod.data.currency'
              )
              DataRow(
                align='spread',
                :label='$t("user.paymentMethods.accountNumberLabel")',
                :value='selectedMethod.data.account_number',
                mono,
                copyable
              )
              DataRow(
                align='spread',
                :label='$t("user.paymentMethods.bikLabel")',
                :value='selectedMethod.data.details.bik',
                mono,
                copyable
              )
              DataRow(
                align='spread',
                :label='$t("user.paymentMethods.corrAccountLabel")',
                :value='selectedMethod.data.details.corr',
                mono,
                copyable
              )

      template(#footer, v-if='selectedMethod')
        .pm-drawer__footer
          BaseButton(
            variant='secondary',
            size='sm',
            @click='copyValue(primaryCopyValue(selectedMethod))'
          )
            | {{ $t('common.action.copy') }}
          DeletePaymentButton(
            :username='username',
            :method_id='selectedMethod.method_id',
            mode='danger',
            @deleted='drawerOpen = false'
          )
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import { copyToClipboard, Notify } from 'quasar';
import { useWalletStore } from 'src/entities/Wallet';
import { useSystemStore } from 'src/entities/System/model';
import { useFirstLoad } from 'src/shared/lib/composables';
import type {
  IBankTransferData,
  IPaymentMethodData,
  ISBPData,
} from 'src/entities/Wallet/model/types';
import { DeletePaymentButton } from 'src/features/PaymentMethod/DeletePaymentMethod/ui';
import { BaseBanner, BaseButton, BaseTable, DataRow, DetailsDrawer, EmptyState } from '@coopenomics/ui-kit';
import type { BaseTableColumn } from '@coopenomics/ui-kit';
import { lt } from '@coopenomics/i18n';
import { t } from 'src/shared/i18n';

const props = defineProps({
  username: {
    type: String,
    required: true,
  },
  compact: {
    type: Boolean,
    default: false,
  },
  dialog: {
    type: Boolean,
    default: false,
  },
});

const { info } = useSystemStore();
const wallet = useWalletStore();

const username = computed(() => props.username);
const methods = computed<IPaymentMethodData[]>(() => wallet.methods ?? []);
const loading = ref(methods.value.length === 0);
const firstLoad = useFirstLoad(loading);

const selectedMethodId = ref<string | null>(null);
const selectedMethod = computed<IPaymentMethodData | null>(() => {
  if (!selectedMethodId.value) return null;
  return methods.value.find((m) => m.method_id === selectedMethodId.value) ?? null;
});
const drawerOpen = computed({
  get: () => selectedMethod.value !== null,
  set: (open: boolean) => {
    if (!open) selectedMethodId.value = null;
  },
});

function openDrawer(method: IPaymentMethodData): void {
  selectedMethodId.value = method.method_id;
}

const columns = computed<BaseTableColumn<IPaymentMethodData>[]>(() => [
  { key: 'bank', label: t('user.paymentMethods.bankLabel') },
  { key: 'value', label: t('user.paymentMethods.detailsColumnLabel'), width: '240px', nowrap: true },
  { key: 'type', label: t('user.paymentMethods.typeColumnLabel'), width: '140px', nowrap: true },
  { key: 'actions', label: t('user.paymentMethods.actionsColumnLabel'), width: '110px', align: 'right', nowrap: true },
]);

// realtime: нет источника в виджете — кошелёк со способами оплаты живёт по ленте для всего приложения (registerWalletLive), здесь только первая загрузка.
watch(
  [username, () => info.coopname],
  async ([user, coopname]) => {
    if (!user || !coopname) return;
    loading.value = true;
    try {
      await wallet.loadUserWallet({ coopname, username: user });
    } finally {
      loading.value = false;
    }
  },
  { immediate: true },
);

function isSBPData(data: ISBPData | IBankTransferData): data is ISBPData {
  return (data as ISBPData).phone !== undefined;
}

function isBankTransferData(
  data: ISBPData | IBankTransferData,
): data is IBankTransferData {
  return (data as IBankTransferData).account_number !== undefined;
}

function methodIcon(method: IPaymentMethodData): string {
  return method.method_type === 'sbp' ? 'smartphone' : 'account_balance';
}

function primaryTitle(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp' && isSBPData(method.data)) {
    return method.data.bank_name?.trim() || t('user.paymentMethods.methodSbp');
  }
  if (method.method_type === 'bank_transfer' && isBankTransferData(method.data)) {
    return method.data.bank_name?.trim() || t('user.paymentMethods.methodBankTransfer');
  }
  return t('user.paymentMethods.methodBankTransfer');
}

function methodSubtitle(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp') {
    return t('user.paymentMethods.methodSbp');
  }
  if (isBankTransferData(method.data) && method.data.currency) {
    return `${t('user.paymentMethods.methodBankTransfer')} · ${method.data.currency}`;
  }
  return t('user.paymentMethods.methodBankTransfer');
}

function rowSubtitle(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp' && isSBPData(method.data) && !method.data.bank_name?.trim()) {
    return t('user.paymentMethods.sbpBankMissingText');
  }
  return methodSubtitle(method);
}

function methodBadge(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp') {
    return t('user.paymentMethods.sbpShort');
  }
  if (isBankTransferData(method.data) && method.data.currency) {
    return method.data.currency;
  }
  return t('user.paymentMethods.methodBankTransfer');
}

function maskAccount(account: string): string {
  const digits = (account ?? '').trim();
  if (digits.length <= 4) return digits;
  return `•••• ${digits.slice(-4)}`;
}

function primaryDisplayValue(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp' && isSBPData(method.data)) {
    return method.data.phone;
  }
  if (method.method_type === 'bank_transfer' && isBankTransferData(method.data)) {
    return maskAccount(method.data.account_number);
  }
  return '—';
}

function primaryCopyValue(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp' && isSBPData(method.data)) {
    return method.data.phone;
  }
  if (method.method_type === 'bank_transfer' && isBankTransferData(method.data)) {
    return method.data.account_number;
  }
  return '';
}

async function copyValue(value: string): Promise<void> {
  const text = String(value ?? '').trim();
  if (!text) return;
  try {
    await copyToClipboard(text);
    Notify.create({
      type: 'positive',
      message: lt('uiKit.dataRow.copiedText'),
      timeout: 1200,
      position: 'top',
    });
  } catch {
    Notify.create({
      type: 'negative',
      message: lt('uiKit.dataRow.copyErrorText'),
      timeout: 2000,
      position: 'top',
    });
  }
}
</script>

<style lang="scss" scoped>
.payment-methods {
  padding: var(--p-6, 24px);

  &--compact {
    padding: 0;
  }
}

/* ─── Ячейка банка с мини-картой (Mercury / Airwallex) ─────────────────── */
.pm-cell-bank {
  display: flex;
  align-items: center;
  gap: var(--p-3, 12px);
  min-width: 0;
}

.pm-bank-icon {
  color: var(--p-ink-3);
  flex-shrink: 0;
}

.pm-cell-type {
  font-size: var(--p-fs-body-sm, 13px);
  font-weight: 500;
  color: var(--p-ink-2);
}

.pm-cell-bank__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.pm-cell-bank__name {
  font-weight: 600;
  color: var(--p-ink);
  overflow-wrap: anywhere;
}

.pm-cell-bank__sub {
  font-size: var(--p-fs-meta, 12px);
  color: var(--p-ink-3);
  overflow-wrap: anywhere;
}

.pm-cell-value {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--p-ink);

  &--mono {
    font-family: var(--p-mono);
  }
}

.pm-copy-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--p-2, 8px);
  padding: 2px 6px;
  margin: -2px -6px;
  border: 0;
  border-radius: var(--p-r-xs, 6px);
  background: transparent;
  font: inherit;
  color: var(--p-ink);
  cursor: pointer;
  transition: color var(--p-dur-fast, 120ms), background var(--p-dur-fast, 120ms);

  &:hover {
    color: var(--p-primary);
    background: var(--p-primary-soft);
  }

  &:hover .pm-copy-btn__ico {
    color: var(--p-primary);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--p-focus-ring);
  }
}

.pm-copy-btn__val {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;

  &--mono {
    font-family: var(--p-mono);
  }
}

.pm-copy-btn__ico {
  color: var(--p-ink-3);
  flex-shrink: 0;
  transition: color var(--p-dur-fast, 120ms);
}

.pm-cell-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--p-1, 4px);
  margin-right: -6px;
}

/* ─── Правая панель DetailsDrawer ──────────────────────────────────────── */
.pm-drawer {
  display: flex;
  flex-direction: column;
  gap: var(--p-5, 20px);
}

.pm-drawer__hero {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
  padding-bottom: var(--p-4, 16px);
  border-bottom: 1px solid var(--p-line);
}

.pm-drawer__value {
  font-size: var(--p-fs-h1, 24px);
  line-height: var(--p-lh-h1, 1.2);
  font-weight: 600;
  letter-spacing: -0.018em;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);

  &--mono {
    font-family: var(--p-mono);
  }
}

.pm-drawer__meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--p-2, 8px);
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink-2);
}

.pm-drawer__dot {
  color: var(--p-ink-3);
}

.pm-drawer__section {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
}

.pm-drawer__section-title {
  margin: 0;
  font-size: var(--p-fs-body-sm, 13px);
  font-weight: 600;
  color: var(--p-ink-2);
}

.pm-drawer__rows {
  display: flex;
  flex-direction: column;
  gap: var(--p-1, 4px);
}

.pm-drawer__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--p-2, 8px);
  width: 100%;
}

/* ─── Компактный список внутри диалога ManagePaymentMethodsDialog ───────── */
.pm-dialog-list {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
}

.pm-dialog-item {
  display: flex;
  flex-direction: column;
  gap: var(--p-2, 8px);
  padding: var(--p-3, 12px) var(--p-4, 16px);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  background: var(--p-surface);
}

.pm-dialog-item__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-2, 8px);
}

/* ─── Мобильная карточка (≤ 600px, паттерн Wise iOS) ─────────────────── */
.pm-mobile-list {
  display: none;
  flex-direction: column;
  gap: var(--p-3, 12px);
}

.pm-mobile-card {
  display: flex;
  flex-direction: column;
  padding: var(--p-4, 16px);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  background: var(--p-surface);
  box-shadow: var(--p-shadow-card);
  cursor: pointer;
  transition: background var(--p-dur-fast, 120ms), border-color var(--p-dur-fast, 120ms);

  &:active {
    background: var(--p-surface-2);
  }

  &--skel {
    cursor: default;
    pointer-events: none;
  }
}

.pm-mobile-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-3, 12px);
}

.pm-mobile-card__bank {
  display: flex;
  align-items: center;
  gap: var(--p-3, 12px);
  min-width: 0;
}

.pm-mobile-card__bank-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.pm-mobile-card__name {
  font-size: 15px;
  line-height: 1.3;
  font-weight: 600;
  color: var(--p-ink);
  overflow-wrap: anywhere;
}

.pm-mobile-card__sub {
  font-size: var(--p-fs-meta, 12px);
  line-height: 1.35;
  color: var(--p-ink-3);
  overflow-wrap: anywhere;
}

.pm-mobile-card__menu {
  flex-shrink: 0;
  margin: -4px -6px 0 0;
}

.pm-mobile-card__value-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-3, 12px);
  margin-top: var(--p-3, 12px);
  padding-top: var(--p-3, 12px);
  border-top: 1px solid var(--p-line);
}

.pm-mobile-card__value {
  font-size: 16px;
  line-height: 1.3;
  font-weight: 600;
  letter-spacing: -0.01em;
  font-variant-numeric: tabular-nums;
  color: var(--p-ink);
  overflow-wrap: anywhere;

  &--mono {
    font-family: var(--p-mono);
  }
}

.pm-mobile-card__copy {
  flex-shrink: 0;
  margin-right: -6px;
}

@media (max-width: 768px) {
  .payment-methods {
    padding: var(--p-4, 16px);

    &--compact {
      padding: 0;
    }
  }
}

@media (max-width: 600px) {
  .pm-desktop-table {
    display: none;
  }

  .pm-mobile-list {
    display: flex;
  }
}
</style>
