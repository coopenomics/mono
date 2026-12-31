import { DomainError } from '@coopenomics/extension-kit';

export interface ParsedBillingStatementAmount {
  /** Число без ведущих и хвостовых нулей: «1500» или «1500.5». */
  canonical: string;
  /** Валюта из строки, если она указана. */
  symbol: string | null;
}

/**
 * Разбирает сумму из заявления или запроса: пробелы (включая неразрывные)
 * убираются, запятая-разделитель дроби приводится к точке, валюта отделяется.
 */
export function parseBillingStatementAmount(raw: unknown): ParsedBillingStatementAmount | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const compact = raw.replace(/[\s\u00a0\u202f\u2009]/g, '').replace(/,/g, '.');
  const match = /^(\d+)(?:\.(\d+))?([A-Za-z]{1,7})?$/.exec(compact);
  if (!match) return null;
  const whole = match[1].replace(/^0+(?=\d)/, '') || '0';
  const fraction = (match[2] ?? '').replace(/0+$/, '');
  return {
    canonical: fraction ? `${whole}.${fraction}` : whole,
    symbol: match[3] ?? null,
  };
}

/**
 * Сверяет сумму, которую собираются конвертировать, с суммой подписанного
 * заявления до обращения в цепь. Контракт `billing::convert` проверяет это
 * сам; здесь — понятный отказ до транзакции.
 */
export function assertConvertStatementAmountMatches(amount: string, meta: unknown, rootSymbol: string): void {
  const expected = parseBillingStatementAmount(amount);
  const statement = parseBillingStatementAmount((meta as { convert_amount?: unknown } | null | undefined)?.convert_amount);
  const symbolMismatch =
    expected?.symbol !== rootSymbol ||
    (statement?.symbol != null && statement.symbol !== rootSymbol) ||
    (statement?.symbol != null && expected?.symbol != null && statement.symbol !== expected.symbol);
  if (!expected || !statement || expected.canonical !== statement.canonical || symbolMismatch) {
    throw DomainError.badRequest('BILLING_CONVERT_STATEMENT_AMOUNT_MISMATCH');
  }
}
