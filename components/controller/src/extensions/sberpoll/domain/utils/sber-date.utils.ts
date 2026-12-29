/** Часовой пояс банковского дня Сбера. */
export const SBER_BANK_TIMEZONE = 'Europe/Moscow';

/** Отформатировать дату в формате YYYY-MM-DD в часовом поясе банковского дня Сбера. */
export function formatDateInBankTimezone(date: Date, timeZone = SBER_BANK_TIMEZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Текущая календарная дата банковского дня (YYYY-MM-DD, Europe/Moscow). */
export function getTodayBankDateIso(now = new Date()): string {
  return formatDateInBankTimezone(now);
}

/** Вчерашняя календарная дата банковского дня (YYYY-MM-DD, Europe/Moscow). */
export function getYesterdayBankDateIso(now = new Date()): string {
  return formatDateInBankTimezone(new Date(now.getTime() - 24 * 60 * 60 * 1000));
}

/** Проверить, что строка является реально существующей календарной датой YYYY-MM-DD. */
export function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return !Number.isNaN(utc.getTime()) && utc.toISOString().slice(0, 10) === value;
}
