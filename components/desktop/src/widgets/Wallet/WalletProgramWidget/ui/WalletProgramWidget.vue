<template lang="pug">
.wallet-programs(v-if='activeEntries.length > 0 || emptyEntries.length > 0 || minimumBalance')
  //- Рабочие активные кошельки: главный паевой и программы с ненулевым
  //- остатком или резервом — адаптивная сетка во всю ширину.
  .wallet-active-grid(v-if='activeEntries.length > 0')
    WalletCard(
      v-for='entry in activeEntries',
      :key='entry.key',
      tile,
      :program='entry.program',
      :title='entry.title',
      :subtitle='entry.subtitle',
      :icon='entry.icon',
      :balance='entry.balance',
      :symbol='entry.symbol',
      :locked-balance='entry.locked',
      :empty='entry.empty',
      :selected='walletMovementsFilter === entry.key',
      clickable,
      @click='openEntryHistory(entry)',
      @keyup.enter='openEntryHistory(entry)'
    )

  //- Пустые кошельки программ (0,00): единый компактный блок строками ниже,
  //- чтобы нули не забивали главный экран, но оставались доступны в один клик.
  section.wallet-other(v-if='emptyEntries.length > 0')
    .wallet-other__head
      span.wallet-other__title {{ $t('wallet.walletProgramWidget.otherWalletsTitle') }}
      BaseBadge(variant='neutral') {{ emptyEntries.length }}

    .wallet-other__list
      button.wallet-other__row(
        v-for='entry in emptyEntries',
        :key='entry.key',
        type='button',
        :class='{ "wallet-other__row--selected": walletMovementsFilter === entry.key }',
        @click='openEntryHistory(entry)'
      )
        q-icon.wallet-other__ico(:name='entry.icon || "account_balance_wallet"', size='18px')
        .wallet-other__info
          .wallet-other__name {{ entry.title }}
          .wallet-other__sub(v-if='entry.subtitle') {{ entry.subtitle }}
        .wallet-other__right
          span.wallet-other__balance 0,00 {{ currencySign(entry.symbol, uiLocale()) }}
          q-icon.wallet-other__chevron(name='chevron_right', size='18px')

  //- Минимальный неснижаемый остаток: уставный залог, с которым нельзя
  //- совершать операции — спокойная однострочная полоса в самом низу.
  button.wallet-statutory(
    v-if='minimumBalance',
    type='button',
    :class='{ "wallet-statutory--selected": walletMovementsFilter === MIN_SHARE_WALLET }',
    @click='openMinimumHistory'
  )
    q-icon.wallet-statutory__ico(name='lock_outline', size='16px')
    .wallet-statutory__text
      span.wallet-statutory__title {{ $t('wallet.walletProgramWidget.minBalanceTitle') }}
      span.wallet-statutory__sep ·
      span.wallet-statutory__sub {{ $t('wallet.walletProgramWidget.minBalanceSubtitle') }}
    .wallet-statutory__right
      span.wallet-statutory__amount {{ minimumBalance.amount }} {{ currencySign(minimumBalance.symbol, uiLocale()) }}
      q-icon.wallet-statutory__chevron(name='chevron_right', size='16px')

EmptyState(
  v-else,
  :title='$t("wallet.walletProgramWidget.emptyTitle")',
  :body='$t("wallet.walletProgramWidget.emptyBody")'
)
  template(#icon)
    q-icon(name='inbox', size='48px')
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { openWalletHistory, useWalletStore, walletMovementsFilter } from 'src/entities/Wallet';
import type { IUserWalletData } from 'src/entities/Wallet';
import { useSessionStore } from 'src/entities/Session';
import { useSystemStore } from 'src/entities/System/model';
import { useDesktopStore } from 'src/entities/Desktop/model/store';
import { collectWalletCards } from 'src/processes/init-installed-extensions/wallet-cards-registry';
import { WalletCard } from 'src/shared/ui/domain/WalletCard';
import type { WalletProgram } from 'src/shared/ui/domain/WalletCard';
import { BaseBadge, EmptyState, currencySign } from '@coopenomics/ui-kit';
import { splitAsset2Digits } from 'src/shared/lib/utils/formatAsset2Digits';
import { t, uiLocale } from 'src/shared/i18n';

interface WalletCardEntry {
  key: string;
  program: WalletProgram;
  title: string;
  subtitle?: string;
  icon?: string;
  balance: string;
  symbol: string;
  locked?: string;
  empty?: boolean;
}

interface MinimumBalance {
  amount: string;
  symbol: string;
}

/** Главный паевой кошелёк всегда остаётся в верхней сетке, даже при нулевом остатке. */
const MAIN_SHARE_WALLET = 'w.wal.share';
/** Кошелёк минимального паевого взноса: его история — та же панель, что у остальных. */
const MIN_SHARE_WALLET = 'w.reg.minshr';

const walletStore = useWalletStore();
const session = useSessionStore();
const desktop = useDesktopStore();
const { info } = useSystemStore();

const installedExtensions = computed<string[]>(() =>
  desktop.workspaceMenus.map((menu) => menu.extensionName).filter(Boolean),
);

const walletByName = computed<Map<string, IUserWalletData>>(() => {
  const map = new Map<string, IUserWalletData>();
  for (const wallet of walletStore.user_wallets) {
    map.set(wallet.wallet_name, wallet);
  }
  return map;
});

/** Есть ли на кошельке средства: доступные либо заблокированные. */
const hasFunds = (row?: IUserWalletData): boolean => parseFloat(row?.available || '0') > 0 || parseFloat(row?.blocked || '0') > 0;

const cardEntries = computed<WalletCardEntry[]>(() =>
  collectWalletCards(installedExtensions.value)
    // Кошелёк одной роли (преподаватель, поставщик) без средств карточку не занимает.
    .filter((card) => !card.hideWhenEmpty || hasFunds(walletByName.value.get(card.wallet_name)))
    .map((card) => {
      const row = walletByName.value.get(card.wallet_name);
      const available = splitAsset2Digits(row?.available);
      const blocked = splitAsset2Digits(row?.blocked);
      const hasBlocked = parseFloat(row?.blocked || '0') > 0;
      return {
        key: card.wallet_name,
        program: card.accent ?? 'wallet',
        title: card.label,
        subtitle: card.description,
        icon: card.icon,
        balance: available.amount,
        symbol: available.symbol || info.symbols?.root_govern_symbol || 'RUB',
        locked: hasBlocked ? blocked.amount : undefined,
        empty: !hasFunds(row),
      };
    }),
);

/** Главный паевой кошелёк идёт первым в сетке активных плиток. */
const primaryActiveEntries = computed<WalletCardEntry[]>(() =>
  cardEntries.value.filter((entry) => entry.key === MAIN_SHARE_WALLET),
);

/** Остальные кошельки с ненулевым остатком или резервом (например, ЦПП «Благорост»). */
const secondaryActiveEntries = computed<WalletCardEntry[]>(() =>
  cardEntries.value.filter((entry) => entry.key !== MAIN_SHARE_WALLET && !entry.empty),
);

const activeEntries = computed<WalletCardEntry[]>(() => [
  ...primaryActiveEntries.value,
  ...secondaryActiveEntries.value,
]);

/** Пустые кошельки программ — компактный список ниже активной сетки. */
const emptyEntries = computed<WalletCardEntry[]>(() =>
  cardEntries.value.filter((entry) => entry.key !== MAIN_SHARE_WALLET && entry.empty),
);

// Минимальный неснижаемый остаток — паевой взнос пайщика, возвращается
// при выходе из кооператива. Это НЕ баланс кошелька, а самостоятельная
// сущность пайщика — рендерим отдельной карточкой в общей сетке.
const minimumBalance = computed<MinimumBalance | undefined>(() => {
  const raw = session.participantAccount?.minimum_amount;
  if (!raw) return undefined;
  if (parseFloat(raw) <= 0) return undefined;
  const split = splitAsset2Digits(`${raw} ${info.symbols.root_govern_symbol}`);
  return { amount: split.amount, symbol: split.symbol };
});

/** Панель истории кошелька: шапка повторяет карточку — название, назначение, остаток. */
function openEntryHistory(entry: WalletCardEntry): void {
  openWalletHistory(entry.key, { title: entry.title, subtitle: entry.subtitle, balance: entry.balance, symbol: entry.symbol });
}

function openMinimumHistory(): void {
  if (!minimumBalance.value) return;
  openWalletHistory(MIN_SHARE_WALLET, {
    title: t('wallet.walletProgramWidget.minBalanceTitle'),
    subtitle: t('wallet.walletProgramWidget.minBalanceSubtitle'),
    balance: minimumBalance.value.amount,
    symbol: minimumBalance.value.symbol,
  });
}
</script>

<style lang="scss" scoped>
.wallet-programs {
  display: flex;
  flex-direction: column;
  gap: var(--p-6, 24px);
}

.wallet-active-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: var(--p-4, 16px);
}

@media (max-width: 600px) {
  .wallet-active-grid {
    grid-template-columns: 1fr;
    gap: var(--p-3, 12px);
  }
}

/* ─── Компактный список пустых кошельков программ (Airwallex + Revolut) ─── */
.wallet-other {
  display: flex;
  flex-direction: column;
  gap: var(--p-3, 12px);
}

.wallet-other__head {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
}

.wallet-other__title {
  font-size: var(--p-fs-body-sm, 13px);
  font-weight: 600;
  color: var(--p-ink-2);
}

.wallet-other__list {
  display: flex;
  flex-direction: column;
  background: var(--p-surface);
  border: 1px solid var(--p-line-1);
  border-radius: var(--p-r-md, 12px);
  box-shadow: var(--p-shadow-card);
  overflow: hidden;
}

.wallet-other__row {
  display: flex;
  align-items: center;
  gap: var(--p-3, 12px);
  width: 100%;
  padding: var(--p-3, 12px) var(--p-4, 16px);
  border: 0;
  border-bottom: 1px solid var(--p-line);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background var(--p-dur-fast, 120ms);

  &:last-child {
    border-bottom: none;
  }

  &:hover {
    background: var(--p-row-hover, var(--p-surface-2));
  }

  &:hover .wallet-other__chevron {
    color: var(--p-ink-1);
    transform: translateX(2px);
  }

  &:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 2px var(--p-primary-line);
  }

  &--selected {
    background: var(--p-primary-soft);
  }
}

.wallet-other__ico {
  color: var(--p-ink-3);
  flex-shrink: 0;
}

.wallet-other__info {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.wallet-other__name {
  font-size: var(--p-fs-body, 14px);
  font-weight: 500;
  color: var(--p-ink);
  overflow-wrap: anywhere;
}

.wallet-other__sub {
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.wallet-other__right {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  flex-shrink: 0;
}

.wallet-other__balance {
  font-size: var(--p-fs-body, 14px);
  font-weight: 500;
  color: var(--p-ink-3);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.wallet-other__chevron {
  color: var(--p-ink-3);
  transition: color var(--p-dur-fast, 120ms), transform var(--p-dur-fast, 120ms);
}

/* ─── Минимальный неснижаемый остаток (спокойная нижняя полоса) ────────── */
.wallet-statutory {
  display: flex;
  align-items: center;
  gap: var(--p-3, 12px);
  width: 100%;
  padding: var(--p-3, 12px) var(--p-4, 16px);
  border: 1px solid var(--p-line);
  border-radius: var(--p-r-md, 12px);
  background: var(--p-surface-2);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    background var(--p-dur-fast, 120ms),
    border-color var(--p-dur-fast, 120ms);

  &:hover {
    background: var(--p-surface);
    border-color: var(--p-line-1);
  }

  &:hover .wallet-statutory__chevron {
    color: var(--p-ink-1);
    transform: translateX(2px);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--p-focus-ring);
  }

  &--selected {
    background: var(--p-surface);
    border-color: var(--p-primary);
  }
}

.wallet-statutory__ico {
  color: var(--p-ink-3);
  flex-shrink: 0;
}

.wallet-statutory__text {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--p-1, 4px) var(--p-2, 8px);
}

.wallet-statutory__title {
  font-size: var(--p-fs-body-sm, 13px);
  font-weight: 500;
  color: var(--p-ink-2);
}

.wallet-statutory__sep {
  color: var(--p-ink-4);
}

.wallet-statutory__sub {
  font-size: var(--p-fs-body-sm, 13px);
  color: var(--p-ink-3);
}

.wallet-statutory__right {
  display: flex;
  align-items: center;
  gap: var(--p-2, 8px);
  flex-shrink: 0;
}

.wallet-statutory__amount {
  font-size: var(--p-fs-body, 14px);
  font-weight: 600;
  color: var(--p-ink-2);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.wallet-statutory__chevron {
  color: var(--p-ink-3);
  transition: color var(--p-dur-fast, 120ms), transform var(--p-dur-fast, 120ms);
}

@media (max-width: 600px) {
  .wallet-other__row,
  .wallet-statutory {
    padding: var(--p-3, 12px);
  }

  .wallet-other__sub {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .wallet-statutory__sep {
    display: none;
  }

  .wallet-statutory__text {
    flex-direction: column;
    gap: 2px;
  }
}
</style>
