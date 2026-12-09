import { ref } from 'vue';

/**
 * История движений одного кошелька пайщика на странице кошелька. Карточку
 * кошелька нажимают в одном виджете, правая панель с историей живёт в другом —
 * значение общее для обоих. `null` — панель закрыта (слово владельца
 * 09.12.2026: история — под конкретным кошельком, в правой панели, а не
 * отбором общего списка под карточками).
 */
export const walletMovementsFilter = ref<string | null>(null);

/** Шапка панели — то же, что на карточке кошелька: название, назначение, остаток. */
export interface WalletHistoryHead {
  title: string;
  subtitle?: string;
  balance: string;
  symbol: string;
}

export const walletHistoryHead = ref<WalletHistoryHead | null>(null);

/** Нажатие на карточку кошелька: открыть панель с историей его движений. */
export function openWalletHistory(walletName: string, head: WalletHistoryHead): void {
  walletHistoryHead.value = head;
  walletMovementsFilter.value = walletName;
}

/** Закрыть панель истории кошелька. */
export function closeWalletHistory(): void {
  walletMovementsFilter.value = null;
}
