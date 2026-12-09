import { floorDecimalString } from './floorDecimalString';
import { decimalSeparator } from '@coopenomics/i18n';
import { currentLocale, uiLocale } from 'src/shared/i18n';
import { currencySign } from '@coopenomics/ui-kit';

/**
 * Ноль в том же виде, что любая сумма: десятичный знак по языку интерфейса
 * («0,00»). Прежде пустое значение и строка «0» давали «0.00» с точкой, и
 * пустой кошелёк стоял рядом с «36 600,00» в другом виде (598-63).
 */
const zeroAmount = (): string => `0${decimalSeparator(currentLocale())}00`;

/**
 * Форматирует актив для отображения: truncate (toward-zero) до 2 знаков
 * после запятой + локальная группировка разрядов (ru-RU).
 *
 * Truncate, а не math-round: 99999.9999 → "99 999,99" (не "100 000,00").
 * Никогда не показываем пользователю сумму больше, чем реально доступна
 * на кошельке — иначе попытка инвестировать «весь баланс» упирается
 * в `walletop TRANSFER: insufficient funds` из-за расхождения precision=4
 * на цепи и precision=2 в UI.
 *
 * @param value — строка с активом (например "99999.9999 RUB")
 * @returns отформатированная строка (например "99 999,99 RUB")
 */
// null/undefined допустимы: суммы приходят из GraphQL как string | null,
// а функция и так возвращает ноль на пустом значении — тип лишь
// приведён к фактическому поведению.
export const formatAsset2Digits = (value: string | null | undefined): string => {
  if (!value || value === '0') return zeroAmount();

  const parts = value.trim().split(' ');
  const cleanValue = parts[0] || value;
  const currencySymbol = parts[1] || '';
  const numericValue = cleanValue.replace(/[^\d.-]/g, '');

  if (!numericValue || numericValue === '-' || isNaN(parseFloat(numericValue))) {
    return zeroAmount();
  }

  const truncated = floorDecimalString(numericValue, 2);
  const negative = truncated.startsWith('-');
  const abs = negative ? truncated.slice(1) : truncated;
  const [intStr, decStr] = abs.split('.');
  const intGrouped = new Intl.NumberFormat(uiLocale()).format(BigInt(intStr));
  const formattedNumber = `${negative ? '-' : ''}${intGrouped}${decimalSeparator(currentLocale())}${decStr}`;

  // Код токена из цепи — знаком валюты: RUB → ₽, USD → $ (formatMoney в ui-kit).
  return currencySymbol
    ? `${formattedNumber} ${currencySign(currencySymbol, uiLocale())}`
    : formattedNumber;
};

/**
 * Актив раздельно — число и тикер: для компонентов, которые печатают тикер
 * сами (`WalletCard` принимает `balance` и `symbol` порознь). Число — тем же
 * форматом, что {@link formatAsset2Digits}: "2000.0000 RUB" → { amount: "2 000,00", symbol: "RUB" }.
 */
export const splitAsset2Digits = (value: string | null | undefined): { amount: string; symbol: string } => {
  const [number = '', symbol = ''] = (value ?? '').trim().split(' ');
  return { amount: formatAsset2Digits(number || '0'), symbol: currencySign(symbol, uiLocale()) };
};

/**
 * Регэксп для актива внутри свободного текста: целое.дробное (≥3 знаков)
 * + пробел + тикер. Требование ≥3 знаков таргетит «сырой» on-chain рендер
 * `asset::to_string()` (precision=4 для RUB → "100.0000"), но не трогает
 * уже корректные 2-значные суммы и числа вроде "12.5". Тикер — 3..7
 * заглавных латинских (RUB, AXON), как EOSIO symbol_code.
 */
const ASSET_IN_TEXT_RE = /(\d+\.\d{3,})\s+([A-Z]{3,7})/g;

/**
 * Переформатирует все суммы-активы внутри произвольной строки (текста
 * ошибки с бэкенда/цепи) к виду «2 знака + группировка» через
 * {@link formatAsset2Digits}:
 *   "Недостаточно средств: требуется 100.0000 RUB, доступно 0.0000 RUB"
 *   → "Недостаточно средств: требуется 100,00 RUB, доступно 0,00 RUB".
 *
 * Идемпотентна: уже отформатированные суммы (<3 знаков после точки) не
 * трогает. Применяется централизованно в тостах ошибок (см. FailAlert).
 *
 * @param text — произвольный текст, возможно содержащий суммы-активы
 * @returns текст с переформатированными суммами
 */
export const formatAssetsInText = (text: string): string => {
  if (!text) return text;

  return text.replace(
    ASSET_IN_TEXT_RE,
    (_match, amount: string, symbol: string) =>
      formatAsset2Digits(`${amount} ${symbol}`),
  );
};
