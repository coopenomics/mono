import type {
  FxQuote,
  IntercoopNodeRef,
  IntercoopObligationDirection,
  MoneyAmount,
} from '../protocol/envelopes';

/**
 * Исходящий порт `FEDERATION_CLEARING_PORT` (`federation.clearing`, FR26–FR29, FR38, FR41).
 *
 * Регистрация встречных обязательств в он-чейн книге ребра (`intercoop::recordoblg`),
 * чтение агрегированного состояния ребра и получение курса конвертации
 * (в Фазе 1 возвращает `1:1` для `from_unit === to_unit`; в Фазе 2 подключается к `fxoracle`).
 */

export interface RecordObligationInput {
  /** Целевой сосед (прямое ребро). */
  peer: IntercoopNodeRef;
  direction: IntercoopObligationDirection;
  app: string;
  amount: MoneyAmount;
  /** Уникальная ссылка на операцию (64 hex). */
  op_ref: string;
  /** Хэш первичного документа-основания (64 hex). */
  doc_hash: string;
}

export interface RecordObligationResult {
  edge_key: string;
  /** Порядковый номер записи в двусторонней книге ребра (decimal bigint string). */
  seq: string;
  /** Актуальный бегущий контрольный хэш книги `H_n` после записи. */
  ledger_chain_hash: string;
}

export interface GetEdgeBalanceInput {
  peer: IntercoopNodeRef;
}

export interface EdgeBalanceInfo {
  edge_key: string;
  peer: IntercoopNodeRef;
  outbound_balance: MoneyAmount;
  inbound_balance: MoneyAmount;
  open_balance_limit: MoneyAmount;
  /** Свободный остаток лимита для новых исходящих обязательств. */
  available_outbound_limit: MoneyAmount;
  /** Актуальный вес клиринга `W_clear` в минорных единицах валюты (decimal bigint string). */
  decayed_clearing_vol: string;
  ledger_seq: string;
  ledger_chain_hash: string;
}

export interface GetConversionRateInput {
  from_unit: string;
  to_unit: string;
}

export interface IFederationClearingPort {
  /** Зафиксировать обязательство по ребру в он-чейн книге клиринга с проверкой `H_n`. */
  recordObligation(input: RecordObligationInput): Promise<RecordObligationResult>;

  /** Прочитать агрегированный баланс, лимит и контрольный хэш ребра с соседом. */
  getEdgeBalance(input: GetEdgeBalanceInput): Promise<EdgeBalanceInfo>;

  /**
   * Получить котировку конвертации валют (FR41).
   * На Фазе 1 возвращает `1:1` (`oracle_source: 'identity'`) при совпадении валют.
   */
  getConversionRate(input: GetConversionRateInput): Promise<FxQuote>;
}

/** Имя удалённого порта в `REMOTE_PORTS` и `coopenomics.ports`. */
export const FEDERATION_CLEARING_REMOTE_PORT = 'federation.clearing' as const;

/** Методы удалённого порта `federation.clearing`. */
export const FEDERATION_CLEARING_PORT_METHODS = [
  'recordObligation',
  'getEdgeBalance',
  'getConversionRate',
] as const;

/** DI-токен исходящего порта клиринга и расчётов федерации. */
export const FEDERATION_CLEARING_PORT = Symbol.for('Intercoop.Port.Clearing');
