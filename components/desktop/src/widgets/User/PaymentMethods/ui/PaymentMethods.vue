<template lang="pug">
.payment-methods(:class='{ "payment-methods--dialog": dialog, "payment-methods--compact": compact }')
  .payment-methods__list(v-if='wallet.methods && wallet.methods.length > 0')
    //- Карточка реквизитов по канону (эталон WalletCard / OrderCard layout="row"):
    //- 1) акцентная плитка иконки (deep teal) + банк и способ (опознание)
    //- 2) главный реквизит (телефон / счёт) крупно и контрастно с копированием
    //- 3) акцентный чип способа и кнопка удаления справа
    .pm-card(v-for='method in wallet.methods', :key='method.method_id')
      .pm-card__row
        .pm-card__ico(:class='`pm-card__ico--${method.method_type}`')
          q-icon(:name='methodIcon(method)', size='22px')

        .pm-card__ident
          .pm-card__title {{ primaryTitle(method) }}
          .pm-card__subtitle {{ methodSubtitle(method) }}

        .pm-card__value(v-if='method.method_type === "sbp" && isSBPData(method.data)')
          span.pm-card__primary-num {{ method.data.phone }}
          button.pm-card__copy(
            type='button',
            :aria-label='$t("common.action.copy")',
            @click='copyText(method.method_id, method.data.phone)'
          )
            q-icon(:name='copiedId === method.method_id ? "check" : "content_copy"', size='15px')

        .pm-card__value(v-else-if='method.method_type === "bank_transfer" && isBankTransferData(method.data)')
          span.pm-card__primary-num.pm-card__primary-num--mono {{ maskAccount(method.data.account_number) }}
          button.pm-card__copy(
            type='button',
            :aria-label='$t("common.action.copy")',
            @click='copyText(method.method_id, method.data.account_number)'
          )
            q-icon(:name='copiedId === method.method_id ? "check" : "content_copy"', size='15px')

        .pm-card__side
          BaseChip(:variant='methodChipVariant(method)', size='sm') {{ methodBadge(method) }}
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
import { BaseChip, DataRow, EmptyState } from '@coopenomics/ui-kit';
import type { BaseChipVariant } from '@coopenomics/ui-kit';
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

function methodSubtitle(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp') return t('user.paymentMethods.methodSbp');
  return t('user.paymentMethods.methodBankTransfer');
}

function methodBadge(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp') return t('user.paymentMethods.sbpShort');
  if (isBankTransferData(method.data) && method.data.currency) {
    return method.data.currency;
  }
  return t('user.paymentMethods.methodBankTransfer');
}

function methodChipVariant(method: IPaymentMethodData): BaseChipVariant {
  return method.method_type === 'sbp' ? 'accent' : 'info';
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
    grid-template-columns: 44px minmax(0, 1fr) auto auto;
    grid-template-areas: 'ico ident value side';
    column-gap: var(--p-4, 16px);
    align-items: center;
  }

  // Плитка иконки по канону WalletCard: deep teal для СБП, спокойный info для банковского счёта.
  &__ico {
    grid-area: ico;
    width: 44px;
    height: 44px;
    border-radius: var(--p-r-sm, 8px);
    display: grid;
    place-items: center;
    background: var(--p-primary-soft);
    color: var(--p-primary);
    box-shadow: inset 0 0 0 1px var(--p-primary-line);
    flex-shrink: 0;

    &--bank_transfer {
      background: var(--p-info-soft);
      color: var(--p-info);
      box-shadow: inset 0 0 0 1px var(--p-line-1);
    }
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
    display: inline-flex;
    align-items: center;
    gap: var(--p-2, 8px);
    justify-self: end;
  }

  &__primary-num {
    font-size: var(--p-fs-h2, 17px);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--p-ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;

    &--mono {
      font-family: var(--p-mono);
    }
  }

  &__copy {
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

    &:hover {
      color: var(--p-primary);
      background: var(--p-primary-soft);
    }
  }

  &__side {
    grid-area: side;
    display: inline-flex;
    align-items: center;
    gap: var(--p-2, 8px);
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

// В диалоге (ширина md = 560px) и на узком экране — компактный двухъярусный вид.
.payment-methods--dialog .pm-card__row {
  grid-template-columns: 44px minmax(0, 1fr) auto;
  grid-template-areas:
    'ico ident side'
    'value value value';
  row-gap: var(--p-3, 12px);
}

.payment-methods--dialog .pm-card__value {
  justify-self: start;
  padding-top: var(--p-2, 8px);
  border-top: 1px solid var(--p-line);
  width: 100%;
  justify-content: space-between;
}

@media (max-width: 768px) {
  .payment-methods {
    padding: var(--p-4, 16px);

    &--compact {
      padding: 0;
    }
  }

  .pm-card__row {
    grid-template-columns: 44px minmax(0, 1fr) auto;
    grid-template-areas:
      'ico ident side'
      'value value value';
    row-gap: var(--p-3, 12px);
  }

  .pm-card__value {
    justify-self: start;
    padding-top: var(--p-2, 8px);
    border-top: 1px solid var(--p-line);
    width: 100%;
    justify-content: space-between;
  }
}
</style>
