import type { DesktopWalletCard } from 'src/shared/lib/types/desktop-wallet';
import { walletCards as capitalWalletCards } from '../../../extensions/capital/install';
import { walletCards as edubridgeWalletCards } from '../../../extensions/edubridge/install';
import { t } from 'src/shared/i18n';

/**
 * Реестр-фабрика кошельков стола пайщика (путь B).
 *
 * Каждое расширение объявляет свои кошельки декларацией `walletCards`
 * в своём `install.ts`. Здесь они собираются по имени расширения; core-набор
 * (паевой кошелёк программы «Цифровой Кошелёк») добавляется всегда первым.
 * `collectWalletCards` берёт только установленные у кооператива расширения,
 * объединяет их декларации с core и дедупит по `wallet_name` (первое
 * вхождение выигрывает — так пересечение нескольких расширений на один
 * кошелёк схлопывается в одну карточку). Главный паевой кошелёк ЦК
 * (`w.wal.share`) идёт ПЕРВЫМ (сразу после минимального неснижаемого
 * остатка, который рендерится отдельной карточкой виджета) — у него
 * приоритет; кошельки расширений идут после него.
 *
 * Что НЕ устанавливается на стол пайщика: Генератор (`w.cap.gen`,
 * кооперативный кошелёк без L3). Членских кошельков в паевой модели нет.
 * Минимальный неснижаемый паевой остаток — отдельная карточка виджета,
 * не через реестр.
 */
const CORE_WALLET_CARDS: DesktopWalletCard[] = [
  {
    wallet_name: 'w.wal.share',
    label: t('initInstalledExtensions.walletCardsRegistry.shareWalletLabel'),
    description: t('initInstalledExtensions.walletCardsRegistry.shareWalletDescription'),
    accent: 'wallet',
    icon: 'account_balance_wallet',
  },
];

/**
 * Кошельки «Стола заказов». Приложение вынесено в каталог (@voskhod/marketplace,
 * 487-46), а кошельки w.mkt.* ведёт контракт ядра: остатки пайщика стол
 * показывает сам, пока у кооператива установлено приложение под именем market.
 */
const MARKET_WALLET_CARDS: DesktopWalletCard[] = [
  {
    wallet_name: 'w.mkt.share',
    label: t('initInstalledExtensions.walletCardsRegistry.market.walletShareLabel'),
    description: t('initInstalledExtensions.walletCardsRegistry.market.walletDescription'),
    accent: 'wallet',
    icon: 'savings',
  },
  {
    wallet_name: 'w.mkt.order',
    label: t('initInstalledExtensions.walletCardsRegistry.market.walletOrderLabel'),
    description: t('initInstalledExtensions.walletCardsRegistry.market.walletDescription'),
    accent: 'wallet',
    icon: 'shopping_bag',
  },
  {
    wallet_name: 'w.mkt.secure',
    label: t('initInstalledExtensions.walletCardsRegistry.market.walletSecureLabel'),
    description: t('initInstalledExtensions.walletCardsRegistry.market.walletDescription'),
    accent: 'wallet',
    icon: 'verified_user',
  },
  {
    wallet_name: 'w.mkt.due',
    label: t('initInstalledExtensions.walletCardsRegistry.market.walletDueLabel'),
    description: t('initInstalledExtensions.walletCardsRegistry.market.walletDescription'),
    accent: 'wallet',
    icon: 'lock_clock',
  },
  {
    // Паевой взнос инициатора в кооперативные участки (99D-31) — только у инициаторов.
    wallet_name: 'w.mkt.invest',
    label: t('initInstalledExtensions.walletCardsRegistry.market.walletInvestLabel'),
    description: t('initInstalledExtensions.walletCardsRegistry.market.walletDescription'),
    accent: 'wallet',
    icon: 'volunteer_activism',
    hideWhenEmpty: true,
  },
];

const WALLET_CARDS_BY_EXTENSION: Record<string, DesktopWalletCard[]> = {
  capital: capitalWalletCards,
  edubridge: edubridgeWalletCards,
  market: MARKET_WALLET_CARDS,
};

/**
 * Собрать карточки кошельков для рендера на столе пайщика по набору
 * установленных расширений (их `extension_name`). Дедуп по `wallet_name`.
 */
export function collectWalletCards(installedExtensionNames: Iterable<string>): DesktopWalletCard[] {
  // Главный паевой кошелёк ЦК — первым (приоритет), сразу за ним кошельки
  // расширений. Минимальный неснижаемый остаток рендерится ещё выше отдельной
  // карточкой виджета, мимо реестра.
  const collected: DesktopWalletCard[] = [...CORE_WALLET_CARDS];

  for (const ext of installedExtensionNames) {
    const cards = WALLET_CARDS_BY_EXTENSION[ext];
    if (cards) collected.push(...cards);
  }

  const seen = new Set<string>();
  return collected.filter((card) => {
    if (seen.has(card.wallet_name)) return false;
    seen.add(card.wallet_name);
    return true;
  });
}
