import canonicalize from 'canonicalize';
import { IntercoopError, IntercoopErrorCode } from '../errors/intercoop-error-codes';
import { formatNodeId, hex32ToBytes, sha256Hex, utf8ToBytes } from './edge-key';

/** Начальный бегущий хэш пустой книги обязательств ребра (`H_0 = "0" * 64`). */
export const GENESIS_LEDGER_HASH = '0'.repeat(64);

/** Поля записи обязательства для симметричного расчёта бегущего хэша `H_n`. */
export interface ObligationLedgerHashInput {
  /** Сумма в формате `eosio::asset`, например `"1500.0000 RUB"`. */
  amount: string;
  /** Имя прикладного приложения (`eosio::name`), например `"marketplace"`. */
  app: string;
  creditor_chain_id: string;
  creditor_account: string;
  debtor_chain_id: string;
  debtor_account: string;
  doc_hash: string;
  op_ref: string;
  seq: number | bigint;
}

/**
 * Канонизация JSON по RFC 8785 (JCS).
 *
 * Выбрасывает `IntercoopError(INTERCOOP_INVALID_PAYLOAD)`, если значение
 * невозможно сериализовать в детерминированный JSON (например `undefined`,
 * `NaN`, `Infinity`, функция).
 */
export function canonicalJcs(value: unknown): string {
  let result: string | undefined;
  try {
    result = canonicalize(value);
  } catch (err) {
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
      `Не удалось канонизировать значение по JCS (RFC 8785): ${err instanceof Error ? err.message : String(err)}`,
      { retryable: false },
    );
  }
  if (typeof result !== 'string') {
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_INVALID_PAYLOAD,
      'Не удалось канонизировать значение по JCS (RFC 8785)',
      { retryable: false },
    );
  }
  return result;
}

/**
 * Формирует симметричную каноническую JCS-строку записи обязательства.
 *
 * Порядок ключей и формат полностью совпадают с C++ функцией
 * `Intercoop::build_obligation_jcs` в `lib/core/intercoop/ledger_hash.hpp`:
 * `{"amount":"…","app":"…","creditor":"<chain>:<acc>","debtor":"<chain>:<acc>","doc_hash":"…","op_ref":"…","seq":<n>}`.
 */
export function buildObligationJcs(entry: ObligationLedgerHashInput): string {
  const seqNum = typeof entry.seq === 'bigint' ? Number(entry.seq) : entry.seq;
  if (!Number.isSafeInteger(seqNum) || seqNum < 0) {
    throw new IntercoopError(
      IntercoopErrorCode.INTERCOOP_LEDGER_SEQ_MISMATCH,
      `Недопустимый номер записи книги обязательств: ${String(entry.seq)}`,
      { retryable: false },
    );
  }
  return canonicalJcs({
    amount: entry.amount,
    app: entry.app.trim().toLowerCase(),
    creditor: formatNodeId(entry.creditor_chain_id, entry.creditor_account),
    debtor: formatNodeId(entry.debtor_chain_id, entry.debtor_account),
    doc_hash: entry.doc_hash.trim().toLowerCase(),
    op_ref: entry.op_ref.trim().toLowerCase(),
    seq: seqNum,
  });
}

/**
 * Вычисляет очередной бегущий контрольный хэш книги обязательств ребра:
 * `H_n = sha256(raw32(H_{n-1}) || utf8(JCS(entry_n)))`.
 *
 * Совпадает байт-в-байт с `Intercoop::next_ledger_hash` в C++ контракте `intercoop`.
 */
export function nextLedgerHash(prevHashHex: string, jcs: string): string {
  const prevBytes = hex32ToBytes(prevHashHex);
  const jcsBytes = utf8ToBytes(jcs);
  const combined = new Uint8Array(prevBytes.length + jcsBytes.length);
  combined.set(prevBytes, 0);
  combined.set(jcsBytes, prevBytes.length);
  return sha256Hex(combined);
}
