<template lang="pug">
.payment-methods(:class='{ "payment-methods--dialog": dialog, "payment-methods--compact": compact }')
  .payment-methods__list(v-if='firstLoad && (!wallet.methods || wallet.methods.length === 0)')
    .pm-card.pm-card--skel(v-for='n in 2', :key='n')
      .pm-card__head
        q-skeleton(type='text', width='48%')
        q-skeleton(type='rect', width='52px', height='22px')
      q-skeleton(type='text', width='68%', height='28px')

  .payment-methods__list(v-else-if='wallet.methods && wallet.methods.length > 0')
    //- Карточка реквизитов в едином монохромном банковском стиле с Кошельком:
    //- сверху банк и тип, по центру главный реквизит крупно с копированием в 1 клик.
    .pm-card(v-for='method in wallet.methods', :key='method.method_id')
      .pm-card__head
        .pm-card__bank
          q-icon.pm-card__ico(:name='methodIcon(method)', size='18px')
          span.pm-card__title {{ primaryTitle(method) }}
        .pm-card__head-right
          BaseBadge(v-if='methodBadge(method)', variant='neutral') {{ methodBadge(method) }}
          DeletePaymentButton(
            :username='username',
            :method_id='method.method_id'
          )

      .pm-card__main
        button.pm-card__value(
          v-if='method.method_type === "sbp" && isSBPData(method.data)',
          type='button',
          :title='$t("common.action.copy")',
          @click='copyValue(method.data.phone)'
        )
          span {{ method.data.phone }}
          q-icon.pm-card__copy-ico(name='content_copy', size='15px')

        button.pm-card__value.pm-card__value--mono(
          v-else-if='method.method_type === "bank_transfer" && isBankTransferData(method.data)',
          type='button',
          :title='$t("common.action.copy")',
          @click='copyValue(method.data.account_number)'
        )
          span {{ maskAccount(method.data.account_number) }}
          q-icon.pm-card__copy-ico(name='content_copy', size='15px')

      //- Старый СБП без названия банка — спокойная подсказка.
      .pm-card__note(v-if='method.method_type === "sbp" && isSBPData(method.data) && !method.data.bank_name')
        | {{ $t('user.paymentMethods.sbpBankMissingText') }}

      //- Подробности банковского счёта: единый DataRow с копированием.
      .pm-card__details(
        v-if='method.method_type === "bank_transfer" && isBankTransferData(method.data)'
      )
        DataRow(
          align='spread',
          :label='$t("user.paymentMethods.accountNumberLabel")',
          :value='method.data.account_number',
          mono,
          copyable
        )
        DataRow(
          align='spread',
          :label='$t("user.paymentMethods.bikLabel")',
          :value='method.data.details.bik',
          mono,
          copyable
        )
        DataRow(
          align='spread',
          :label='$t("user.paymentMethods.corrAccountLabel")',
          :value='method.data.details.corr',
          mono,
          copyable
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
import { BaseBadge, DataRow, EmptyState } from '@coopenomics/ui-kit';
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
const loading = ref(wallet.methods.length === 0);
const firstLoad = useFirstLoad(loading);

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

function methodBadge(method: IPaymentMethodData): string {
  if (method.method_type === 'sbp') {
    return t('user.paymentMethods.sbpShort');
  }
  if (isBankTransferData(method.data) && method.data.currency) {
    return method.data.currency;
  }
  return '';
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
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
    gap: var(--p-4, 16px);
    align-items: start;
  }

  &--compact {
    padding: 0;
  }

  &--dialog &__list {
    grid-template-columns: 1fr;
    gap: var(--p-3, 12px);
  }
}

.pm-card {
  display: flex;
  flex-direction: column;
  gap: var(--p-4, 16px);
  min-height: 132px;
  padding: var(--p-5, 20px);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  background: var(--p-surface);
  box-shadow: var(--p-shadow-card);
  transition: border-color var(--p-dur-base, 180ms);

  &:hover {
    border-color: var(--p-line-2);
  }

  &--skel {
    min-height: 120px;
  }

  &__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--p-3, 12px);
  }

  &__bank {
    display: flex;
    align-items: center;
    gap: var(--p-2, 8px);
    min-width: 0;
    flex: 1 1 auto;
  }

  &__ico {
    flex-shrink: 0;
    color: var(--p-ink-2);
  }

  &__title {
    font-size: var(--p-fs-h3, 15px);
    font-weight: 600;
    line-height: var(--p-lh-h3, 1.35);
    letter-spacing: var(--p-ls-h3, -0.005em);
    color: var(--p-ink);
    overflow-wrap: anywhere;
  }

  &__head-right {
    display: inline-flex;
    align-items: center;
    gap: var(--p-2, 8px);
    flex-shrink: 0;
  }

  &__main {
    margin-top: auto;
    display: flex;
    align-items: center;
  }

  &__value {
    display: inline-flex;
    align-items: center;
    gap: var(--p-2, 8px);
    padding: var(--p-1, 4px) var(--p-2, 8px);
    margin: calc(-1 * var(--p-1, 4px)) calc(-1 * var(--p-2, 8px));
    border: 0;
    border-radius: var(--p-r-xs, 6px);
    background: transparent;
    font-family: inherit;
    font-size: 22px;
    font-weight: 600;
    line-height: 1.2;
    letter-spacing: -0.018em;
    color: var(--p-ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    cursor: pointer;
    transition: color var(--p-dur-fast, 120ms), background var(--p-dur-fast, 120ms);

    &:hover {
      color: var(--p-primary);
      background: var(--p-primary-soft);
    }

    &:hover .pm-card__copy-ico {
      color: var(--p-primary);
    }

    &:focus-visible {
      outline: none;
      box-shadow: var(--p-focus-ring);
    }

    &--mono {
      font-family: var(--p-mono);
    }
  }

  &__copy-ico {
    color: var(--p-ink-3);
    flex-shrink: 0;
    transition: color var(--p-dur-fast, 120ms);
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
}

@media (max-width: 768px) {
  .payment-methods {
    padding: var(--p-4, 16px);

    &--compact {
      padding: 0;
    }

    &__list {
      grid-template-columns: 1fr;
      gap: var(--p-3, 12px);
    }
  }

  .pm-card {
    min-height: 116px;
    padding: var(--p-4, 16px);

    &__value {
      font-size: 20px;
    }
  }
}
</style>
