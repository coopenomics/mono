import type { DesktopWalletCard } from 'src/shared/lib/types/desktop-wallet';
import { walletCards as capitalWalletCards } from '../../../extensions/capital/install';
import { walletCards as edubridgeWalletCards } from '../../../extensions/edubridge/install';
import { shallowRef } from 'vue';
import type { FrameWalletCard } from 'src/widgets/IsolatedAppFrame/model/descriptor';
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
 * Кошельки расширений ядра — по имени расширения. Приложение каталога своих
 * кошельков здесь не держит: оно объявляет их в манифесте
 * (`coopenomics.frontend.walletCards`), стол получает их из описателя стола
 * приложения (487-51). Так вынос расширения в каталог не теряет карточки:
 * «Стол заказов» 05.12.2026 их потерял — реестр искал расширение `market`,
 * а меню несло имя пакета.
 */
const WALLET_CARDS_BY_EXTENSION: Record<string, DesktopWalletCard[]> = {
  capital: capitalWalletCards,
  edubridge: edubridgeWalletCards,
};

/** Карточки, объявленные приложениями каталога, — по имени пакета. */
const appWalletCards = shallowRef<Record<string, DesktopWalletCard[]>>({});

/** Описатель стола приложения разобран: запомнить его карточки кошельков. */
export function setAppWalletCards(packageId: string, cards: FrameWalletCard[]): void {
  appWalletCards.value = {
    ...appWalletCards.value,
    [packageId]: cards.map((card) => ({
      wallet_name: card.wallet,
      label: card.title,
      ...(card.description ? { description: card.description } : {}),
      accent: 'wallet',
      icon: card.icon,
      ...(card.hideWhenEmpty ? { hideWhenEmpty: true } : {}),
    })),
  };
}

/**
 * Собрать карточки кошельков для рендера на столе пайщика по набору
 * установленных расширений (их `extension_name`). Дедуп по `wallet_name`.
 */
export function collectWalletCards(installedExtensionNames: Iterable<string>): DesktopWalletCard[] {
  // Главный паевой кошелёк ЦК — первым (приоритет), сразу за ним кошельки
  // расширений. Минимальный неснижаемый остаток рендерится ещё выше отдельной
  // карточкой виджета, мимо реестра.
  const collected: DesktopWalletCard[] = [...CORE_WALLET_CARDS];

  // Пакет без записи в реестре — приложение каталога: его карточки из описателя.
  for (const ext of installedExtensionNames) {
    const cards = WALLET_CARDS_BY_EXTENSION[ext] ?? appWalletCards.value[ext];
    if (cards) collected.push(...cards);
  }

  const seen = new Set<string>();
  return collected.filter((card) => {
    if (seen.has(card.wallet_name)) return false;
    seen.add(card.wallet_name);
    return true;
  });
}
