<template lang="pug">
.payment-methods(:class='{ "payment-methods--dialog": dialog, "payment-methods--compact": compact }')
  .payment-methods__list(v-if='wallet.methods && wallet.methods.length > 0')
    //- Карточка реквизитов: единый фирменный цвет плитки (--p-primary),
    //- без лишних чипов и кнопок копирования — нажатие на значение копирует его сразу.
    .pm-card(v-for='method in wallet.methods', :key='method.method_id')
      .pm-card__row
        .pm-card__ico
          q-icon(:name='methodIcon(method)', size='20px')

        .pm-card__ident
          .pm-card__title {{ primaryTitle(method) }}
          .pm-card__subtitle {{ methodSubtitle(method) }}

        button.pm-card__value(
          v-if='method.method_type === "sbp" && isSBPData(method.data)',
          type='button',
          :title='$t("common.action.copy")',
          @click='copyValue(method.data.phone)'
        ) {{ method.data.phone }}

        button.pm-card__value.pm-card__value--mono(
          v-else-if='method.method_type === "bank_transfer" && isBankTransferData(method.data)',
          type='button',
          :title='$t("common.action.copy")',
          @click='copyValue(method.data.account_number)'
        ) {{ maskAccount(method.data.account_number) }}

        .pm-card__side
          DeletePaymentButton(
            :username='username',
            :method_id='method.method_id'
          )

      //- Старый СБП без названия банка — спокойная подсказка.
      .pm-card__note(v-if='method.method_type === "sbp" && isSBPData(method.data) && !method.data.bank_name')
        | {{ $t('user.paymentMethods.sbpBankMissingText') }}

      //- Подробности банковского счёта: нажатие на значение копирует его.
      .pm-card__details(
        v-if='method.method_type === "bank_transfer" && isBankTransferData(method.data)'
      )
        DataRow(align='spread', :label='$t("user.paymentMethods.accountNumberLabel")', mono)
          template(#value-override)
            button.pm-card__copy-text(
              type='button',
              :title='$t("common.action.copy")',
              @click='copyValue(method.data.account_number)'
            ) {{ method.data.account_number }}
        DataRow(align='spread', :label='$t("user.paymentMethods.bikLabel")', mono)
          template(#value-override)
            button.pm-card__copy-text(
              type='button',
              :title='$t("common.action.copy")',
              @click='copyValue(method.data.details.bik)'
            ) {{ method.data.details.bik }}
        DataRow(align='spread', :label='$t("user.paymentMethods.corrAccountLabel")', mono)
          template(#value-override)
            button.pm-card__copy-text(
              type='button',
              :title='$t("common.action.copy")',
              @click='copyValue(method.data.details.corr)'
            ) {{ method.data.details.corr }}

  EmptyState(
    v-else,
    :title='$t("user.paymentMethods.emptyTitle")',
    :body='$t("user.paymentMethods.emptyBody")'
  )
    template(#icon)
      q-icon(name='credit_card', size='48px')
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { copyToClipboard, Notify } from 'quasar';
import { useWalletStore } from 'src/entities/Wallet';
import { useSystemStore } from 'src/entities/System/model';
import type {
  IBankTransferData,
  IPaymentMethodData,
  ISBPData,
} from 'src/entities/Wallet/model/types';
import { DeletePaymentButton } from 'src/features/PaymentMethod/DeletePaymentMethod/ui';
import { DataRow, EmptyState } from '@coopenomics/ui-kit';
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

// realtime: нет источника в виджете — кошелёк со способами оплаты живёт по ленте для всего приложения (registerWalletLive), здесь только первая загрузка.
wallet.loadUserWallet({ coopname: info.coopname, username: username.value });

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
  if (method.method_type === 'sbp') return t('user.paymentMethods.methodSbp');
  if (isBankTransferData(method.data) && method.data.currency) {
    return `${t('user.paymentMethods.methodBankTransfer')} · ${method.data.currency}`;
  }
  return t('user.paymentMethods.methodBankTransfer');
}

function maskAccount(account: string): string {
  const digits = (account ?? '').trim();
  if (digits.length <= 4) return digits;
  return `•••• ${digits.slice(-4)}`;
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

  &__list {
    display: flex;
    flex-direction: column;
    gap: var(--p-3, 12px);
  }

  &--compact {
    padding: 0;
  }
}

.pm-card {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
  padding: var(--p-4, 16px) var(--p-5, 20px);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md, 12px);
  background: var(--p-surface);
  transition: border-color var(--p-dur-base, 180ms);

  &:hover {
    border-color: var(--p-line-2);
  }

  &__row {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr) auto auto;
    grid-template-areas: 'ico ident value side';
    column-gap: var(--p-4, 16px);
    align-items: center;
  }

  // Единый фирменный цвет плитки по канону (без разноцветных акцентов).
  &__ico {
    grid-area: ico;
    width: 40px;
    height: 40px;
    border-radius: var(--p-r-sm, 8px);
    display: grid;
    place-items: center;
    background: var(--p-primary-soft);
    color: var(--p-primary);
    box-shadow: inset 0 0 0 1px var(--p-primary-line);
    flex-shrink: 0;
  }

  &__ident {
    grid-area: ident;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  &__title {
    font-size: var(--p-fs-h3, 15px);
    font-weight: 600;
    line-height: var(--p-lh-h3, 1.35);
    color: var(--p-ink);
    overflow-wrap: anywhere;
  }

  &__subtitle {
    font-size: var(--p-fs-meta, 12px);
    color: var(--p-ink-2);
  }

  &__value {
    grid-area: value;
    justify-self: end;
    padding: 2px 6px;
    margin: -2px -6px;
    border: 0;
    border-radius: var(--p-r-xs, 6px);
    background: transparent;
    font-family: inherit;
    font-size: var(--p-fs-h2, 17px);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--p-ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: pointer;
    transition: color var(--p-dur-fast, 120ms), background var(--p-dur-fast, 120ms);

    &:hover {
      color: var(--p-primary);
      background: var(--p-primary-soft);
    }

    &--mono {
      font-family: var(--p-mono);
    }
  }

  &__side {
    grid-area: side;
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  &__note {
    font-size: var(--p-fs-body-sm, 13px);
    color: var(--p-ink-3);
    line-height: 1.4;
  }

  &__details {
    display: flex;
    flex-direction: column;
    gap: var(--p-1, 4px);
    padding-top: var(--p-3, 12px);
    border-top: 1px solid var(--p-line);
  }

  &__copy-text {
    padding: 1px 6px;
    margin: -1px -6px;
    border: 0;
    border-radius: var(--p-r-xs, 6px);
    background: transparent;
    font-family: var(--p-mono);
    font-size: var(--p-fs-mono, 13px);
    font-feature-settings: 'tnum' 1;
    color: var(--p-ink);
    cursor: pointer;
    transition: color var(--p-dur-fast, 120ms), background var(--p-dur-fast, 120ms);

    &:hover {
      color: var(--p-primary);
      background: var(--p-primary-soft);
    }
  }
}

// В диалоге (ширина md = 560px) и на узком экране — компактный двухъярусный вид.
.payment-methods--dialog .pm-card__row {
  grid-template-columns: 40px minmax(0, 1fr) auto;
  grid-template-areas:
    'ico ident side'
    'value value value';
  row-gap: var(--p-3, 12px);
}

.payment-methods--dialog .pm-card__value {
  justify-self: start;
  padding: var(--p-2, 8px) 6px 2px;
  margin: 0 -6px -2px;
  border-top: 1px solid var(--p-line);
  border-radius: 0 0 var(--p-r-xs, 6px) var(--p-r-xs, 6px);
  width: calc(100% + 12px);
  text-align: left;
}

@media (max-width: 768px) {
  .payment-methods {
    padding: var(--p-4, 16px);

    &--compact {
      padding: 0;
    }
  }

  .pm-card__row {
    grid-template-columns: 40px minmax(0, 1fr) auto;
    grid-template-areas:
      'ico ident side'
      'value value value';
    row-gap: var(--p-3, 12px);
  }

  .pm-card__value {
    justify-self: start;
    padding: var(--p-2, 8px) 6px 2px;
    margin: 0 -6px -2px;
    border-top: 1px solid var(--p-line);
    border-radius: 0 0 var(--p-r-xs, 6px) var(--p-r-xs, 6px);
    width: calc(100% + 12px);
    text-align: left;
  }
}
</style>
