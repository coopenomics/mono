<template lang="pug">
//- Кнопка шапки страницы кошелька — каноническая, значок и подпись словами;
//- `short` — короткая подпись «Вернуть» на узком экране (слово владельца 08.12.2026).
BaseButton(
  v-if='walletStore.isWalletAgreementSigned && !micro',
  variant='secondary',
  size='sm',
  @click='showDialog = true'
)
  template(#icon-left)
    q-icon(name='arrow_downward', size='18px')
  | {{ short ? $t('wallet.withdrawButton.submitLabel') : $t('wallet.withdrawButton.buttonLabel') }}
BaseButton(
  v-else-if='walletStore.isWalletAgreementSigned',
  variant='ghost',
  size='sm',
  icon-only,
  :aria-label='$t("wallet.withdrawButton.submitLabel")',
  @click='showDialog = true'
)
  template(#icon-left)
    q-icon(name='arrow_downward', size='18px')
  template(#menu)
    q-tooltip {{ $t('wallet.withdrawButton.submitLabel') }}


BaseDialog(
  v-model='showDialog',
  :title='$t("wallet.withdrawButton.dialogTitle")',
  size='md',
  @update:model-value='(v) => !v && clear()'
)
  //- Возврат идёт через совет: одной фразой — что произойдёт, порядок
  //- рассмотрения свёрнут под «Как проходит возврат» (слово владельца 09.12.2026).
  .withdraw-dialog
    DialogLead(
      icon='account_balance',
      :text='$t("wallet.withdrawButton.lead")',
      :details-label='$t("wallet.withdrawButton.detailsLabel")'
    )
      ul
        li {{ $t('wallet.withdrawButton.detailsStatement') }}
        li {{ $t('wallet.withdrawButton.detailsCouncil') }}
        li {{ $t('wallet.withdrawButton.detailsPayout') }}
    AmountInput(
      v-model='quantity',
      autofocus,
      :label='$t("wallet.withdrawButton.amountLabel")',
      :symbol='currency',
      :hint='availableHint',
      :error='amountError'
    )
    PaymentMethodSelect(
      v-model='selectedMethodId',
      :username='session.username',
      :label='$t("wallet.withdrawButton.methodLabel")',
      required
    )

  template(#footer)
    BaseButton(variant='ghost', type='button', :disabled='isSubmitting', @click='clear') {{ $t('common.action.cancel') }}
    BaseButton(variant='primary', type='button', :loading='isSubmitting', :disabled='!isFormValid', @click='handlerSubmit') {{ $t('wallet.withdrawButton.confirm') }}
</template>
<script setup lang="ts">
import { t } from 'src/shared/i18n';

interface Props {
  micro?: boolean;
  /** Короткая подпись «Вернуть» — шапка страницы кошелька на узком экране. */
  short?: boolean;
}

withDefaults(defineProps<Props>(), {
  micro: false,
  short: false,
});
import { ref, computed, watch } from 'vue';
import { BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { AmountInput, DialogLead, PaymentMethodSelect } from 'src/shared/ui/domain';
import { env } from 'src/shared/config';
import { useWalletStore } from 'src/entities/Wallet';
import { formatAsset2Digits } from 'src/shared/lib/utils';
import { useSystemStore } from 'src/entities/System/model';
import { useSessionStore } from 'src/entities/Session';
import { useReturnByMoney, useWithdrawDialog } from '../model';
import { FailAlert, SuccessAlert } from 'src/shared/api';

const currency = computed(() => env.CURRENCY);
const { showDialog } = useWithdrawDialog();
const quantity = ref();
/** Реквизиты для получения — идентификатор способа из `PaymentMethodSelect`. */
const selectedMethodId = ref<string | null>(null);
const isSubmitting = ref(false);

const walletStore = useWalletStore();
const { info } = useSystemStore();
const session = useSessionStore();
const { processReturnByMoney } = useReturnByMoney();

// Вернуть можно не больше собственного остатка на паевом кошельке — ровно его
// цепь и сверяет. Раньше форма принимала любую сумму: пайщик вводил больше,
// чем у него есть, подписывал заявление и получал отказ с текстом контракта.
// Остаток не загрузился — не блокируем: окончательно сумму проверит цепь.
const availableToReturn = computed<number | null>(() => {
  const share = walletStore.user_wallets.find((w) => w.wallet_name === 'w.wal.share');
  if (!share?.available) return null;
  const amount = Number.parseFloat(share.available);
  return Number.isFinite(amount) ? amount : null;
});

/** Подсказка под полем суммы: сколько можно вернуть — одной строкой, без кнопки и отдельного баланса. */
const availableHint = computed(() =>
  availableToReturn.value === null
    ? undefined
    : t('wallet.withdrawButton.availableHint', { amount: formatAsset2Digits(`${availableToReturn.value.toFixed(4)} ${currency.value}`) }),
);

/** Ошибка суммы — когда пайщик что-то ввёл: ноль или больше остатка. На пустом поле молчим. */
const amountError = computed(() => {
  const value = quantity.value;
  if (value === undefined || value === null || value === '') return undefined;
  if (!(Number(value) > 0)) return t('wallet.withdrawButton.amountPositiveError');
  if (availableToReturn.value !== null && Number(value) > availableToReturn.value) return t('wallet.withdrawButton.amountExceedsBalanceError');
  return undefined;
});

const isFormValid = computed(
  () => Number(quantity.value) > 0 && !amountError.value && selectedMethodId.value !== null && !isSubmitting.value,
);

// Остаток паевого кошелька — при открытии окна: от него зависит предел суммы.
watch(showDialog, async (newValue) => {
  if (newValue) {
    try {
      await walletStore.loadUserWallet({
        coopname: info.coopname,
        username: session.username,
      });
    } catch (error) {
      console.error('Ошибка загрузки методов платежа:', error);
      FailAlert(t('wallet.withdrawButton.methodsLoadError'));
    }
  }
});

const clear = (): void => {
  showDialog.value = false;
  isSubmitting.value = false;
  quantity.value = null;
  selectedMethodId.value = null;
};

const handlerSubmit = async (): Promise<void> => {
  if (!isFormValid.value || !selectedMethodId.value) return;

  isSubmitting.value = true;
  try {
    await processReturnByMoney({
      quantity: quantity.value,
      symbol: env.CURRENCY as string,
      method_id: selectedMethodId.value,
    });
    SuccessAlert(t('wallet.withdrawButton.submitSuccess'));
    clear();
  } catch (e: any) {
    FailAlert(e);
  } finally {
    isSubmitting.value = false;
  }
};
</script>

<style scoped lang="scss">
.withdraw-dialog {
  display: flex;
  flex-direction: column;
  gap: var(--p-5);
}
</style>
