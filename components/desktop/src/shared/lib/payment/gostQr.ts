import { formatAsset2Digits } from 'src/shared/lib/utils';

export interface IGostQrPaymentData {
  sum?: string;
  name?: string;
  bankname?: string;
  bic?: string;
  kpp?: string;
  correspacc?: string;
  personalacc?: string;
  purpose?: string;
  payeeinn?: string;
}

/**
 * Проверяет, что данные платежа — строка банковского QR-кода по ГОСТ Р 56042-2014
 * (`ST00012|...`), которую формирует провайдер `qrpay` и возврат аванса.
 */
export function isGostQrString(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('ST00012|');
}

/**
 * Разбирает строку `ST00012|Key=Value|...` на словарь реквизитов (ключи в нижнем регистре).
 * Использует первый знак `=` в сегменте, чтобы не обрезать `=` внутри назначения платежа.
 */
export function parseGostQrString(raw: string): IGostQrPaymentData {
  const parsed: IGostQrPaymentData = {};
  for (const part of raw.split('|')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).toLowerCase() as keyof IGostQrPaymentData;
    const value = part.slice(eqIndex + 1);
    parsed[key] = value;
  }
  return parsed;
}

/**
 * Форматирует сумму из поля `Sum` ГОСТ-строки (в копейках) для отображения с символом валюты.
 */
export function formatGostQrAmount(sumMinor?: string, symbol = ''): string {
  const parsed = sumMinor ? Number.parseFloat(sumMinor) : Number.NaN;
  if (!Number.isFinite(parsed)) {
    return symbol ? `0,00 ${symbol}`.trim() : '0,00';
  }
  const major = (parsed / 100).toFixed(2);
  return formatAsset2Digits(`${major} ${symbol}`.trim());
}
