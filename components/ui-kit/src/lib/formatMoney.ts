/**
 * Деньги на экране — одно правило для стола ядра и приложений (слово
 * владельца 09.12.2026).
 *
 * Валюта в коде не пишется: её код приходит из блокчейна — символ токена
 * кооператива (`RUB`, `USD`, `CNY`, `EUR`). Стол превращает код в знак
 * стандартным форматом браузера: RUB → ₽, USD → $, CNY → ¥, EUR → €. Код,
 * который не является валютой (`AXON`), остаётся текстом.
 */

const signCache = new Map<string, string>();

/** Знак валюты по коду токена; не валюта — сам код. */
export function currencySign(code: string | null | undefined, locale = 'ru-RU'): string {
  const symbol = (code ?? '').trim();
  if (!symbol) return '';
  const key = `${locale}|${symbol}`;
  const cached = signCache.get(key);
  if (cached !== undefined) return cached;
  let sign = symbol;
  if (/^[A-Z]{3}$/.test(symbol)) {
    try {
      const part = new Intl.NumberFormat(locale, { style: 'currency', currency: symbol, currencyDisplay: 'narrowSymbol' })
        .formatToParts(0)
        .find((p) => p.type === 'currency');
      if (part?.value) sign = part.value;
    } catch {
      // Код не из ISO 4217 — остаётся текстом.
    }
  }
  signCache.set(key, sign);
  return sign;
}

export interface FormatMoneyOptions {
  /** Язык интерфейса: группировка разрядов и десятичный знак. */
  locale?: string;
  /**
   * `always` — две цифры после запятой всегда (кошельки, итоги, документы):
   * «86 100,00 ₽». `auto` — у целой суммы без «,00» (цены каталога и
   * корзины): «138 ₽», у дробной — две цифры.
   */
  fraction?: 'always' | 'auto';
}

/**
 * Сумма со знаком валюты: «86 100,00 ₽». Дробная часть усекается к нулю, а не
 * округляется: пайщику не показывается сумма больше той, что есть на кошельке.
 */
export function formatMoney(
  amount: number | string | null | undefined,
  code: string | null | undefined,
  options: FormatMoneyOptions = {},
): string {
  const locale = options.locale ?? 'ru-RU';
  const raw = typeof amount === 'string' ? amount.trim().split(' ')[0] : amount;
  const value = Number(raw ?? 0);
  const safe = Number.isFinite(value) ? Math.trunc(value * 100) / 100 : 0;
  const whole = Number.isInteger(safe);
  const digits = options.fraction === 'auto' && whole ? 0 : 2;
  const number = safe.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sign = currencySign(code, locale);
  return sign ? `${number} ${sign}` : number;
}
