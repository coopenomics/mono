import { shallowRef } from 'vue';
import type { DesktopWalletCard } from 'src/shared/lib/types/desktop-wallet';
import type { FrameWalletCard } from 'src/widgets/IsolatedAppFrame/model/descriptor';

/**
 * Карточки кошельков, объявленные приложениями каталога в описателях их
 * столов (487-51), — по имени пакета. Отдельный модуль без расширений ядра:
 * загрузчик столов приложений записывает карточки в этот модуль и не
 * подтягивает страницы капитала и образования из реестра карточек.
 */
export const appWalletCards = shallowRef<Record<string, DesktopWalletCard[]>>({});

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

