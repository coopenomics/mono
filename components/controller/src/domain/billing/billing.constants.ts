/**
 * Биллинг-кошелёк пайщика-кооператива в леджере оператора (USER_SHARED,
 * решение @ant 2026-06-11). Имя задаёт реестр кошельков ledger2 (`wallets.hpp`).
 */
export const BILLING_WALLET = 'w.wal.bill';

/** Минимальная сумма одного пополнения ресурса документооборота (5 AXON = 50 ₽). */
export const MIN_QUANT_RUB = 50;

/** Токен порта срочного уведомления об исчерпании остатка кошелька членских взносов. */
export const BILLING_BALANCE_ALERT_PORT = Symbol('BILLING_BALANCE_ALERT_PORT');

export interface BillingBalanceAlertPort {
  notifyDepletedNow(coopname: string, balanceRub: number): Promise<void>;
}
