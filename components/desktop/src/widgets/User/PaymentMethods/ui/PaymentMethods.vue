<template lang="pug">
.payment-methods(:class='{ "payment-methods--compact": compact }')
  .payment-methods__grid(v-if='wallet.methods && wallet.methods.length > 0')
    .pm-card(v-for='method in wallet.methods', :key='method.method_id')
      //- Шапка: нейтральная иконка-плитка → банк + бейдж способа + телефон/маска → тихая кнопка удаления.
      .pm-card__head
        .pm-card__ico
          q-icon(:name='methodIcon(method)', size='20px')

        .pm-card__ident
          .pm-card__title-row
            .pm-card__title {{ primaryTitle(method) }}
            BaseBadge.pm-card__badge(variant='neutral') {{ methodBadge(method) }}

          .pm-card__sub(v-if='method.method_type === "sbp" && isSBPData(method.data)')
            span.pm-card__phone {{ method.data.phone }}
            button.pm-card__copy(
              type='button',
              :aria-label='$t("common.action.copy")',
              @click='copyText(method.method_id, method.data.phone)'
            )
              q-icon(:name='copiedId === method.method_id ? "check" : "content_copy"', size='14px')

          .pm-card__sub(v-else-if='method.method_type === "bank_transfer" && isBankTransferData(method.data)')
            span.pm-card__mask {{ maskAccount(method.data.account_number) }}

        .pm-card__actions
          DeletePaymentButton(
            :username='username',
            :method_id='method.method_id',
            size='sm'
          )

      //- Старый СБП без названия банка — спокойная подсказка.
      .pm-card__note(v-if='method.method_type === "sbp" && isSBPData(method.data) && !method.data.bank_name')
        | {{ $t('user.paymentMethods.sbpBankMissingText') }}

      //- Подробности банковского счёта: подпись слева, моноширинное значение справа.
      .pm-card__details(
        v-if='method.method_type === "bank_transfer" && isBankTransferData(method.data)'
      )
        DataRow(
          align='spread',
          :label='$t("user.paymentMethods.accountNumberLabel")',
          :value='method.data.account_number',
          copyable,
          mono
        )
        DataRow(
          align='spread',
          :label='$t("user.paymentMethods.bikLabel")',
          :value='method.data.details.bik',
          copyable,
          mono
        )
        DataRow(
          align='spread',
          :label='$t("user.paymentMethods.corrAccountLabel")',
          :value='method.data.details.corr',
          copyable,
          mono
        )

  EmptyState(
    v-else,
    :title='$t("user.paymentMethods.emptyTitle")',
    :body='$t("user.paymentMethods.emptyBody")'
  )
    template(#icon)
      q-icon(name='credit_card', size='48px')
</template>

<script lang="ts" setup>
import { computed, ref } from 'vue';
import { copyToClipboard } from 'quasar';
import { useWalletStore } from 'src/entities/Wallet';
import { useSystemStore } from 'src/entities/System/model';
import type {
  IBankTransferData,
  IPaymentMethodData,
  ISBPData,
} from 'src/entities/Wallet/model/types';
import { DeletePaymentButton } from 'src/features/PaymentMethod/DeletePaymentMethod/ui';
import { BaseBadge, DataRow, EmptyState } from '@coopenomics/ui-kit';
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
});

const { info } = useSystemStore();
const wallet = useWalletStore();

const username = computed(() => props.username);
const copiedId = ref<string | null>(null);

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

function methodBadge(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp') return 'СБП';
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

async function copyText(id: string, value: string): Promise<void> {
  try {
    await copyToClipboard(value);
    copiedId.value = id;
    // timing: ui — вернуть иконку копирования после короткого подтверждения
    setTimeout(() => {
      if (copiedId.value === id) copiedId.value = null;
    }, 1500);
  } catch {
    // Буфер недоступен — не мешаем работе.
  }
}
</script>

<style lang="scss" scoped>
.payment-methods {
  padding: var(--p-6, 24px);

  &__grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
    gap: var(--p-4, 16px);
    align-items: start;
  }

  &--compact {
    padding: 0;

    .payment-methods__grid {
      grid-template-columns: 1fr;
      gap: var(--p-3, 12px);
    }
  }
}

.pm-card {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
  padding: var(--p-4, 16px);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md, 12px);
  background: var(--p-surface);

  &__head {
    display: flex;
    align-items: center;
    gap: var(--p-3, 12px);
  }

  &__ico {
    width: 40px;
    height: 40px;
    border-radius: var(--p-r-sm, 8px);
    background: var(--p-surface-2);
    color: var(--p-ink-2);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  &__ident {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  &__title-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--p-2, 8px);
  }

  &__title {
    font-size: var(--p-fs-h3, 15px);
    font-weight: 600;
    line-height: var(--p-lh-h3, 1.3);
    color: var(--p-ink);
    overflow-wrap: anywhere;
  }

  &__badge {
    flex-shrink: 0;
  }

  &__sub {
    display: inline-flex;
    align-items: center;
    gap: var(--p-1, 4px);
    min-width: 0;
  }

  &__phone {
    font-size: var(--p-fs-body-sm, 13px);
    color: var(--p-ink-2);
    font-variant-numeric: tabular-nums;
  }

  &__mask {
    font-family: var(--p-mono);
    font-size: var(--p-fs-body-sm, 13px);
    color: var(--p-ink-3);
  }

  &__copy {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: var(--p-r-xs, 6px);
    background: transparent;
    color: var(--p-ink-3);
    cursor: pointer;
    transition: color 0.15s ease, background 0.15s ease;

    &:hover {
      color: var(--p-ink);
      background: var(--p-surface-2);
    }
  }

  &__actions {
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
    gap: var(--p-2, 8px);
    padding-top: var(--p-3, 12px);
    border-top: 1px solid var(--p-line);
  }
}

@media (max-width: 768px) {
  .payment-methods {
    padding: var(--p-4, 16px);

    &__grid {
      grid-template-columns: 1fr;
    }

    &--compact {
      padding: 0;
    }
  }
}
</style>
