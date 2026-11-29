<script lang="ts" setup>
import { computed, onMounted, ref } from 'vue';
import { BaseButton, BaseDialog } from '@coopenomics/ui-kit';
import { WalletCard } from 'src/shared/ui/domain/WalletCard';
import { DepositButton } from 'src/features/Wallet/DepositToWallet';
import { useWalletStore, type ILoadUserWallet } from 'src/entities/Wallet';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';
import { formatAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { t } from 'src/shared/i18n';

/**
 * Кошелёк в шапке стола заказов (правка 2026-08-13).
 *
 * Заказчик живёт в каталоге, а деньги видел только на столе пайщика: при
 * нехватке средств окно предлагало «пополнить кошелёк», и человек уходил
 * искать его в другом столе; паевой взнос после выдачи возвращался на
 * свободный паевой Стола заказов, которого в каталоге не видно вовсе.
 *
 * Поэтому баланс стола заказов живёт прямо в шапке каталога, рядом с
 * корзиной, а по нажатию открывается окно с разбивкой по кошелькам и взносом.
 * В шапке стоит сумма кошельков, которыми оплачиваются заказы, — человеку
 * важно, на что он может рассчитывать, а не в каком кошельке это лежит;
 * деление по кошелькам и обеспечительная часть к списанию ждут его в окне.
 */

const props = defineProps<{ coopname: string }>();

/** Свободный паевой «Стола заказов» — сюда возвращается паевой взнос после выдачи/отказов, отсюда резервируются новые заказы. */
const MARKET_WALLET = 'w.mkt.share';
/** Главный паевой кошелёк ЦК — источник паевого взноса под заказ. */
const SHARE_WALLET = 'w.wal.share';
/**
 * Обеспечительная часть паевого взноса к списанию (задача 99D-18): после выдачи
 * ждёт конца гарантийного срока и первого числа месяца списывается в членский
 * взнос. Заказы ею не оплачиваются, поэтому в сумму в шапке она не входит.
 */
const DUE_WALLET = 'w.mkt.due';
/**
 * Паевой резерв под заказы и обеспечительная часть под заказы: стоимость
 * имущества и обеспечительная часть заказов до их выдачи. Заказы ими уже
 * оплачены, поэтому в сумму в шапке они не входят; карточки показывают, где
 * лежит паевой взнос после оформления заказа.
 */
const ORDER_WALLET = 'w.mkt.order';
/** Обеспечительная часть паевого взноса под заказы до их выдачи — отдельно от стоимости. */
const SECURE_ORDER_WALLET = 'w.mkt.secure';
/**
 * Паевой взнос инициатора в кооперативные участки (задача 99D-31): паевой взнос
 * по договору участия. Заказы им не оплачиваются; возврат — заявлением на
 * странице «Инициаторы участка». Карточка есть только у инициаторов.
 */
const INVEST_WALLET = 'w.mkt.invest';

const walletStore = useWalletStore();
const session = useSessionStore();
const { info } = useSystemStore();

const dialogOpen = ref(false);
const loading = ref(false);

const symbol = computed(() => info.symbols?.root_govern_symbol || 'RUB');

function walletAmount(walletName: string): string {
  const row = walletStore.user_wallets.find((w) => w.wallet_name === walletName);
  if (!row?.available) return '0,00';
  return formatAsset2Digits(row.available).split(' ')[0] || '0,00';
}

function walletLocked(walletName: string): string | undefined {
  const row = walletStore.user_wallets.find((w) => w.wallet_name === walletName);
  if (!row?.blocked || Number.parseFloat(row.blocked) <= 0) return undefined;
  return formatAsset2Digits(row.blocked).split(' ')[0];
}

/** Доступное на кошельке числом — для суммирования, а не для показа. */
function walletValue(walletName: string): number {
  const row = walletStore.user_wallets.find((w) => w.wallet_name === walletName);
  return Number.parseFloat(row?.available ?? '0') || 0;
}

/**
 * Кошельки стола — одним списком: из него рисуются карточки в окне и по нему же
 * считается сумма в шапке. Раздельные описания разъезжаются — сумма начинает
 * жить своей жизнью от той разбивки, которую человек видит рядом.
 */
const WALLET_CARDS = [
  {
    name: MARKET_WALLET,
    icon: 'savings',
    title: t('marketplace.walletHeaderButton.freeShareWalletLabel'),
    subtitle: t('marketplace.walletHeaderButton.freeShareWalletHint'),
    neutral: false,
    showLocked: true,
    payable: true,
    hideWhenEmpty: false,
  },
  {
    name: ORDER_WALLET,
    icon: 'shopping_bag',
    title: t('marketplace.walletHeaderButton.inOrdersWalletLabel'),
    subtitle: t('marketplace.walletHeaderButton.inOrdersWalletHint'),
    neutral: true,
    showLocked: false,
    payable: false,
    hideWhenEmpty: false,
  },
  {
    name: SECURE_ORDER_WALLET,
    icon: 'verified_user',
    title: t('marketplace.walletHeaderButton.inOrdersSecureWalletLabel'),
    subtitle: t('marketplace.walletHeaderButton.inOrdersSecureWalletHint'),
    neutral: true,
    showLocked: false,
    payable: false,
    hideWhenEmpty: false,
  },
  {
    name: DUE_WALLET,
    icon: 'lock_clock',
    title: t('marketplace.walletHeaderButton.dueWalletLabel'),
    subtitle: t('marketplace.walletHeaderButton.dueWalletHint'),
    neutral: true,
    showLocked: false,
    payable: false,
    hideWhenEmpty: false,
  },
  {
    name: INVEST_WALLET,
    icon: 'volunteer_activism',
    title: t('marketplace.walletHeaderButton.investWalletLabel'),
    subtitle: t('marketplace.walletHeaderButton.investWalletHint'),
    neutral: true,
    showLocked: false,
    payable: false,
    hideWhenEmpty: true,
  },
  {
    name: SHARE_WALLET,
    icon: 'account_balance_wallet',
    title: t('marketplace.walletHeaderButton.mainShareWalletLabel'),
    subtitle: t('marketplace.walletHeaderButton.mainShareWalletHint'),
    neutral: true,
    showLocked: false,
    payable: true,
    hideWhenEmpty: false,
  },
] as const;

const walletCards = computed(() =>
  WALLET_CARDS.filter((card) => !card.hideWhenEmpty || walletValue(card.name) > 0).map((card) => ({
    ...card,
    balance: walletAmount(card.name),
    locked: card.showLocked ? walletLocked(card.name) : undefined,
  })),
);

/**
 * В шапке — всё, чем заказчик может расплатиться: свободный паевой Стола
 * заказов и главный паевой. Обеспечительная часть к списанию заказы не
 * оплачивает и в сумму не входит (задача 99D-18). Из чего сложилась сумма —
 * видно в окне, которое кнопка и открывает.
 */
const totalAmount = computed(() => {
  const sum = WALLET_CARDS.filter((card) => card.payable).reduce((acc, card) => acc + walletValue(card.name), 0);
  return formatAsset2Digits(`${sum.toFixed(4)} ${symbol.value}`);
});

async function loadWallets(): Promise<void> {
  if (!session.username) return;
  loading.value = true;
  try {
    await walletStore.loadUserWallet({
      coopname: props.coopname,
      username: session.username,
    } as ILoadUserWallet);
  } finally {
    loading.value = false;
  }
}

// Кошелёк в каталоге открывают чаще, чем стол пайщика, — данные тянем сами,
// не полагаясь на то, что их уже загрузил другой стол.
// realtime: нет источника в кнопке — кошелёк живёт по ленте для всего приложения (registerWalletLive), здесь только первая загрузка.
onMounted(() => void loadWallets());

function openDialog(): void {
  dialogOpen.value = true;
  void loadWallets();
}
</script>

<template lang="pug">
Teleport(to="#header-actions-host", defer)
  BaseButton(
    v-if="session.username",
    variant="secondary",
    size="sm",
    :aria-label="$t('marketplace.walletHeaderButton.walletTitle')",
    @click="openDialog"
  )
    template(#icon-left)
      q-icon(name="account_balance_wallet", size="16px")
    | {{ totalAmount }}

BaseDialog(v-model="dialogOpen", :title="$t('marketplace.walletHeaderButton.walletTitle')", size="sm")
  //- Сумма — отдельной строкой под названием (`stacked`): в узком окне длинные
  //- заголовки кошельков иначе жмутся к сумме, и соседние карточки ломаются
  //- по-разному — одна в две строки с суммой сбоку, другая с суммой внизу.
  .mp-wallet
    WalletCard(
      v-for="card in walletCards",
      :key="card.name",
      compact,
      stacked,
      :neutral="card.neutral",
      :icon="card.icon",
      :title="card.title",
      :subtitle="card.subtitle",
      :balance="card.balance",
      :symbol="symbol",
      :locked-balance="card.locked",
      :loading="loading"
    )
    .mp-wallet__hint
      | {{ $t('marketplace.walletHeaderButton.explainPart1') }}
      | {{ $t('marketplace.walletHeaderButton.explainPart2') }}
      | {{ $t('marketplace.walletHeaderButton.explainPart3') }}
      | {{ $t('marketplace.walletHeaderButton.explainPart4') }}
      | {{ $t('marketplace.walletHeaderButton.explainPart5') }}
      | {{ $t('marketplace.walletHeaderButton.explainPart6') }}
      | {{ $t('marketplace.walletHeaderButton.explainPart7') }}
  template(#footer)
    DepositButton
</template>

<style scoped lang="scss">
.mp-wallet {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);

  &__hint {
    color: var(--p-ink-2);
    font-size: var(--p-fs-body-sm, 13px);
    line-height: var(--p-lh-body-sm, 1.5);
  }
}
</style>

